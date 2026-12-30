//! Every number Tickerz signs, on Solana, carried by anyone.
//!
//! Tickerz signs each number with Ed25519. For the numbers a separate public recount covers, the recount counts again and
//! signs the final report too: `recounted_at` says when that signature was checked here, 0 while it has not been. The
//! signature is over the final report itself, so nobody can move it to another one. This program has no
//! owner, no admin and no fee. Whoever wants a number here sends the signed report and pays the rent of keeping it. The
//! program checks the signature against a pinned key and keeps the number. Nobody, Tickerz included, can write one that
//! was not signed. A final number sits after the provisional one, and a correction after both. Nothing is written over, but
//! for provisional numbers past the 1,000th (`BEFORE_RECOUNT`).
//!
//! A number is filed under its ticker, the hash of the rule it was counted under and its period, so a reader that names a
//! rule is never handed a number counted another way. The one exception is a correction made because the rule was wrong:
//! it is signed under the new rule and filed with the number it corrects, and `rule_version` says so.
//!
//! `resolve` settles a yes or no market on MetaDAO's conditional vault from a number held here, with nobody in between.
//! Tickerz publishes the number and never runs a market.
//!
//! The Ed25519 program checks the signature, in an instruction of the same transaction. The message is a label of 18 bytes
//! and the report's sha256. This program reads that instruction and requires the key and the message.
//!
//! Not audited.
use anchor_lang::prelude::*;
use anchor_lang::solana_program::{
    instruction::{AccountMeta, Instruction},
    program::invoke_signed,
};
use anchor_lang::system_program::{transfer, Transfer};

pub mod report;
use report::{is_ticker, Report, CORRECTED, FINAL, PROVISIONAL};

declare_id!("HuoQcPiqEjRaAUKMrWufGKV8oCtNPzZJ51tvEAU9nWsA");

/// The key that signs every Tickerz report.
pub const PUBLISHER: Pubkey = pubkey!("HCTmBYfjrJyenusT99huGVMVDcvhKznyb2ha18gqjVjE");
/// The same key as the text each report repeats inside itself.
pub const PUBLISHER_TEXT: &str = "HCTmBYfjrJyenusT99huGVMVDcvhKznyb2ha18gqjVjE";
/// The key of the public recount.
pub const RECOUNT: Pubkey = pubkey!("7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3");
/// What each key signs starts with its own label, so neither signature can stand in for the other.
pub const PUBLISHER_SIGNS: &[u8; 18] = b"tickerz-report-v1:";
pub const RECOUNT_SIGNS: &[u8; 18] = b"tickerz-cosign-v1:";
pub const ED25519: Pubkey = pubkey!("Ed25519SigVerify111111111111111111111111111");
pub const INSTRUCTIONS: Pubkey = pubkey!("Sysvar1nstructions1111111111111111111111111");

/// MetaDAO's conditional vault, v0.4. Only this program is ever handed the resolver's signature: a signature passed to
/// another program could be used there to settle any market that names the resolver.
pub const VAULT: Pubkey = pubkey!("VLTX1ishMBbcX3rdBWGssxawAo1Q2X2qxYFYqiGodVg");
pub const VAULT_EVENTS: Pubkey = pubkey!("63vUM8JABqSBRiyxzaKF2mwe1m63DuYKB8EUsbukf3Vg");
const RESOLVE_QUESTION: [u8; 8] = [0x34, 0x20, 0xe0, 0xb3, 0xb4, 0x08, 0x00, 0xf6];

pub const PERIOD_SEED: &[u8] = b"period";
pub const NEWEST_SEED: &[u8] = b"newest";
pub const RESOLVER_SEED: &[u8] = b"resolver";

/// An account holds 10 MB, and nobody may fill it ahead of the recounted number. From this many numbers on, while none is
/// recounted, a period grows no more by provisional ones: a later one takes the place of the last, which it replaces
/// anyway. A final number and its first correction are still added. A correction of a correction is not, and changes no
/// market. So a full period settles every question as an empty one does.
pub const BEFORE_RECOUNT: usize = 1_000;

/// How long a number has been here with its recount before a market can settle on it.
pub const WAIT: i64 = 86_400;

#[program]
pub mod tickerz_numbers {
    use super::*;

