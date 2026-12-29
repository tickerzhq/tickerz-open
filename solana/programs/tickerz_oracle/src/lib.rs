//! The Tickerz oracle on Solana.
//!
//! One account per ticker (a "feed") holds the newest print and the 16 before it. Only the Tickerz publisher (the
//! authority in the config account) can write a print. Any program can read a feed: pass the account in, check that
//! this program owns it, and read the bytes (layout below, or `AccountLoader<Feed>` with the `cpi` feature).
//!
//! A print is a scaled integer: `value / 10^decimals` in the index's own unit, for the period that starts at
//! `period_start` (UTC seconds). `report_hash` is the sha256 of the signed report the print came from, so anyone can
//! fetch the report from tickerz.com, check the publisher's Ed25519 signature on it, and check it hashes to this.
//!
//! Status: 0 provisional (published, the dispute window is open), 1 final (the window passed and the independent
//! recount agreed), 2 corrected (a later value for the same period; the print before it stays in the ring). A print is
//! never edited: every write appends.
//!
//! Feed layout after the 8 byte discriminator (all little endian, offsets from the start of the data):
//!   0   ticker        [u8; 20]  ASCII A-Z 0-9 and '.', zero padded
//!   20  rule_hash     [u8; 32]  sha256 of the rule the prints are counted under
//!   52  decimals      u8
//!   53  cadence       u8        0 hour, 1 day, 2 week, 3 month
//!   54  grade         u8        0 display (do not settle), 1 settleable
//!   55  head          u8        slot of the newest print
//!   56  count         u8        prints held, at most 16
//!   57  bump          u8
//!   58  _pad          [u8; 2]
//!   60  rule_version  u32
//!   64  seq           u64       prints ever written
//!   72  prints        [Print; 16], 72 bytes each:
//!         0 period_start i64, 8 value i64, 16 published_at i64, 24 seq u64, 32 report_hash [u8; 32], 64 status u8, 65 _pad [u8; 7]
use anchor_lang::prelude::*;

declare_id!("838cdWMpb2WeAT4stt7rgaBcwEcJh5ziS9P9RKLeTw7o");

pub const RING: usize = 16;
pub const TICKER_LEN: usize = 20;
pub const CONFIG_SEED: &[u8] = b"config";
pub const FEED_SEED: &[u8] = b"feed";

pub const STATUS_PROVISIONAL: u8 = 0;
pub const STATUS_FINAL: u8 = 1;
pub const STATUS_CORRECTED: u8 = 2;

pub const CADENCE_HOUR: u8 = 0;
pub const CADENCE_MONTH: u8 = 3;

pub const GRADE_DISPLAY: u8 = 0;
pub const GRADE_SETTLEABLE: u8 = 1;

#[program]
pub mod tickerz_oracle {
    use super::*;

    /// Once, by the program's upgrade authority: names the publisher that may write prints.
    pub fn init_config(ctx: Context<InitConfig>, authority: Pubkey) -> Result<()> {
        let config = &mut ctx.accounts.config;
        config.authority = authority;
        config.bump = ctx.bumps.config;
        emit!(AuthoritySet { authority });
        Ok(())
    }

    /// The publisher hands its role to a new key (a key rotation). The old key signs.
    pub fn set_authority(ctx: Context<SetAuthority>, authority: Pubkey) -> Result<()> {
        ctx.accounts.config.authority = authority;
        emit!(AuthoritySet { authority });
        Ok(())
    }

    /// A new feed for a ticker. The publisher pays its rent (about 0.0095 SOL).
    pub fn create_feed(
        ctx: Context<CreateFeed>,
        ticker: [u8; TICKER_LEN],
        decimals: u8,
        cadence: u8,
        grade: u8,
        rule_hash: [u8; 32],
        rule_version: u32,
    ) -> Result<()> {
        require!(valid_ticker(&ticker), OracleError::BadTicker);
        require!(decimals <= 12, OracleError::BadDecimals);
        require!(cadence <= CADENCE_MONTH, OracleError::BadCadence);
        require!(grade <= GRADE_SETTLEABLE, OracleError::BadGrade);
        let mut feed = ctx.accounts.feed.load_init()?;
        feed.ticker = ticker;
        feed.decimals = decimals;
        feed.cadence = cadence;
        feed.grade = grade;
        feed.rule_hash = rule_hash;
        feed.rule_version = rule_version;
        feed.bump = ctx.bumps.feed;
        Ok(())
    }

