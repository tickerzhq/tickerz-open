// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// Reads the fields of a Tickerz signed report (tickerz-report/1) from its canonical JSON: keys sorted at every depth,
/// no whitespace, integers only. Every byte outside `sources` is matched against that one form, so a document that
/// is not a report reverts. The whole text is ASCII with no control character, and at most MAX bytes, so what is a
/// report here is one on Solana too. It proves nothing on its own: call it on bytes whose signature has been checked.
library SignedReport {
    struct Fields {
        bytes20 ticker; // ASCII, zero padded
        bytes32 ruleHash;
        bytes32 replaces; // `corrects` on a correction, `finalizes` on a final report, else 0
        int64 value; // value / 10^decimals, in `unit`
        uint40 periodStart; // UTC seconds
        uint40 publishedAt; // UTC seconds, as the report says
        uint32 ruleVersion;
        uint8 decimals;
        uint8 status; // 0 provisional, 1 final, 2 corrected: the same numbers the Solana feeds use
        uint8 cadence; // 0 hour, 1 day, 2 week, 3 month
        bool settleable;
        bytes32 unit; // keccak256 of the unit's text
        bytes32 publisher; // keccak256 of the publisher's base58 address
    }

    uint256 private constant SPACES = 0x2020202020202020202020202020202020202020202020202020202020202020;
    uint8 internal constant PROVISIONAL = 0;
    uint8 internal constant FINAL = 1;
    uint8 internal constant CORRECTED = 2;

    /// The longest report. Real ones are under 1,500 bytes, and one this long still fits a Solana transaction.
    uint256 internal constant MAX = 3072;

    error NotAReport(uint256 at);

    /// @param j the canonical JSON
    /// @param tail where `],"status":"` begins. `sources` is skipped by it instead of being read byte by byte. A wrong
    /// one reverts: a raw quote cannot sit inside a JSON string, so those bytes can only be the end of the list, and
    /// everything from there to the last byte is matched.
    function read(bytes calldata j, uint256 tail) internal pure returns (Fields memory f) {
        ascii(j);
        uint256 i;
        bytes calldata s;
        (, i) = text(j, lit(j, 0, '{"agreement":"'));
        (s, i) = text(j, lit(j, i, ',"cadence":"'));
        f.cadence = cadence(s, i);
        i = lit(j, i, ',"corrects":');
        bytes32 corrects;
        (corrects, i) = hashOrNull(j, i);
        uint256 n;
        (n, i) = digits(j, lit(j, i, ',"decimals":'));
        if (n > 12) revert NotAReport(i);
        f.decimals = uint8(n);
        bytes32 finalizes;
        (finalizes, i) = hashOrNull(j, lit(j, i, ',"finalizes":'));
        i = lit(j, i, ',"kind":"index","period":"');
        (, i) = text(j, i);
        (n, i) = digits(j, lit(j, i, ',"period_start":'));
        if (n > type(uint40).max) revert NotAReport(i);
        f.periodStart = uint40(n);
        (s, i) = text(j, lit(j, i, ',"published_at":"'));
        f.publishedAt = time(s, i);
        (s, i) = text(j, lit(j, i, ',"publisher":"'));
        f.publisher = keccak256(s);
        i = lit(j, i, ',"rule":{"hash":"');
        f.ruleHash = hash(j, i);
        if (f.ruleHash == 0) revert NotAReport(i);
        (n, i) = digits(j, lit(j, i + 64, '","version":'));
        if (n > type(uint32).max) revert NotAReport(i);
        f.ruleVersion = uint32(n);
        i = lit(j, i, '},"schema":"tickerz-report/1","settleable":');
        if (at(j, i) == "t") {
            f.settleable = true;
            i = lit(j, i, "true");
        } else {
            i = lit(j, i, "false");
        }
        i = lit(j, i, ',"sources":[');
        if (tail < i) revert NotAReport(tail);

        (s, i) = text(j, lit(j, tail, '],"status":"'));
        bytes32 k = keccak256(s);
        if (k == keccak256("final")) f.status = FINAL;
        else if (k == keccak256("corrected")) f.status = CORRECTED;
        else if (k != keccak256("provisional")) revert NotAReport(i);
        if ((f.status == CORRECTED) != (corrects != 0) || (f.status == FINAL) != (finalizes != 0)) revert NotAReport(i);
        f.replaces = corrects | finalizes;
        (s, i) = text(j, lit(j, i, ',"ticker":"'));
        f.ticker = ticker(s, i);
        (s, i) = text(j, lit(j, i, ',"unit":"'));
        f.unit = keccak256(s);
        i = lit(j, i, ',"value":"');
        bool minus = at(j, i) == "-";
        (n, i) = digits(j, minus ? i + 1 : i);
        if (n > uint256(uint64(type(int64).max)) + (minus ? 1 : 0) || (minus && n == 0)) revert NotAReport(i);
        // Cast through uint64 so the smallest int64, which has no positive twin, negates without a revert.
        unchecked {
            f.value = minus ? int64(uint64(0) - uint64(n)) : int64(uint64(n));
        }
        if (lit(j, i, '"}') != j.length) revert NotAReport(i);
    }

    /// Every byte is 0x20 to 0x7f, read 32 at a time: the top bit is clear, and one of the two below it is set.
    function ascii(bytes calldata j) private pure {
        if (j.length > MAX) revert NotAReport(MAX);
        for (uint256 i; i < j.length; i += 32) {
            uint256 left = j.length - i;
            uint256 w = left < 32 ? uint256(bytes32(j[i:])) | (type(uint256).max >> (8 * left)) & SPACES : uint256(bytes32(j[i:i + 32]));
            if (w & (SPACES << 2) != 0 || (w | (w << 1)) & (SPACES << 1) != SPACES << 1) revert NotAReport(i);
        }
    }

    /// The bytes at `i` must be `want`; returns the position after them.
    function lit(bytes calldata j, uint256 i, string memory want) private pure returns (uint256 end) {
        end = i + bytes(want).length;
        if (end > j.length || keccak256(j[i:end]) != keccak256(bytes(want))) revert NotAReport(i);
    }

    function at(bytes calldata j, uint256 i) private pure returns (bytes1) {
        if (i >= j.length) revert NotAReport(i);
        return j[i];
    }

    /// The text of a JSON string whose opening quote was at i - 1, and the position after its closing quote. Tickerz
    /// signs none with a backslash or a control character outside `sources`, and one that has any is no report.
    function text(bytes calldata j, uint256 i) private pure returns (bytes calldata s, uint256 end) {
        end = i;
        for (bytes1 c = at(j, end); c != '"'; c = at(j, end)) {
            if (c == "\\" || uint8(c) < 32) revert NotAReport(end);
            end += 1;
        }
        s = j[i:end];
        end += 1;
    }

    function digits(bytes calldata j, uint256 i) private pure returns (uint256 n, uint256 end) {
        end = i;
        while (end < j.length) {
            uint8 c = uint8(j[end]);
            if (c < 48 || c > 57) break;
            n = n * 10 + (c - 48);
            end++;
        }
        // Canonical integers: at least one digit and no leading zero.
        if (end == i || end - i > 19 || (end - i > 1 && j[i] == "0")) revert NotAReport(i);
    }

    function hashOrNull(bytes calldata j, uint256 i) private pure returns (bytes32 h, uint256 end) {
        if (at(j, i) != '"') return (0, lit(j, i, "null"));
        h = hash(j, i + 1);
        if (h == 0) revert NotAReport(i);
        end = lit(j, i + 65, '"');
    }

    /// 64 lowercase hex characters.
    function hash(bytes calldata j, uint256 i) private pure returns (bytes32) {
        if (i + 64 > j.length) revert NotAReport(i);
        uint256 h;
        for (uint256 k = i; k < i + 64; k++) {
            uint8 c = uint8(j[k]);
            if (c >= 48 && c <= 57) h = (h << 4) | (c - 48);
            else if (c >= 97 && c <= 102) h = (h << 4) | (c - 87);
            else revert NotAReport(k);
        }
        return bytes32(h);
    }

    function ticker(bytes calldata s, uint256 i) private pure returns (bytes20) {
        if (s.length < 2 || s.length > 20) revert NotAReport(i);
        for (uint256 k; k < s.length; k++) {
            uint8 c = uint8(s[k]);
            if (!((c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c == 46)) revert NotAReport(i);
        }
        return bytes20(s);
    }

    function cadence(bytes calldata s, uint256 i) private pure returns (uint8) {
        bytes32 k = keccak256(s);
        if (k == keccak256("month")) return 3;
        if (k == keccak256("week")) return 2;
        if (k == keccak256("day")) return 1;
        if (k == keccak256("hour")) return 0;
        revert NotAReport(i);
    }

    /// "2026-12-05T15:10:13.852Z" as UTC seconds. The milliseconds are dropped. A day that does not exist reverts.
    function time(bytes calldata s, uint256 i) private pure returns (uint40) {
        if (s.length != 24 || s[4] != "-" || s[7] != "-" || s[10] != "T" || s[13] != ":" || s[16] != ":" || s[19] != "." || s[23] != "Z") revert NotAReport(i);
        uint256 y = pair(s, 0, i) * 100 + pair(s, 2, i);
        uint256 m = pair(s, 5, i);
        uint256 d = pair(s, 8, i);
        uint256 h = pair(s, 11, i);
        uint256 mi = pair(s, 14, i);
        uint256 se = pair(s, 17, i);
        pair(s, 20, i);
        pair(s, 21, i);
        if (y < 1970 || m == 0 || m > 12 || d == 0 || d > monthDays(y, m) || h > 23 || mi > 59 || se > 59) revert NotAReport(i);
        // Days from the civil calendar (Howard Hinnant, chrono-compatible low-level date algorithms).
        if (m <= 2) y -= 1;
        uint256 era = y / 400;
        uint256 yoe = y - era * 400;
        uint256 doy = (153 * (m > 2 ? m - 3 : m + 9) + 2) / 5 + d - 1;
        uint256 doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        return uint40((era * 146097 + doe - 719468) * 86400 + h * 3600 + mi * 60 + se);
    }

    function monthDays(uint256 y, uint256 m) private pure returns (uint256) {
        if (m == 2) return y % 4 == 0 && (y % 100 != 0 || y % 400 == 0) ? 29 : 28;
        return m == 4 || m == 6 || m == 9 || m == 11 ? 30 : 31;
    }

    function pair(bytes calldata s, uint256 k, uint256 i) private pure returns (uint256) {
        uint8 a = uint8(s[k]);
        uint8 b = uint8(s[k + 1]);
        if (a < 48 || a > 57 || b < 48 || b > 57) revert NotAReport(i);
        return uint256(a - 48) * 10 + (b - 48);
    }
}