    /// Keep a signed number. Anyone can send it. One that is already here changes nothing, unless it now comes with the
    /// recount's signature.
    /// `signature` is the index, in this transaction, of the Ed25519 instruction with the publisher's signature.
    /// `recount` is the index of the one with the recount's signature on this same report, when it has one.
    /// `under` is for a correction signed under another rule than the number it corrects: that number's rule.
    pub fn carry(ctx: Context<Carry>, report: Report, signature: u8, recount: Option<u8>, under: Option<[u8; 32]>) -> Result<()> {
        let hash = sha256(&[&report.text()?]);
        signed(&hash, &PUBLISHER, PUBLISHER_SIGNS, &ctx.accounts.instructions, signature)?;
        if let Some(at) = recount {
            // The recount signs provisional reports with the same words, so its signature on one is no final number.
            require!(report.status == FINAL, NumbersError::OnlyAFinalReportIsRecounted);
            signed(&hash, &RECOUNT, RECOUNT_SIGNS, &ctx.accounts.instructions, at)?;
        }
        require!(under.is_none() || report.status == CORRECTED, NumbersError::NotTheOneItCorrects);
        let now = Clock::get()?.unix_timestamp;
        require!(report.published_at() <= now && report.period_start as i64 <= report.published_at(), NumbersError::WrongTime);

        let period = &mut ctx.accounts.period;
        let info = period.to_account_info();
        let count = period.count as usize;
        if count == 0 {
            period.ticker = padded(&report.ticker);
            period.rule_hash = under.unwrap_or(report.rule_hash);
            period.period_start = report.period_start as i64;
        }
        // A period takes one recounted number, and takes it whatever was carried before it.
        let recounted = recount.is_some() && period.recounted == 0;
        let (last, held) = {
            let data = info.try_borrow_data()?;
            (count.checked_sub(1).map(|i| Number::read(&data, i)).transpose()?, Number::find(&data, count, &hash))
        };
        if let Some(i) = held {
            if recounted {
                let mut data = info.try_borrow_mut_data()?;
                let mut n = Number::read(&data, i)?;
                n.recounted_at = now;
                n.write(&mut data, i)?;
                period.recounted = i as u32 + 1;
                // A correction may have followed it, and then the period stands at that.
                ctx.accounts.newest.follow(period.period_start, Number::read(&data, count - 1)?, true);
                emit!(Recounted { ticker: period.ticker, rule_hash: period.rule_hash, period_start: period.period_start, report_hash: hash });
            }
            return Ok(());
        }
        if !recounted {
            may_follow(last.as_ref(), &report)?;
        }
        let full = period.recounted == 0 && !recounted && count >= BEFORE_RECOUNT;
        require!(!full || report.status != CORRECTED || last.as_ref().is_some_and(|n| n.status != CORRECTED), NumbersError::Full);
        // `may_follow` has seen that the last one is provisional too, and signed earlier.
        let place = if full && report.status == PROVISIONAL { count - 1 } else { count };
        let number = Number {
            value: report.value,
            published_at: report.published_at(),
            carried_at: now,
            recounted_at: if recounted { now } else { 0 },
            report_hash: hash,
            replaces: report.replaces,
            unit: sha256(&[report.unit.as_bytes()]),
            rule_version: report.rule_version,
            decimals: report.decimals,
            status: report.status,
            cadence: report.cadence,
            settleable: report.settleable,
        };

        let len = Period::space(place + 1).max(info.data_len());
        let short = Rent::get()?.minimum_balance(len).saturating_sub(info.lamports());
        if short > 0 {
            transfer(CpiContext::new(ctx.accounts.system_program.key(), Transfer { from: ctx.accounts.payer.to_account_info(), to: info.clone() }), short)?;
        }
        info.resize(len)?;
        number.write(&mut info.try_borrow_mut_data()?, place)?;
        period.count = place as u32 + 1;
        if recounted {
            period.recounted = period.count;
        }

        let newest = &mut ctx.accounts.newest;
        newest.ticker = period.ticker;
        newest.rule_hash = period.rule_hash;
        newest.follow(period.period_start, number, period.recounted != 0);
        emit!(Carried { ticker: period.ticker, rule_hash: period.rule_hash, period_start: period.period_start, value: number.value, decimals: number.decimals, status: number.status, report_hash: hash });
        Ok(())
    }

