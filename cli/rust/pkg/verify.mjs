// Checks a Tickerz receipt in a web page or in Node, with the Rust checker in tickerz_verify.wasm. No dependency.
//
//   import { load } from "./verify.mjs";
//   const { verify } = await load(fetch("tickerz_verify.wasm"));
//   const { ok, anchored, checks } = await verify(receipt);

const to = new TextEncoder(), from = new TextDecoder();

/** GETs a URL as { status, text }, in the exact text sent. */
async function read(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  return { status: res.status, text: new TextDecoder("utf-8", { ignoreBOM: true }).decode(await res.arrayBuffer()) };
}

/** Takes the .wasm as a fetch or as bytes. */
export async function load(source) {
  const from_ = await source;
  const bytes = from_ instanceof Response ? await from_.arrayBuffer() : from_;
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const { memory, room, verify: run } = instance.exports;

  /** One question to the checker, and its answer. It opens no connection: `wants` holds the next URL it would read, if any. */
  function ask(question) {
    const text = to.encode(JSON.stringify(question)), at = room(text.length);
    new Uint8Array(memory.buffer, at, text.length).set(text);
    const back = run(at, text.length), size = new DataView(memory.buffer).getUint32(back, true);
    return JSON.parse(from.decode(new Uint8Array(memory.buffer, back + 4, size)));
  }

  /**
   * Checks a receipt: the signatures here, the seal against its copy on GitHub, and the Bitcoin block it names. `rule_hash`,
   * `require` and `offline` are the command's --rule, --require and --offline. `get` reads a URL, for a page with its own way to.
   */
  async function verify(receipt, { get = read, ...options } = {}) {
    const answers = {}, now = Math.floor(Date.now() / 1000);
    for (;;) {
      const { wants, ...verdict } = ask({ ...options, receipt, now, answers });
      if (!wants.length) return verdict;
      for (const url of wants) {
        answers[url] = await get(url).then(({ status, text }) => [status, text], () => []);
      }
    }
  }
  return { ask, verify };
}
