// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReceiverTemplate} from "./ReceiverTemplate.sol";

/// Yes or no markets on official numbers. A market is resolved once, from the number as first published, and a later
/// revision cannot change it. This example holds no money: add your own positions and payouts. Not audited.
contract OfficialNumberMarket is ReceiverTemplate {
    enum Outcome { Open, Yes, No }

    struct Market {
        string question;
        string ticker;
        string period;
        bytes32 ruleHash;
        int256 above;
        uint8 decimals;
        uint64 notBefore;
        Outcome outcome;
        int256 value;
        bytes32 reportHash;
        uint64 resolvedAt;
    }

    uint256 public nextMarketId;
    mapping(uint256 id => Market) private s_markets;

    event MarketCreated(uint256 indexed id, string question, string ticker, string period, bytes32 ruleHash, int256 above, uint8 decimals, uint64 notBefore);
    event MarketResolved(uint256 indexed id, Outcome outcome, int256 value, bytes32 reportHash);

    error NoSuchMarket(uint256 id);
    error AlreadyResolved(uint256 id);
    error TooEarly(uint256 id, uint64 notBefore);
    error OtherTerms(uint256 id, bytes32 received, bytes32 expected);
    error EmptyTerms();

    constructor(address forwarder) ReceiverTemplate(forwarder) {}

    /// `above` is scaled: 4.1 with one decimal is 41. Yes when the number is above it. Equal is no.
    /// The terms cannot be changed after this.
    function createMarket(
        string calldata question,
        string calldata ticker,
        string calldata period,
        bytes32 ruleHash,
        int256 above,
        uint8 decimals,
        uint64 notBefore
    ) external onlyOwner returns (uint256 id) {
        if (bytes(ticker).length == 0 || bytes(period).length == 0 || ruleHash == bytes32(0)) revert EmptyTerms();
        id = nextMarketId++;
        Market storage m = s_markets[id];
        m.question = question;
        m.ticker = ticker;
        m.period = period;
        m.ruleHash = ruleHash;
        m.above = above;
        m.decimals = decimals;
        m.notBefore = notBefore;
        emit MarketCreated(id, question, ticker, period, ruleHash, above, decimals, notBefore);
    }

    /// Names one market's terms on this contract and this chain, so a report made for another market says nothing here.
    function termsHash(uint256 id) public view returns (bytes32) {
        Market storage m = s_markets[id];
        if (m.ruleHash == bytes32(0)) revert NoSuchMarket(id);
        return keccak256(abi.encode(block.chainid, address(this), id, m.ticker, m.period, m.ruleHash, m.above, m.decimals));
    }

    /// The workflow asks this first, so it does no work for a market that is resolved, too early or set up differently.
    function canResolve(uint256 id, bytes32 terms) external view returns (bool) {
        Market storage m = s_markets[id];
        return m.ruleHash != bytes32(0) && m.outcome == Outcome.Open && block.timestamp >= m.notBefore && terms == termsHash(id);
    }

    function getMarket(uint256 id) external view returns (Market memory) {
        if (s_markets[id].ruleHash == bytes32(0)) revert NoSuchMarket(id);
        return s_markets[id];
    }

    function _processReport(bytes calldata report) internal override {
        (uint256 id, bytes32 terms, int256 value, bytes32 reportHash) = abi.decode(report, (uint256, bytes32, int256, bytes32));
        bytes32 expected = termsHash(id);
        Market storage m = s_markets[id];
        if (terms != expected) revert OtherTerms(id, terms, expected);
        if (m.outcome != Outcome.Open) revert AlreadyResolved(id);
        if (block.timestamp < m.notBefore) revert TooEarly(id, m.notBefore);

        m.outcome = value > m.above ? Outcome.Yes : Outcome.No;
        m.value = value;
        m.reportHash = reportHash;
        m.resolvedAt = uint64(block.timestamp);
        emit MarketResolved(id, m.outcome, value, reportHash);
    }
}
