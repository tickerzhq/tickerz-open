//! A TLSNotary (v0.1.0-beta.1) proof that one Tickerz source fetch came, unaltered, from the named HTTPS server.
//! Copied from tickerzhq/tickerz scripts/zktls, where it was measured (docs/zkTLS Spike 2026-12-25.md). Four commands:
//!
//!   notary <listen addr> <signing key hex>      the Notary: joins the TLS session by MPC and signs an attestation
//!   prove  <notary addr> <url> <out dir>        the Prover: fetches the url with the Notary, writes the presentation
//!   verify <presentation> <notary key hex> <host>  anyone: checks the presentation, prints what it proves as JSON
//!   proxy  <url>                                proxy mode for comparison: the verifier relays the TLS bytes itself
//!
//! Every command prints one JSON line. prove.sh runs notary, prove and verify in .github/workflows/tls-notary.yml.
//! ZKTLS_ROOT_DER (a DER file) replaces the Mozilla roots and ZKTLS_CONNECT (host:port) the server address; both are
//! only for a local run against TLSNotary's test server.

use std::{
    env,
    future::IntoFuture,
    io,
    pin::Pin,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    task::{Context, Poll},
    time::{Duration, Instant},
};

use anyhow::{Context as _, Result, anyhow, bail};
use futures::io::{AsyncReadExt as _, AsyncWriteExt as _};
use http_body_util::Empty;
use hyper::{Request, body::Bytes};
use hyper_util::rt::TokioIo;
use serde_json::json;
use sha2::{Digest, Sha256};
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio_util::compat::{FuturesAsyncReadCompatExt, TokioAsyncReadCompatExt};

use tlsn::{
    Session,
    attestation::{
        Attestation, AttestationConfig, CryptoProvider,
        presentation::{Presentation, PresentationOutput},
        request::{Request as AttestationRequest, RequestConfig},
        signing::Secp256k1Signer,
    },
    config::{
        prove::ProveConfig,
        prover::ProverConfig,
        tls::TlsClientConfig,
        tls_commit::{mpc::MpcTlsConfig, proxy::ProxyTlsConfig},
        verifier::VerifierConfig,
    },
    connection::{CertBinding, ConnectionInfo, DnsName, HandshakeData, ServerName, TranscriptLength},
    prover::ProverOutput,
    transcript::{ContentType, TranscriptCommitConfig},
    verifier::{ServerCertVerifier, VerifierCommitStart, VerifierOutput},
    webpki::{CertificateDer, RootCertStore},
};
use tlsn_formats::http::{DefaultHttpCommitter, HttpCommit, HttpTranscript};

const USER_AGENT: &str = "tickerz-agent/notary";
/// Bytes the Prover may send and receive. The $TARIFF request is about 300 bytes and the response about 4.5 KB with
/// headers; MPC preprocessing grows with these, so they are set just above what the source needs.
const MAX_SENT: usize = 1 << 10;
const MAX_RECV: usize = 1 << 13;

fn roots() -> Result<RootCertStore> {
    match env::var("ZKTLS_ROOT_DER") {
        Ok(p) => Ok(RootCertStore { roots: vec![CertificateDer(std::fs::read(p)?)] }),
        Err(_) => Ok(RootCertStore::mozilla()),
    }
}

fn provider() -> Result<CryptoProvider> {
    Ok(match env::var("ZKTLS_ROOT_DER") {
        Ok(_) => CryptoProvider { cert: ServerCertVerifier::new(&roots()?)?, ..Default::default() },
        Err(_) => CryptoProvider::default(),
    })
}

fn split_url(url: &str) -> Result<(String, String)> {
    let rest = url.strip_prefix("https://").ok_or_else(|| anyhow!("https only"))?;
    let (host, path) = rest.split_once('/').unwrap_or((rest, ""));
    Ok((host.to_string(), format!("/{path}")))
}

fn connect_addr(host: &str) -> String {
    env::var("ZKTLS_CONNECT").unwrap_or_else(|_| format!("{host}:443"))
}

/// A socket that counts the bytes through it, so the run reports what the Prover and Notary exchanged.
struct Counted<T> {
    inner: T,
    read: Arc<AtomicU64>,
    written: Arc<AtomicU64>,
}

impl<T: AsyncRead + Unpin> AsyncRead for Counted<T> {
    fn poll_read(mut self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &mut ReadBuf<'_>) -> Poll<io::Result<()>> {
        let before = buf.filled().len();
        let r = Pin::new(&mut self.inner).poll_read(cx, buf);
        self.read.fetch_add((buf.filled().len() - before) as u64, Ordering::Relaxed);
        r
    }
}