    /// Settle a market on MetaDAO's conditional vault. The market names this program's resolver address as its oracle,
    /// `question.id()` as its question and two outcomes: yes, then no. Anyone can call it.
    pub fn resolve(ctx: Context<Resolve>, question: Question) -> Result<()> {
        let id = question.id()?;
        let oracle = ctx.accounts.resolver.key();
        // The vault settles whatever market it is handed for a resolver that signs, so the market must be this question's own.
        let (market, _) = Pubkey::find_program_address(&[b"question", &id, oracle.as_ref(), &[2]], &VAULT);
        require_keys_eq!(market, ctx.accounts.market.key(), NumbersError::AnotherMarket);

        // A ticker no report can have names no address, and no number. Without this its market could never be closed.
        let counted = if is_ticker(&question.ticker) {
            let (period, _) = Pubkey::find_program_address(&[PERIOD_SEED, question.ticker.as_bytes(), &question.rule_hash, &question.period_start.to_le_bytes()], &crate::ID);
            require_keys_eq!(period, ctx.accounts.period.key(), NumbersError::AnotherPeriod);
            Period::counted(&ctx.accounts.period)?
        } else {
            None
        };
        let (yes, no, report_hash) = question.answer(counted, Clock::get()?.unix_timestamp)?;
        let mut data = RESOLVE_QUESTION.to_vec();
        for n in [2, yes, no] {
            data.extend_from_slice(&n.to_le_bytes());
        }
        let ix = Instruction {
            program_id: VAULT,
            accounts: vec![AccountMeta::new(market, false), AccountMeta::new_readonly(oracle, true), AccountMeta::new_readonly(VAULT_EVENTS, false), AccountMeta::new_readonly(VAULT, false)],
            data,
        };
        let a = &ctx.accounts;
        invoke_signed(&ix, &[a.market.to_account_info(), a.resolver.to_account_info(), a.vault_events.to_account_info(), a.vault.to_account_info()], &[&[RESOLVER_SEED, &[ctx.bumps.resolver]]])?;
        emit!(Resolved { question: id, market, yes, no, report_hash });
        Ok(())
    }
}

/// The instruction at `at` is the Ed25519 program checking `key`'s signature on the report's hash.
fn signed(hash: &[u8; 32], key: &Pubkey, label: &[u8; 18], instructions: &AccountInfo, at: u8) -> Result<()> {
    let ix = solana_instructions_sysvar::load_instruction_at_checked(at as usize, instructions)?;
    require!(ix.program_id == ED25519 && is_signature(&ix.data, key, label, hash), NumbersError::NotSigned);
    Ok(())
}

/// One signature, with its key, signature and message inside this same instruction and in this order. The Ed25519
/// program lets an instruction point at bytes of another one, so every offset is required to be the plain one.
pub fn is_signature(data: &[u8], key: &Pubkey, label: &[u8; 18], hash: &[u8; 32]) -> bool {
    const HEADER: [u8; 16] = [1, 0, 48, 0, 0xff, 0xff, 16, 0, 0xff, 0xff, 112, 0, 50, 0, 0xff, 0xff];
    data.len() == 162 && data[..16] == HEADER && data[16..48] == key.to_bytes() && data[112..130] == label[..] && data[130..] == hash[..]
}

pub fn sha256(parts: &[&[u8]]) -> [u8; 32] {
    solana_sha256_hasher::hashv(parts).to_bytes()
}

/// ASCII, zero padded.
fn padded(ticker: &str) -> [u8; 20] {
    let mut t = [0; 20];
    t[..ticker.len()].copy_from_slice(ticker.as_bytes());
    t
}

/// What may be kept after the newest number of a period. Only a provisional number is followed by a later provisional or
/// a final one. A final number is changed by a correction that names it, and by nothing else. The recounted number is not
/// asked: false ones carried first cannot keep it out.
pub fn may_follow(last: Option<&Number>, report: &Report) -> Result<()> {
    if report.status == CORRECTED {
        require!(last.is_some_and(|n| n.report_hash == report.replaces), NumbersError::NotTheOneItCorrects);
    } else if let Some(n) = last {
        require!(n.status == PROVISIONAL && report.published_at() > n.published_at, NumbersError::NotNewer);
    }
    Ok(())
}

/// 136 bytes, little endian.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Number {
    /// value / 10^decimals, in the rule's unit.
    pub value: i64,
    /// UTC seconds, as the signed report says.
    pub published_at: i64,
    /// When it reached this chain. 0 in an empty slot.
    pub carried_at: i64,
    /// When the recount's signature on this report reached this chain, 0 before.
    pub recounted_at: i64,
    /// sha256 of the signed report.
    pub report_hash: [u8; 32],
    /// The report this one finalized or corrected, 0 on a provisional one.
    pub replaces: [u8; 32],
    /// sha256 of the unit's text.
    pub unit: [u8; 32],
    pub rule_version: u32,
    pub decimals: u8,
    /// 0 provisional, 1 final, 2 corrected: the same numbers the publisher's feeds use.
    pub status: u8,
    /// 0 hour, 1 day, 2 week, 3 month.
    pub cadence: u8,
    /// The report says a market may settle on it.
    pub settleable: bool,
}