    /// A rule change: a new version only, never back. Prints after it are counted under the new rule; prints before
    /// it keep theirs (their report names the rule version).
    pub fn set_rule(ctx: Context<Publish>, rule_hash: [u8; 32], rule_version: u32, grade: u8) -> Result<()> {
        require!(grade <= GRADE_SETTLEABLE, OracleError::BadGrade);
        let mut feed = ctx.accounts.feed.load_mut()?;
        require!(rule_version > feed.rule_version, OracleError::RuleNotNewer);
        feed.rule_hash = rule_hash;
        feed.rule_version = rule_version;
        feed.grade = grade;
        emit!(RuleSet { ticker: feed.ticker, rule_hash, rule_version, grade });
        Ok(())
    }

    /// One print. See `check_publish` for what may follow what.
    pub fn publish(ctx: Context<Publish>, period_start: i64, value: i64, status: u8, report_hash: [u8; 32]) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let mut feed = ctx.accounts.feed.load_mut()?;
        check_publish(&feed, period_start, value, status)?;
        let seq = feed.seq.checked_add(1).ok_or(OracleError::Overflow)?;
        let slot = if feed.count == 0 { 0 } else { (feed.head as usize + 1) % RING };
        feed.prints[slot] = Print { period_start, value, published_at: now, seq, report_hash, status, _pad: [0; 7] };
        feed.head = slot as u8;
        if (feed.count as usize) < RING {
            feed.count += 1;
        }
        feed.seq = seq;
        emit!(Printed { ticker: feed.ticker, period_start, value, status, seq, report_hash });
        Ok(())
    }
}

/// What may be written, given the feed as it stands:
/// - a new period, later than the newest one held: provisional or final, never corrected;
/// - the same period as a print still in the ring: a provisional may be followed by provisional (a live count that
///   rose), final or corrected; a final or corrected only by corrected, with a different value;
/// - anything else (an older period, or one that fell out of the ring) is refused.
pub fn check_publish(feed: &Feed, period_start: i64, value: i64, status: u8) -> Result<()> {
    require!(status <= STATUS_CORRECTED, OracleError::BadStatus);
    let Some(latest) = feed.latest() else {
        require!(status != STATUS_CORRECTED, OracleError::NothingToCorrect);
        return Ok(());
    };
    if period_start > latest.period_start {
        require!(status != STATUS_CORRECTED, OracleError::NothingToCorrect);
        return Ok(());
    }
    let prev = feed.for_period(period_start).ok_or(OracleError::PeriodOutOfOrder)?;
    match prev.status {
        STATUS_PROVISIONAL => {
            if status == STATUS_PROVISIONAL || status == STATUS_FINAL {
                require!(period_start == latest.period_start, OracleError::PeriodOutOfOrder);
            }
            Ok(())
        }
        _ => {
            require!(status == STATUS_CORRECTED, OracleError::AlreadyFinal);
            require!(value != prev.value, OracleError::SameValue);
            Ok(())
        }
    }
}

pub fn valid_ticker(t: &[u8; TICKER_LEN]) -> bool {
    let len = t.iter().position(|b| *b == 0).unwrap_or(TICKER_LEN);
    len >= 2
        && t[..len].iter().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || *b == b'.')
        && t[len..].iter().all(|b| *b == 0)
}

#[account]
pub struct Config {
    pub authority: Pubkey,
    pub bump: u8,
}

#[account(zero_copy)]
#[repr(C)]
pub struct Feed {
    pub ticker: [u8; TICKER_LEN],
    pub rule_hash: [u8; 32],
    pub decimals: u8,
    pub cadence: u8,
    pub grade: u8,
    pub head: u8,
    pub count: u8,
    pub bump: u8,
    pub _pad: [u8; 2],
    pub rule_version: u32,
    pub seq: u64,
    pub prints: [Print; RING],
}

#[zero_copy]
#[repr(C)]
#[derive(Debug, PartialEq, Eq)]
pub struct Print {
    pub period_start: i64,
    pub value: i64,
    pub published_at: i64,
    pub seq: u64,
    pub report_hash: [u8; 32],
    pub status: u8,
    pub _pad: [u8; 7],
}

impl Feed {
    pub const SPACE: usize = 8 + std::mem::size_of::<Feed>();

    /// The newest print, or None before the first.
    pub fn latest(&self) -> Option<&Print> {
        if self.count == 0 {
            None
        } else {
            Some(&self.prints[self.head as usize])
        }
    }

    /// The newest print for a period still held in the ring (a correction is newer than what it corrects).
    pub fn for_period(&self, period_start: i64) -> Option<&Print> {
        (0..self.count as usize)
            .map(|i| &self.prints[(self.head as usize + RING - i) % RING])
            .find(|p| p.period_start == period_start)
    }