impl<T: AsyncWrite + Unpin> AsyncWrite for Counted<T> {
    fn poll_write(mut self: Pin<&mut Self>, cx: &mut Context<'_>, b: &[u8]) -> Poll<io::Result<usize>> {
        let r = Pin::new(&mut self.inner).poll_write(cx, b);
        if let Poll::Ready(Ok(n)) = &r {
            self.written.fetch_add(*n as u64, Ordering::Relaxed);
        }
        r
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(cx)
    }
    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}

fn request_for(host: &str, path: &str) -> Result<Request<Empty<Bytes>>> {
    Ok(Request::builder()
        .uri(path)
        .header("Host", host)
        .header("Accept", "application/json")
        // TLSNotary reads the plaintext: no compression.
        .header("Accept-Encoding", "identity")
        .header("Connection", "close")
        .header("User-Agent", USER_AGENT)
        .body(Empty::<Bytes>::new())?)
}

fn ms(t: Instant) -> u64 {
    t.elapsed().as_millis() as u64
}

#[tokio::main]
async fn main() -> Result<()> {
    let a: Vec<String> = env::args().collect();
    match a.get(1).map(String::as_str) {
        Some("notary") => notary_server(&a[2], &a[3]).await,
        Some("prove") => prove(&a[2], &a[3], &a[4]).await,
        Some("verify") => verify(&a[2], &a[3], &a[4]),
        Some("proxy") => proxy(&a[2]).await,
        _ => bail!("usage: notary <addr> <key hex> | prove <notary> <url> <out> | verify <file> <key hex> <host> | proxy <url>"),
    }
}

// ----------------------------------------------------------------------------------------------------------------
// The Notary
// ----------------------------------------------------------------------------------------------------------------

async fn notary_server(listen: &str, key_hex: &str) -> Result<()> {
    let key: [u8; 32] = hex::decode(key_hex)?.try_into().map_err(|_| anyhow!("key must be 32 bytes"))?;
    let sk = k256::ecdsa::SigningKey::from_bytes(&key.into())?;
    let pk = hex::encode(sk.verifying_key().to_encoded_point(true).as_bytes());
    let listener = tokio::net::TcpListener::bind(listen).await?;
    println!("{}", json!({ "notary": listen, "public_key": pk }));
    loop {
        let (s, _) = listener.accept().await?;
        s.set_nodelay(true)?;
        tokio::spawn(async move {
            if let Err(e) = notarize(s, key).await {
                eprintln!("{}", json!({ "notary_error": format!("{e:#}") }));
            }
        });
    }
}

async fn notarize(socket: tokio::net::TcpStream, key: [u8; 32]) -> Result<()> {
    let session = Session::new(socket.compat());
    let (driver, mut handle) = session.split();
    let driver_task = tokio::spawn(driver);

    let config = VerifierConfig::builder().root_store(roots()?).build()?;
    let verifier = match handle.new_verifier(config)?.commit().await? {
        VerifierCommitStart::Mpc(v) => v.accept().await?.run().await?,
        VerifierCommitStart::Proxy(v) => {
            v.reject(Some("this notary signs MPC-TLS sessions only")).await?;
            bail!("proxy mode refused");
        }
    };
    let (VerifierOutput { transcript_commitments, .. }, verifier) = verifier.verify().await?.accept().await?;
    let tls = verifier.tls_transcript().clone();
    verifier.close().await?;

    let app_len = |records: &[tlsn::transcript::Record]| -> u32 {
        records.iter().filter(|r| matches!(r.typ, ContentType::ApplicationData)).map(|r| r.ciphertext.len() as u32).sum()
    };
    let (sent, received) = (app_len(tls.sent()), app_len(tls.recv()));

    handle.close();
    let mut socket = driver_task.await??;
    let mut req = Vec::new();
    socket.read_to_end(&mut req).await?;
    let request: AttestationRequest = bincode::deserialize(&req)?;

    let mut provider = CryptoProvider::default();
    provider.signer.set_signer(Box::new(Secp256k1Signer::new(&key)?));
    let mut cfg = AttestationConfig::builder();
    cfg.supported_signature_algs(Vec::from_iter(provider.signer.supported_algs()));
    let cfg = cfg.build()?;

    let CertBinding::V1_2(binding) = tls.certificate_binding() else { bail!("only TLS 1.2 is supported") };
    let mut b = Attestation::builder(&cfg).accept_request(request)?;
    b.connection_info(ConnectionInfo {
        time: tls.time(),
        version: tls.version(),
        transcript_length: TranscriptLength { sent, received },
    })
    .server_ephemeral_key(binding.server_ephemeral_key.clone())
    .transcript_commitments(transcript_commitments);
    let attestation = b.build(&provider)?;
    socket.write_all(&bincode::serialize(&attestation)?).await?;
    socket.close().await?;
    Ok(())
}