/// Where the report's hash sits in a number's 136 bytes.
const REPORT_HASH: std::ops::Range<usize> = 32..64;

/// Numbers are read and written in place, one at a time. A program has 32 KB of memory for a whole transaction, and a
/// list read whole would fill it at 60 to 120 numbers, after which nothing could follow, a correction included.
impl Number {
    fn slot(i: usize) -> std::ops::Range<usize> {
        Period::space(i)..Period::space(i + 1)
    }

    fn read(period: &[u8], i: usize) -> Result<Number> {
        Ok(Number::deserialize(&mut &period[Self::slot(i)])?)
    }

    fn write(&self, period: &mut [u8], i: usize) -> Result<()> {
        Ok(self.serialize(&mut &mut period[Self::slot(i)])?)
    }

    /// The place of the one of `count` numbers that this report gave.
    fn find(period: &[u8], count: usize, hash: &[u8; 32]) -> Option<usize> {
        period[Period::space(0)..Period::space(count)].chunks_exact(136).position(|n| n[REPORT_HASH] == hash[..])
    }
}

/// Every number held for one period, in the order it came: after these fields come `count` numbers of 136 bytes.
/// The last one is what the period stands at.
#[account]
#[derive(Debug, PartialEq, Eq)]
pub struct Period {
    pub ticker: [u8; 20],
    pub rule_hash: [u8; 32],
    pub period_start: i64,
    pub count: u32,
    /// The place of the recounted number, 1 for the first, 0 while there is none.
    pub recounted: u32,
}

impl Period {
    pub const fn space(numbers: usize) -> usize {
        8 + 20 + 32 + 8 + 4 + 4 + 136 * numbers
    }

    /// The final number the recount signed and when a correction of it was carried, if one was. None while there is no
    /// such number. The address is checked by the caller, so an empty account means no number and never a wrong one.
    fn counted(info: &AccountInfo) -> Result<Option<(Number, Option<i64>)>> {
        if info.owner != &crate::ID {
            return Ok(None);
        }
        let data = info.try_borrow_data()?;
        let period = Period::try_deserialize(&mut &data[..])?;
        let Some(i) = (period.recounted as usize).checked_sub(1) else { return Ok(None) };
        // Only corrections of it come after it.
        let corrected = if i + 1 < period.count as usize { Some(Number::read(&data, i + 1)?.carried_at) } else { None };
        Ok(Some((Number::read(&data, i)?, corrected)))
    }
}

/// A period and the number it stands at.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Current {
    pub period_start: i64,
    pub number: Number,
}

/// The newest numbers of a ticker under one rule, at one address that never changes.
#[account]
#[derive(Default, Debug, PartialEq, Eq)]
pub struct Newest {
    pub ticker: [u8; 20],
    pub rule_hash: [u8; 32],
    /// The newest period carried here.
    pub newest: Current,
    /// The newest period the recount signed. When its number was corrected since, this holds the correction, whose
    /// `recounted_at` is 0. Empty (carried_at 0) while no recount has been shown.
    pub recounted: Current,
}

impl Newest {
    pub const SPACE: usize = 8 + 20 + 32 + 2 * (8 + 136);

    /// `number` is what the period stands at now, and `recounted` says whether the recount signed one of its numbers.
    fn follow(&mut self, period_start: i64, number: Number, recounted: bool) {
        let now = Current { period_start, number };
        let reaches = |c: &Current| c.number.carried_at == 0 || period_start >= c.period_start;
        if reaches(&self.newest) {
            self.newest = now;
        }
        if recounted && reaches(&self.recounted) {
            self.recounted = now;
        }
    }
}

/// A yes or no question about one number.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug, PartialEq, Eq)]
pub struct Question {
    pub ticker: String,
    pub rule_hash: [u8; 32],
    pub period_start: u64,
    /// A number signed before this moment is not used.
    pub period_end: i64,
    /// Yes when the number is above this, no when equal or below.
    pub above: i64,
    /// Of `above`.
    pub decimals: u8,
    /// The number and its recount must be here before this moment, or the question is void.
    pub deadline: i64,
}

impl Question {
    /// What the market is made with: sha256 of these words and the fields as sent.
    pub fn id(&self) -> Result<[u8; 32]> {
        let mut fields = Vec::with_capacity(96);
        self.serialize(&mut fields)?;
        Ok(sha256(&[b"tickerz-question/1", &fields]))
    }