    /// The newest print a market may settle on for a period: final or corrected, and the feed is settleable.
    pub fn settled(&self, period_start: i64) -> Option<&Print> {
        if self.grade != GRADE_SETTLEABLE {
            return None;
        }
        self.for_period(period_start).filter(|p| p.status != STATUS_PROVISIONAL)
    }
}

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(init, payer = payer, space = 8 + 32 + 1, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ OracleError::NotUpgradeAuthority)]
    pub program: Program<'info, crate::program::TickerzOracle>,
    #[account(constraint = program_data.upgrade_authority_address == Some(payer.key()) @ OracleError::NotUpgradeAuthority)]
    pub program_data: Account<'info, ProgramData>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetAuthority<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ OracleError::NotAuthority)]
    pub config: Account<'info, Config>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(ticker: [u8; TICKER_LEN])]
pub struct CreateFeed<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ OracleError::NotAuthority)]
    pub config: Account<'info, Config>,
    #[account(init, payer = authority, space = Feed::SPACE, seeds = [FEED_SEED, ticker.as_ref()], bump)]
    pub feed: AccountLoader<'info, Feed>,
    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Publish<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ OracleError::NotAuthority)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub feed: AccountLoader<'info, Feed>,
    pub authority: Signer<'info>,
}

#[event]
pub struct AuthoritySet {
    pub authority: Pubkey,
}

#[event]
pub struct RuleSet {
    pub ticker: [u8; TICKER_LEN],
    pub rule_hash: [u8; 32],
    pub rule_version: u32,
    pub grade: u8,
}

#[event]
pub struct Printed {
    pub ticker: [u8; TICKER_LEN],
    pub period_start: i64,
    pub value: i64,
    pub status: u8,
    pub seq: u64,
    pub report_hash: [u8; 32],
}

#[error_code]
pub enum OracleError {
    #[msg("Only the program's upgrade authority can set the publisher")]
    NotUpgradeAuthority,
    #[msg("Only the publisher can write")]
    NotAuthority,
    #[msg("Ticker must be 2 to 20 of A-Z, 0-9 and '.', zero padded")]
    BadTicker,
    #[msg("Decimals must be 12 or fewer")]
    BadDecimals,
    #[msg("Unknown cadence")]
    BadCadence,
    #[msg("Unknown grade")]
    BadGrade,
    #[msg("Unknown status")]
    BadStatus,
    #[msg("A correction needs a print for the same period")]
    NothingToCorrect,
    #[msg("Period is older than the newest print and not held in the ring")]
    PeriodOutOfOrder,
    #[msg("This period is final: only a correction may follow")]
    AlreadyFinal,
    #[msg("A correction must change the value")]
    SameValue,
    #[msg("A rule change must raise the version")]
    RuleNotNewer,
    #[msg("Overflow")]
    Overflow,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ticker(s: &str) -> [u8; TICKER_LEN] {
        let mut t = [0u8; TICKER_LEN];
        t[..s.len()].copy_from_slice(s.as_bytes());
        t
    }

    fn empty() -> Feed {
        let mut f: Feed = bytemuck::Zeroable::zeroed();
        f.ticker = ticker("MINTS");
        f.grade = GRADE_SETTLEABLE;
        f
    }

    fn push(f: &mut Feed, period_start: i64, value: i64, status: u8) -> Result<()> {
        check_publish(f, period_start, value, status)?;
        let slot = if f.count == 0 { 0 } else { (f.head as usize + 1) % RING };
        f.seq += 1;
        f.prints[slot] = Print { period_start, value, published_at: 0, seq: f.seq, report_hash: [0; 32], status, _pad: [0; 7] };
        f.head = slot as u8;
        if (f.count as usize) < RING {
            f.count += 1;
        }
        Ok(())
    }

    const DAY: i64 = 86_400;

    #[test]
    fn layout_is_fixed() {
        assert_eq!(std::mem::size_of::<Print>(), 72);
        assert_eq!(std::mem::size_of::<Feed>(), 72 + 72 * RING);
        assert_eq!(Feed::SPACE, 8 + 1224);
    }

    #[test]
    fn tickers() {
        assert!(valid_ticker(&ticker("MINTS")));
        assert!(valid_ticker(&ticker("MINTS.GRADS")));
        assert!(!valid_ticker(&ticker("m")));
        assert!(!valid_ticker(&ticker("mints")));
        let mut gap = ticker("AB");
        gap[5] = b'C';
        assert!(!valid_ticker(&gap));
    }