// ----------------------------------------------------------------------------------------------------------------
// The Prover: Tickerz's fetch
// ----------------------------------------------------------------------------------------------------------------

async fn prove(notary: &str, url: &str, out: &str) -> Result<()> {
    let t0 = Instant::now();
    let (host, path) = split_url(url)?;
    let read = Arc::new(AtomicU64::new(0));
    let written = Arc::new(AtomicU64::new(0));
    let ns = tokio::net::TcpStream::connect(notary).await.context("notary connect")?;
    ns.set_nodelay(true)?;
    let counted = Counted { inner: ns, read: read.clone(), written: written.clone() };

    let session = Session::new(counted.compat());
    let (driver, mut handle) = session.split();
    let driver_task = tokio::spawn(driver);

    let prover = handle
        .new_prover(ProverConfig::builder().build()?)?
        .commit(MpcTlsConfig::builder().max_sent_data(MAX_SENT).max_recv_data(MAX_RECV).build()?)
        .await?;
    let setup_ms = ms(t0);

    let t1 = Instant::now();
    let server = tokio::net::TcpStream::connect(connect_addr(&host)).await.context("server connect")?;
    server.set_nodelay(true)?;
    let (tls, prover) = prover.connect(
        TlsClientConfig::builder().server_name(ServerName::Dns(host.as_str().try_into()?)).root_store(roots()?).build()?,
        server.compat(),
    )?;
    let prover_task = tokio::spawn(prover.into_future());
    let (mut sender, conn) = hyper::client::conn::http1::handshake(TokioIo::new(tls.compat())).await?;
    tokio::spawn(conn);
    let response = sender.send_request(request_for(&host, &path)?).await?;
    let status = response.status().as_u16();
    let mut prover = prover_task.await??;
    let fetch_ms = ms(t1);
    if status != 200 {
        bail!("server answered {status}");
    }

    let t2 = Instant::now();
    let transcript = HttpTranscript::parse(prover.transcript())?;
    let mut commit = TranscriptCommitConfig::builder(prover.transcript());
    DefaultHttpCommitter::default().commit_transcript(&mut commit, &transcript)?;
    let mut rc = RequestConfig::builder();
    rc.transcript_commit(commit.build()?);
    let request_config = rc.build()?;
    let mut pc = ProveConfig::builder(prover.transcript());
    if let Some(c) = request_config.transcript_commit() {
        pc.transcript_commit(c.clone());
    }
    let ProverOutput { transcript_commitments, transcript_secrets, .. } = prover.prove(&pc.build()?).await?;
    let prover_transcript = prover.transcript().clone();
    let tls_transcript = prover.tls_transcript().clone();
    prover.close().await?;

    let mut ab = AttestationRequest::builder(&request_config);
    ab.server_name(ServerName::Dns(host.as_str().try_into()?))
        .handshake_data(HandshakeData {
            certs: tls_transcript.server_cert_chain().ok_or_else(|| anyhow!("no cert chain"))?.to_vec(),
            sig: tls_transcript.server_signature().ok_or_else(|| anyhow!("no server signature"))?.clone(),
            binding: tls_transcript.certificate_binding().clone(),
        })
        .transcript(prover_transcript)
        .transcript_commitments(transcript_secrets, transcript_commitments);
    let (request, secrets) = ab.build(&CryptoProvider::default())?;

    handle.close();
    let mut socket = driver_task.await??;
    socket.write_all(&bincode::serialize(&request)?).await?;
    socket.close().await?;
    let mut att = Vec::new();
    socket.read_to_end(&mut att).await?;
    let attestation: Attestation = bincode::deserialize(&att)?;
    request.validate(&attestation, &provider()?)?;
    let attest_ms = ms(t2);

    // The presentation reveals the whole request and response: the source is public, and the reader must see the
    // exact bytes the number was read from.
    let t3 = Instant::now();
    let http = HttpTranscript::parse(secrets.transcript())?;
    let mut tp = secrets.transcript_proof_builder();
    tp.reveal_sent(&http.requests[0])?;
    tp.reveal_recv(&http.responses[0])?;
    let p = CryptoProvider::default();
    let mut pb = attestation.presentation_builder(&p);
    pb.identity_proof(secrets.identity_proof()).transcript_proof(tp.build()?);
    let presentation: Presentation = pb.build()?;
    let bytes = bincode::serialize(&presentation)?;
    let present_ms = ms(t3);

    let body = http.responses[0].body.as_ref().map(|b| b.content_data()).unwrap_or_default();
    std::fs::create_dir_all(out)?;
    std::fs::write(format!("{out}/presentation.tlsn"), &bytes)?;
    std::fs::write(format!("{out}/attestation.tlsn"), &att)?;
    println!(
        "{}",
        json!({
            "mode": "mpc",
            "ok": true,
            "host": host,
            "status": status,
            "setup_ms": setup_ms,
            "fetch_ms": fetch_ms,
            "attest_ms": attest_ms,
            "present_ms": present_ms,
            "total_ms": ms(t0),
            "notary_bytes_up": written.load(Ordering::Relaxed),
            "notary_bytes_down": read.load(Ordering::Relaxed),
            "attestation_bytes": att.len(),
            "presentation_bytes": bytes.len(),
            "sent_bytes": secrets.transcript().sent().len(),
            "recv_bytes": secrets.transcript().received().len(),
            "body_sha256": hex::encode(Sha256::digest(&body)),
        })
    );
    Ok(())
}

