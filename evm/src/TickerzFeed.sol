// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {TickerzNumbers} from "./TickerzNumbers.sol";

/// The five functions of AggregatorV3Interface, as published by Chainlink under MIT.
interface AggregatorV3Interface {
    function decimals() external view returns (uint8);
    function description() external view returns (string memory);
    function version() external view returns (uint256);
    function getRoundData(uint80 roundId) external view returns (uint80, int256, uint256, uint256, uint80);
    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80);
}

/// One Tickerz number under one rule, with its corrections, read the way contracts already read a price feed. Run by nobody: it reads TickerzNumbers.
/// Not a Chainlink feed, and not affiliated with Chainlink.
///
/// `answer` is the number, `startedAt` the start of the period it counts and `updatedAt` when Tickerz signed it. A
/// monthly count is weeks old by nature, so a reader sets its staleness limit by the number's own calendar.
/// A round is one signed number: its id is the period's start shifted left by 16 bits, plus its place in the period
/// (1 for the first). Ids rise with time and are not consecutive.
contract TickerzFeed is AggregatorV3Interface {
    TickerzNumbers public immutable numbers;
    bytes32 public immutable id;
    bytes32 public immutable ruleHash;
    /// Only numbers the public recount signed as well.
    bool public immutable recountedOnly;
    uint8 public immutable decimals;
    uint256 public constant version = 1;
    string public description;

    /// The newest recounted number was corrected, and no recount stands behind the correction. It is in
    /// `numbers.history`. The feed answers again with the next period under this rule. When the correction came with a
    /// new rule there is none: later periods are under the new one, and so is the feed to read.
    error Corrected();
    error NoRound();
    /// A number with other decimals than this feed says: only a correction signed under another rule can have them.
    error OtherDecimals();

    constructor(TickerzNumbers numbers_, bytes20 ticker, bytes32 ruleHash_, bool recountedOnly_) {
        numbers = numbers_;
        ruleHash = ruleHash_;
        recountedOnly = recountedOnly_;
        id = numbers_.idOf(ticker, ruleHash_);
        // The rule fixes the decimals. The newest number can be a correction under another rule, so they come from the
        // recounted number, or on a feed of every number from the period's first, which is never a correction.
        (TickerzNumbers.Number memory n,) = numbers_.newest(id, recountedOnly_);
        if (recountedOnly_) (, n,) = numbers_.settling(id, n.periodStart);
        else n = numbers_.numberAt(id, n.periodStart, 1);
        decimals = n.decimals;
        uint256 len;
        while (len < 20 && ticker[len] != 0) len++;
        bytes memory t = new bytes(len);
        for (uint256 i; i < len; i++) t[i] = ticker[i];
        description = string.concat("Tickerz $", string(t));
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        (TickerzNumbers.Number memory n, uint256 count) = numbers.newest(id, recountedOnly);
        if (recountedOnly && n.recountedAt == 0) revert Corrected();
        return _round(n, count);
    }

    function getRoundData(uint80 roundId) external view returns (uint80, int256, uint256, uint256, uint80) {
        uint256 place = roundId & 0xffff;
        if (roundId >> 56 != 0) revert NoRound();
        try numbers.numberAt(id, uint40(roundId >> 16), place) returns (TickerzNumbers.Number memory n) {
            if (recountedOnly && n.recountedAt == 0) revert NoRound();
            return _round(n, place);
        } catch {
            revert NoRound();
        }
    }

    function _round(TickerzNumbers.Number memory n, uint256 place) private view returns (uint80 roundId, int256, uint256, uint256, uint80) {
        if (n.decimals != decimals) revert OtherDecimals();
        roundId = (uint80(n.periodStart) << 16) | uint80(place);
        return (roundId, n.value, n.periodStart, n.publishedAt, roundId);
    }
}
