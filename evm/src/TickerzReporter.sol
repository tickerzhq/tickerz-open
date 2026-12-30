// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {TickerzResolver} from "./TickerzResolver.sol";

/// The two calls this makes on Polymarket's OracleAggregator (Protocol V2, on Polygon).
interface IOracleAggregator {
    function reportResult(bytes32 requestId, uint256[] calldata result) external;
    /// 0 a yes or no market. 1 ranges that resolve one by one, 2 ranges that resolve at once. 3 and 4 are a ladder: ranges
    /// with bets above or below each line beside them, at once (3) or one by one (4).
    function getRequestShape(bytes32 requestId) external view returns (uint8 marketType, uint16 resultLength);
}

/// Reports a signed Tickerz number to a Polymarket Protocol V2 market. A V2 market takes its
/// result from the reporter modules its operator gave it. This is one: it takes the question once, usually when the market
/// is opened, and once the number is fixed anyone can call `report`. It waits for
/// a number, and finds one void, by the same rule as TickerzResolver.
///
/// `lines` cut the number into ranges, lowest first: n lines make n + 1 ranges, and a number equal to a line is in the
/// range below it. The winner is how many lines the number is above, so exactly one range wins. A yes or no market has
/// one line, and yes is the range above it. On a ladder Polymarket's own contract works out each line from the winner.
/// When a ladder resolves one by one, finalize the winner first: before it, a losing range in the middle can be refused.
///
/// A void yes or no market pays both sides half. For a void market with ranges `report` refuses, and the market waits
/// for its arbitrator or for Polymarket to decide.
///
/// What it pays is proved in lean/Ranges.lean. A change to it changes both.
///
/// Only Polymarket's operator opens a V2 market and picks its reporters. Polymarket has not reviewed, listed or used
/// this. Tickerz publishes the number and never runs a market.
contract TickerzReporter {
    struct Market {
        bytes32 id; // TickerzNumbers.idOf(ticker, ruleHash)
        uint40 periodStart; // the period the market is about
        uint40 periodEnd; // a number signed before this moment is not used
        uint8 decimals; // of `lines`
        uint40 deadline; // the number and its recount must be on this chain before this moment, or the market is void
        int64[] lines;
    }

    TickerzResolver public immutable resolver;
    IOracleAggregator public immutable aggregator;
    /// The hash of each market's terms, by event. Written once.
    mapping(bytes29 => bytes32) public terms;

    uint256 private constant WHOLE = 1_000_000;

    event Opened(bytes29 indexed eventId, bytes32 indexed id, uint40 periodStart, Market market);
    event Reported(bytes32 indexed conditionId, uint256 result, bytes32 reportHash);

    error NotTheAggregator();
    error AlreadyOpened();
    error BadLines();
    error BadDates();
    error UnknownKind();
    error OtherTerms();
    error NoSuchRange();
    error Void();

    constructor(TickerzResolver resolver_, IOracleAggregator aggregator_) {
        resolver = resolver_;
        aggregator = aggregator_;
    }

    modifier onlyAggregator() {
        if (msg.sender != address(aggregator)) revert NotTheAggregator();
        _;
    }

    /// Called by the aggregator when a market is given this reporter, once for each event. `data` is one abi encoded Market.
    function initializeReporterModule(bytes29 eventId, bytes calldata data) external onlyAggregator {
        if (terms[eventId] != 0) revert AlreadyOpened();
        Market memory m = abi.decode(data, (Market));
        (uint8 kind,) = aggregator.getRequestShape(bytes32(eventId));
        if (kind > 4) revert UnknownKind();
        if (m.periodStart >= m.periodEnd || m.periodEnd >= m.deadline || block.timestamp >= m.deadline) revert BadDates();
        // How many ranges the event has room for is in its id. A yes or no market says 0. Spare ones can't win. On a ladder
        // a spare one would be a line nobody set, so there it has to be exact.
        uint256 slots = slotsOf(eventId);
        uint256 ranges = m.lines.length + 1;
        if (ranges == 1 || (kind == 0 ? ranges != 2 : kind < 3 ? ranges > slots : ranges != slots)) revert BadLines();
        for (uint256 i = 1; i < m.lines.length; i++) if (m.lines[i] <= m.lines[i - 1]) revert BadLines();
        terms[eventId] = keccak256(abi.encode(m));
        emit Opened(eventId, m.id, m.periodStart, m);
    }

    /// The aggregator tells every reporter when a market's text is edited. The question here can't be, so nothing is done.
    function updateRules(bytes32, bytes calldata) external view onlyAggregator {}

    /// Reports one condition. Anyone can call it, with the terms the market was opened with.
    function report(bytes32 conditionId, Market calldata m) external {
        (uint256 result, bytes32 reportHash) = resultOf(conditionId, m);
        uint256[] memory out = new uint256[](1);
        out[0] = result;
        emit Reported(conditionId, result, reportHash);
        aggregator.reportResult(conditionId, out);
    }

    /// What `report` would send now. Reverts while the number is not fixed.
    function resultOf(bytes32 conditionId, Market calldata m) public view returns (uint256 result, bytes32 reportHash) {
        if (terms[bytes29(conditionId)] != keccak256(abi.encode(m))) revert OtherTerms();
        (uint8 kind,) = aggregator.getRequestShape(conditionId);
        uint256 range = uint16(uint256(conditionId) >> 8);
        // A spare slot is a condition too. It can't win, so it reports 0.
        if (range > m.lines.length && range >= slotsOf(bytes29(conditionId))) revert NoSuchRange();
        uint256 winner;
        for (; winner < m.lines.length; winner++) {
            (uint256 yes, uint256 no, bytes32 hash) = resolver.answer(TickerzResolver.Question(m.id, m.periodStart, m.periodEnd, m.lines[winner], m.decimals, m.deadline));
            if (yes == no) {
                if (kind != 0) revert Void();
                return (WHOLE / 2, 0);
            }
            reportHash = hash;
            if (yes == 0) break;
        }
        if (kind == 2 || kind == 3) return (winner, reportHash);
        result = (kind == 0 ? winner == 1 : winner == range) ? WHOLE : 0;
    }

    function slotsOf(bytes29 eventId) private pure returns (uint256) {
        return uint16(uint256(bytes32(eventId)) >> 104);
    }
}