// ----------------------------------------------------------------------------------------------------------------
// Anyone: check a presentation
// ----------------------------------------------------------------------------------------------------------------

/// The status code on the response's first line, "HTTP/1.1 200 OK". An error page is never a proof of a value.
fn http_status(raw: &[u8]) -> Result<u16> {
    let end = raw.windows(2).position(|w| w == b"\r\n").ok_or_else(|| anyhow!("no status line"))?;
    let line = std::str::from_utf8(&raw[..end]).map_err(|_| anyhow!("status line is not text"))?;
    let mut parts = line.splitn(3, ' ');
    if parts.next() != Some("HTTP/1.1") {
        bail!("not an HTTP/1.1 response");
    }
    parts.next().and_then(|c| c.parse().ok()).ok_or_else(|| anyhow!("no status code"))
}

/// The body of an HTTP/1.1 response: after the blank line, de-chunked when the server chunked it.
fn http_body(raw: &[u8]) -> Result<Vec<u8>> {
    let at = raw.windows(4).position(|w| w == b"\r\n\r\n").ok_or_else(|| anyhow!("no header end"))?;
    let head = String::from_utf8_lossy(&raw[..at]).to_ascii_lowercase();
    let rest = &raw[at + 4..];
    if !head.contains("transfer-encoding: chunked") {
        return Ok(rest.to_vec());
    }
    let (mut out, mut i) = (Vec::new(), 0);
    loop {
        let eol = rest[i..].windows(2).position(|w| w == b"\r\n").ok_or_else(|| anyhow!("bad chunk"))? + i;
        let size = usize::from_str_radix(String::from_utf8_lossy(&rest[i..eol]).split(';').next().unwrap_or("").trim(), 16)?;
        if size == 0 {
            return Ok(out);
        }
        out.extend_from_slice(&rest[eol + 2..eol + 2 + size]);
        i = eol + 2 + size + 2;
    }
}

fn verify(file: &str, key_hex: &str, expect_host: &str) -> Result<()> {
    let t = Instant::now();
    let bytes = std::fs::read(file)?;
    let presentation: Presentation = bincode::deserialize(&bytes)?;
    let key = hex::encode(&presentation.verifying_key().data);
    if key != key_hex {
        bail!("signed by {key}, not the pinned Notary key");
    }
    let PresentationOutput { server_name, connection_info, transcript, .. } =
        presentation.verify(&provider()?).map_err(|e| anyhow!("presentation does not verify: {e}"))?;
    let ServerName::Dns(name) = server_name.ok_or_else(|| anyhow!("server name not revealed"))?;
    if name.as_str() != expect_host {
        bail!("proves {}, not {expect_host}", name.as_str());
    }
    let tr = transcript.ok_or_else(|| anyhow!("no transcript"))?;
    // Every byte sent and received must be authenticated, or a reader could be shown zeros in place of the value.
    if !tr.is_complete() {
        bail!("transcript not fully revealed");
    }
    let recv = tr.received_unsafe(tr.len_received())?;
    let sent = tr.sent_unsafe(tr.len_sent())?;
    let status = http_status(&recv)?;
    if status != 200 {
        bail!("the server answered {status}, not 200");
    }
    let body = http_body(&recv)?;
    let request_line = String::from_utf8_lossy(&sent).lines().next().unwrap_or("").to_string();
    let parsed: serde_json::Value = serde_json::from_slice(&body).unwrap_or(serde_json::Value::Null);
    println!(
        "{}",
        json!({
            "verified": true,
            "status": status,
            "server_name": name.as_str(),
            "time": connection_info.time,
            "notary_key": key,
            "request_line": request_line,
            "body_sha256": hex::encode(Sha256::digest(&body)),
            "data": parsed.get("data"),
            "verify_ms": t.elapsed().as_secs_f64() * 1000.0,
        })
    );
    Ok(())
}