    /// What the question pays now: (1, 0) yes, (0, 1) no, (1, 1) void, and the report it stands on. An error while open.
    ///
    /// It settles only on a number that is final, marked settleable by its rule and signed by the public recount, that
    /// reached this chain with the recount's signature before the deadline, and only a day after it did. The day is there
    /// so that anyone can carry a correction. When it is over the answer is fixed: a correction carried later changes
    /// nothing, so nobody gains by sending one just ahead of `resolve`. This program knows only what has been carried: a
    /// correction nobody brings within the day is not seen, and neither is a doubt Tickerz has raised without signing one.
    ///
    /// A number that never comes, comes without its recount, or was corrected in time does not settle as no. After the
    /// deadline the question is void and pays both sides half.
    pub fn answer(&self, counted: Option<(Number, Option<i64>)>, now: i64) -> Result<(u32, u32, [u8; 32])> {
        if let Some((n, corrected)) = counted {
            let fixed = n.recounted_at + WAIT;
            let stands = n.recounted_at < self.deadline && corrected.is_none_or(|at| at >= fixed);
            if stands && n.settleable && n.decimals == self.decimals && n.published_at >= self.period_end {
                // A number that came in time is waited for, even past the deadline.
                require!(now >= fixed, NumbersError::NotReady);
                return Ok(if n.value > self.above { (1, 0, n.report_hash) } else { (0, 1, n.report_hash) });
            }
        }
        require!(now >= self.deadline, NumbersError::NotReady);
        Ok((1, 1, [0; 32]))
    }
}

#[derive(Accounts)]
#[instruction(report: Report, signature: u8, recount: Option<u8>, under: Option<[u8; 32]>)]
pub struct Carry<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    // It grows with each number, so an account that is there already keeps the size it has.
    #[account(init_if_needed, payer = payer, space = Period::space(0).max(period.to_account_info().data_len()), seeds = [PERIOD_SEED, report.ticker.as_bytes(), &under.unwrap_or(report.rule_hash), &report.period_start.to_le_bytes()], bump)]
    pub period: Account<'info, Period>,
    #[account(init_if_needed, payer = payer, space = Newest::SPACE, seeds = [NEWEST_SEED, report.ticker.as_bytes(), &under.unwrap_or(report.rule_hash)], bump)]
    pub newest: Account<'info, Newest>,
    /// CHECK: the instructions sysvar, by address.
    #[account(address = INSTRUCTIONS)]
    pub instructions: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Resolve<'info> {
    /// CHECK: the period's own address, derived in `resolve`. It may hold nothing, which is an answer too once the deadline has passed.
    pub period: UncheckedAccount<'info>,
    /// CHECK: an address with no account, which signs for this program.
    #[account(seeds = [RESOLVER_SEED], bump)]
    pub resolver: UncheckedAccount<'info>,
    /// CHECK: derived from the question in `resolve`, and read by the vault.
    #[account(mut)]
    pub market: UncheckedAccount<'info>,
    /// CHECK: by address.
    #[account(address = VAULT_EVENTS)]
    pub vault_events: UncheckedAccount<'info>,
    /// CHECK: by address.
    #[account(address = VAULT)]
    pub vault: UncheckedAccount<'info>,
}

#[event]
pub struct Carried {
    pub ticker: [u8; 20],
    pub rule_hash: [u8; 32],
    pub period_start: i64,
    pub value: i64,
    pub decimals: u8,
    pub status: u8,
    pub report_hash: [u8; 32],
}

#[event]
pub struct Recounted {
    pub ticker: [u8; 20],
    pub rule_hash: [u8; 32],
    pub period_start: i64,
    pub report_hash: [u8; 32],
}

#[event]
pub struct Resolved {
    pub question: [u8; 32],
    pub market: Pubkey,
    pub yes: u32,
    pub no: u32,
    pub report_hash: [u8; 32],
}

#[error_code]
pub enum NumbersError {
    #[msg("These fields do not make a Tickerz report.")]
    NotAReport,
    #[msg("The instruction named does not hold that key's signature on this report.")]
    NotSigned,
    #[msg("The recount's signature counts only on a final report.")]
    OnlyAFinalReportIsRecounted,
    #[msg("The report says it was signed later than now, or before its period began.")]
    WrongTime,
    #[msg("This period takes no more corrections of a correction before a recounted number.")]
    Full,
    #[msg("A later number is already held for this period.")]
    NotNewer,
    #[msg("The report this one corrects is not the newest one held.")]
    NotTheOneItCorrects,
    #[msg("The question is still open.")]
    NotReady,
    #[msg("That market is not this question's.")]
    AnotherMarket,
    #[msg("That account is not where the question's number is kept.")]
    AnotherPeriod,
}
