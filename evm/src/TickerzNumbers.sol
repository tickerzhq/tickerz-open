// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {SignedReport} from "./SignedReport.sol";
import {TickerzKeys} from "./TickerzKeys.sol";

/// Every number Tickerz signs, on any EVM chain, carried by anyone.
///
/// Tickerz signs each number with Ed25519. For the numbers a separate public recount covers, the recount counts again
/// and signs too: `recountedAt` says when that signature was checked here, 0 while it has not been. This contract has no owner, no
/// admin, no fee and no upgrade. Whoever wants a number here sends the signed report. The contract checks the
/// signatures against two pinned keys, reads the number out of the signed text and keeps it. Tickerz cannot stop a
/// number from being carried, and nobody, Tickerz included, can write one that was not signed.
///
/// A number is filed under its ticker and the hash of the rule it was counted under, so a reader that names a rule is
/// never handed a number counted another way. Nothing is written over: a final number sits after the provisional one,
/// and a correction after both. The one exception to the rule's hash is a correction made because the rule was wrong:
/// it is signed under the new rule and filed with the number it corrects, with status 2.
///
/// The recount outranks the publisher's key alone. A period takes one recounted final number, and takes it whatever
/// was carried before it, so a number the recount never signed cannot keep the recounted one out. How many numbers a
/// period holds changes neither the cost of carrying one nor the cost of `settling`.
///
/// Not audited.
contract TickerzNumbers {
    using SignedReport for bytes;

    /// A signed report, and its recount when it is final.
    struct Signed {
        bytes report; // canonical JSON, exactly as signed
        uint256 tail; // where `],"status":"` begins in it
        bytes32[2] signature; // the publisher's Ed25519 signature: R, S
        bytes provisional; // the report the recount signed, or empty
        uint256 provisionalTail;
        bytes32[2] recount; // the recount's Ed25519 signature: R, S
    }

    struct Number {
        int64 value; // value / 10^decimals, in the rule's unit
        uint40 periodStart; // UTC seconds
        uint40 publishedAt; // UTC seconds, as the signed report says
        uint40 carriedAt; // when it reached this chain
        uint8 decimals;
        uint8 status; // 0 provisional, 1 final, 2 corrected
        uint40 recountedAt; // when the recount key's signature on the same number reached this chain, 0 before
        bool settleable; // the report says a market may settle on it
        bytes32 reportHash; // sha256 of the signed report
    }

    TickerzKeys public immutable keys;
    /// keccak256 of the publisher's address in base58, which every report repeats inside itself.
    bytes32 public immutable publisherText;

    mapping(bytes32 id => mapping(uint40 periodStart => Number[])) private numbers;
    /// Where each report kept here is: the rule it is filed under, and its place in the period (1 for the first).
    struct Place {
        bytes32 ruleHash;
        uint256 place;
    }

    mapping(bytes32 reportHash => Place) private filed;
    /// The place of a period's recounted final number, 0 while there is none.
    mapping(bytes32 id => mapping(uint40 periodStart => uint256)) private recountedPlace;
    mapping(bytes32 id => uint40) private newestPeriod;
    mapping(bytes32 id => uint40) private newestRecounted;

    /// `ruleHash` is the rule the number is filed under, so `id` is always `idOf(ticker, ruleHash)`.
    event Carried(
        bytes32 indexed id, bytes20 indexed ticker, uint40 indexed periodStart, bytes32 ruleHash, int64 value, uint8 decimals, uint8 status, bool recounted, bytes32 reportHash
    );

    error NotSignedByTickerz();
    error NotSignedByTheRecount();
    error RecountIsOfAnotherNumber();
    error DisputeWindowOpen();
    /// It says it was signed later than now, or before its own period began.
    error WrongTime();
    error AlreadyCarried();
    error NotNewer();
    error NotTheOneItCorrects();
    error NoNumber();

    constructor(TickerzKeys keys_, string memory publisherAddress) {
        keys = keys_;
        publisherText = keccak256(bytes(publisherAddress));
    }

    /// What a ticker's numbers under one rule are filed under.
    function idOf(bytes20 ticker, bytes32 ruleHash) public pure returns (bytes32) {
        return keccak256(abi.encode("tickerz", ticker, ruleHash));
    }

    /// Check a signed report without storing it. Reverts unless the publisher signed it and, when a recount is
    /// given, the recount signed the same number. `id` is under the rule the report names. `carry` files a correction
    /// with the number it corrects, and returns that id, which is another one when the rule has changed.
    function check(Signed calldata s) public view returns (bytes32 id, SignedReport.Fields memory f, bytes32 reportHash, bool recounted) {
        reportHash = sha256(s.report);
        if (!keys.publisherSigned(reportHash, s.signature[0], s.signature[1])) revert NotSignedByTickerz();
        f = s.report.read(s.tail);
        if (f.publisher != publisherText) revert NotSignedByTickerz();
        if (f.publishedAt > block.timestamp || f.periodStart > f.publishedAt) revert WrongTime();
        id = idOf(f.ticker, f.ruleHash);
        if (s.provisional.length != 0) {
            // The recount signs the provisional report, and the final report names that one by its hash. Both texts
            // are read, so the recount's number is compared and not assumed.
            bytes32 h = sha256(s.provisional);
            if (!keys.recountSigned(h, s.recount[0], s.recount[1])) revert NotSignedByTheRecount();
            SignedReport.Fields memory g = s.provisional.read(s.provisionalTail);
            if (f.status != SignedReport.FINAL || g.status != SignedReport.PROVISIONAL || f.replaces != h) revert RecountIsOfAnotherNumber();
            // A dispute can be raised for 24 hours after the provisional report, or 2 for an hourly number.
            if (f.publishedAt < g.publishedAt + (f.cadence == 0 ? 2 hours : 24 hours)) revert DisputeWindowOpen();
            // Every other field of the two reports is the same.
            (g.status, g.replaces, g.publishedAt) = (f.status, f.replaces, f.publishedAt);
            if (keccak256(abi.encode(g)) != keccak256(abi.encode(f))) revert RecountIsOfAnotherNumber();
            recounted = true;
        }
    }

    /// Check a signed report and keep its number. Anyone can call it.
    function carry(Signed calldata s) external returns (bytes32 id) {
        SignedReport.Fields memory f;
        bytes32 h;
        bool recounted;
        (id, f, h, recounted) = check(s);
        bytes32 rule = f.ruleHash;
        if (f.status == SignedReport.CORRECTED && filed[f.replaces].ruleHash != 0) {
            rule = filed[f.replaces].ruleHash;
            id = idOf(f.ticker, rule);
        }
        Number[] storage held = numbers[id][f.periodStart];
        uint256 n = held.length;
        uint256 at = filed[h].place;
        if (at != 0) {
            // Already here. A final report can still gain its recount, even after a correction has followed it.
            if (!recounted || held[at - 1].recountedAt != 0) revert AlreadyCarried();
            if (recountedPlace[id][f.periodStart] != 0) revert NotNewer();
            held[at - 1].recountedAt = uint40(block.timestamp);
        } else {
            if (f.status == SignedReport.CORRECTED) {
                if (n == 0 || held[n - 1].reportHash != f.replaces) revert NotTheOneItCorrects();
            } else if (n != 0 && !(recounted && recountedPlace[id][f.periodStart] == 0)) {
                // Only a provisional number is followed by a later provisional or a final one. A final number is
                // changed by a correction that names it, and by nothing else but the period's one recounted number.
                if (held[n - 1].status != SignedReport.PROVISIONAL || f.publishedAt <= held[n - 1].publishedAt) revert NotNewer();
            }
            at = n + 1;
            filed[h] = Place(rule, at);
            held.push(Number(f.value, f.periodStart, f.publishedAt, uint40(block.timestamp), f.decimals, f.status, recounted ? uint40(block.timestamp) : 0, f.settleable, h));
        }
        if (recounted) recountedPlace[id][f.periodStart] = at;
        if (f.periodStart > newestPeriod[id]) newestPeriod[id] = f.periodStart;
        if (recounted && f.periodStart > newestRecounted[id]) newestRecounted[id] = f.periodStart;
        emit Carried(id, f.ticker, f.periodStart, rule, f.value, f.decimals, f.status, recounted, h);
    }

    /// Every number held for a period, in the order it was signed.
    function history(bytes32 id, uint40 periodStart) external view returns (Number[] memory) {
        return numbers[id][periodStart];
    }

    /// One number of a period by its place, 1 for the first.
    function numberAt(bytes32 id, uint40 periodStart, uint256 place) external view returns (Number memory) {
        if (place == 0 || place > numbers[id][periodStart].length) revert NoNumber();
        return numbers[id][periodStart][place - 1];
    }

    /// What a market settles on: the period's recounted final number, and when the correction that follows it reached
    /// this chain, 0 while there is none. Its cost does not grow with what the period holds.
    function settling(bytes32 id, uint40 periodStart) external view returns (bool found, Number memory n, uint40 correctedAt) {
        uint256 at = recountedPlace[id][periodStart];
        if (at == 0) return (false, n, 0);
        Number[] storage held = numbers[id][periodStart];
        n = held[at - 1];
        if (at < held.length) correctedAt = held[at].carriedAt;
        found = true;
    }

    /// The number a period stands at, and how many it has had.
    function numberFor(bytes32 id, uint40 periodStart) public view returns (Number memory n, uint256 count) {
        count = numbers[id][periodStart].length;
        if (count == 0) revert NoNumber();
        n = numbers[id][periodStart][count - 1];
    }

    /// The newest period's number. With `recounted`, the newest period the recount signed: when that number was
    /// corrected since, this returns the correction, whose `recountedAt` is 0.
    function newest(bytes32 id, bool recounted) external view returns (Number memory n, uint256 count) {
        return numberFor(id, recounted ? newestRecounted[id] : newestPeriod[id]);
    }
}