// ----------------------------------------------------------------------------------------------------------------
// Proxy mode, for comparison: the verifier connects to the server and relays the bytes
// ----------------------------------------------------------------------------------------------------------------

async fn proxy(url: &str) -> Result<()> {
    let t0 = Instant::now();
    let (host, path) = split_url(url)?;
    let (ps, vs) = tokio::io::duplex(1 << 23);
    let addr = connect_addr(&host);
    let h2 = host.clone();
    let verifier = tokio::spawn(async move { proxy_verifier(vs, addr, h2).await });

    let session = Session::new(ps.compat());
    let (driver, mut handle) = session.split();
    let driver_task = tokio::spawn(driver);
    let prover = handle
        .new_prover(ProverConfig::builder().build()?)?
        .commit(ProxyTlsConfig::builder().server_name(DnsName::try_from(host.as_str())?).build()?)
        .await?;
    let (tls, prover) = prover.connect(
        TlsClientConfig::builder().server_name(ServerName::Dns(host.as_str().try_into()?)).root_store(roots()?).build()?,
    )?;
    let prover_task = tokio::spawn(prover.into_future());
    let (mut sender, conn) = hyper::client::conn::http1::handshake(TokioIo::new(tls.compat())).await?;
    tokio::spawn(conn);
    let response = sender.send_request(request_for(&host, &path)?).await?;
    let status = response.status().as_u16();
    let mut prover = prover_task.await??;
    let fetch_ms = ms(t0);
    let mut pc = ProveConfig::builder(prover.transcript());
    pc.server_identity();
    pc.reveal_sent(&(0..prover.transcript().sent().len()))?;
    pc.reveal_recv(&(0..prover.transcript().received().len()))?;
    prover.prove(&pc.build()?).await?;
    prover.close().await?;
    handle.close();
    driver_task.await??;
    let body_sha = tokio::time::timeout(Duration::from_secs(120), verifier).await???;
    println!(
        "{}",
        json!({ "mode": "proxy", "ok": status == 200, "status": status, "fetch_ms": fetch_ms, "total_ms": ms(t0), "body_sha256": body_sha })
    );
    Ok(())
}

async fn proxy_verifier(socket: tokio::io::DuplexStream, addr: String, host: String) -> Result<String> {
    let session = Session::new(socket.compat());
    let (driver, mut handle) = session.split();
    let driver_task = tokio::spawn(driver);
    let config = VerifierConfig::builder().root_store(roots()?).build()?;
    let verifier = match handle.new_verifier(config)?.commit().await? {
        VerifierCommitStart::Proxy(v) => {
            let s = tokio::net::TcpStream::connect(addr).await?;
            s.set_nodelay(true)?;
            v.accept().await?.run(s.compat()).await?
        }
        VerifierCommitStart::Mpc(v) => {
            v.reject(Some("expected proxy mode")).await?;
            bail!("mpc refused");
        }
    };
    let verifier = verifier.verify().await?;
    let (VerifierOutput { server_name, transcript, .. }, verifier) = verifier.accept().await?;
    verifier.close().await?;
    handle.close();
    driver_task.await??;
    let ServerName::Dns(name) = server_name.ok_or_else(|| anyhow!("no server name"))?;
    if name.as_str() != host {
        bail!("wrong server");
    }
    let tr = transcript.ok_or_else(|| anyhow!("no transcript"))?;
    if !tr.is_complete() {
        bail!("not fully revealed");
    }
    let recv = tr.received_unsafe(tr.len_received())?;
    Ok(hex::encode(Sha256::digest(http_body(&recv)?)))
}