    #[test]
    fn provisional_then_final_then_correction() {
        let mut f = empty();
        assert!(f.latest().is_none());
        assert!(push(&mut f, DAY, 5, STATUS_CORRECTED).is_err(), "nothing to correct");
        push(&mut f, DAY, 100, STATUS_PROVISIONAL).unwrap();
        assert!(f.settled(DAY).is_none(), "provisional never settles");
        push(&mut f, DAY, 120, STATUS_PROVISIONAL).unwrap();
        push(&mut f, DAY, 120, STATUS_FINAL).unwrap();
        assert_eq!(f.settled(DAY).unwrap().value, 120);
        assert!(push(&mut f, DAY, 121, STATUS_FINAL).is_err(), "final is final");
        assert!(push(&mut f, DAY, 120, STATUS_CORRECTED).is_err(), "a correction changes the value");
        push(&mut f, DAY, 119, STATUS_CORRECTED).unwrap();
        assert_eq!(f.settled(DAY).unwrap().value, 119);
        assert_eq!(f.count, 4);
        assert_eq!(f.seq, 4);
    }

    #[test]
    fn order_and_ring() {
        let mut f = empty();
        push(&mut f, 2 * DAY, 1, STATUS_FINAL).unwrap();
        assert!(push(&mut f, DAY, 1, STATUS_FINAL).is_err(), "older period refused");
        push(&mut f, 3 * DAY, 1, STATUS_PROVISIONAL).unwrap();
        assert!(push(&mut f, 2 * DAY, 2, STATUS_PROVISIONAL).is_err(), "a final day takes only corrections");
        push(&mut f, 2 * DAY, 2, STATUS_CORRECTED).unwrap();
        // A provisional older than the newest period can still be corrected but not re-finalised out of order.
        push(&mut f, 4 * DAY, 7, STATUS_PROVISIONAL).unwrap();
        assert!(push(&mut f, 3 * DAY, 1, STATUS_FINAL).is_err());
        push(&mut f, 3 * DAY, 2, STATUS_CORRECTED).unwrap();
        for d in 5..40 {
            push(&mut f, d * DAY, d, STATUS_FINAL).unwrap();
        }
        assert_eq!(f.count as usize, RING);
        assert_eq!(f.latest().unwrap().value, 39);
        assert!(f.for_period(2 * DAY).is_none(), "fell out of the ring");
        assert!(push(&mut f, 2 * DAY, 9, STATUS_CORRECTED).is_err());
        assert_eq!(f.for_period(24 * DAY).unwrap().value, 24);
        assert!(f.for_period(23 * DAY).is_none());
    }

    /// What a consumer program does with a feed account's bytes (docs/Methodology.md, "Read it in a Solana program"),
    /// on the account this program wrote on a local validator: Tickerz $JOBS for Sep 2026, provisional then final.
    #[test]
    fn a_consumer_reads_the_written_feed() {
        let b64 = include_str!("../../../../src/lib/__fixtures__/oracle-feed-jobs-localnet.b64").trim();
        let data = base64_decode(b64);
        // 1. The account is a Feed (in a program: also check owner == tickerz_oracle::ID and the PDA for the ticker).
        assert_eq!(&data[..8], Feed::DISCRIMINATOR);
        let feed: &Feed = bytemuck::from_bytes(&data[8..Feed::SPACE]);
        assert_eq!(&feed.ticker[..4], b"JOBS");
        // 2. The newest print a market may settle on for the period: final or corrected, on a settleable feed.
        let sep_2026: i64 = 1_788_220_800;
        let p = feed.settled(sep_2026).expect("settled print");
        assert_eq!((p.value, feed.decimals, p.status), (29_000, 0, STATUS_FINAL));
        assert!(feed.settled(sep_2026 - 31 * 86_400).is_none());
    }

    fn base64_decode(s: &str) -> Vec<u8> {
        let val = |c: u8| match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            _ => 63,
        };
        let bytes: Vec<u8> = s.bytes().filter(|c| *c != b'=').map(val).collect();
        let mut out = Vec::with_capacity(bytes.len() * 3 / 4);
        for chunk in bytes.chunks(4) {
            let n = chunk.iter().enumerate().fold(0u32, |acc, (i, v)| acc | ((*v as u32) << (18 - 6 * i)));
            out.push((n >> 16) as u8);
            if chunk.len() > 2 { out.push((n >> 8) as u8); }
            if chunk.len() > 3 { out.push(n as u8); }
        }
        out
    }

    #[test]
    fn display_grade_never_settles() {
        let mut f = empty();
        f.grade = GRADE_DISPLAY;
        push(&mut f, DAY, 3, STATUS_FINAL).unwrap();
        assert!(f.settled(DAY).is_none());
    }
}
