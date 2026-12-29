// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {TickerzNumbers} from "./TickerzNumbers.sol";

/// The function an oracle calls on Gnosis Conditional Tokens. The caller is the oracle: it is hashed into the condition.
interface IConditionalTokens {
    function reportPayouts(bytes32 questionId, uint256[] calldata payouts) external;
}

/// Resolves a yes or no market on a signed Tickerz number, with nobody in between. A market made with Gnosis
/// Conditional Tokens names this contract as its oracle and `questionId(q)` as its question, with two outcomes: yes,
/// then no. When the number is final, anyone can call `resolve`.
///
/// It resolves only on a number that is final, marked settleable by its rule and signed by the public recount, that
/// reached this chain with the recount's signature before the deadline, and only a day after it did. The day is there so
/// that anyone can carry a correction. When it is over the answer is fixed: a correction carried later changes nothing,
/// so nobody gains by sending one just ahead of `resolve`. This contract knows only what has been carried: a correction nobody brings within the day is not seen, and neither is a
/// doubt Tickerz has raised about a number without signing a correction.
///
/// `market` is the Conditional Tokens contract that holds the money. It is not part of the question, so a condition
/// can always be resolved where it was prepared.
///
/// A number that never comes, is not carried with its recount before the deadline, or whose correction was carried in time, does not resolve to no: after the deadline the
/// market is void and pays both sides half.
///
/// Tickerz publishes the number and never runs a market. It holds no funds here and has no say in who uses this.
contract TickerzResolver {
    struct Question {
        bytes32 id; // TickerzNumbers.idOf(ticker, ruleHash)
        uint40 periodStart; // the period the question is about
        uint40 periodEnd; // a number signed before this moment is not used
        int64 above; // yes when the number is above this, no when equal or below
        uint8 decimals; // of `above`
        uint40 deadline; // the number and its recount must be here before this moment, or the question is void
    }

    TickerzNumbers public immutable numbers;
    /// How long a number has been here with its recount before a market can resolve on it.
    uint256 public constant WAIT = 1 days;

    event Resolved(bytes32 indexed questionId, address indexed market, uint256 yes, uint256 no, bytes32 reportHash);

    error NotReady();

    constructor(TickerzNumbers numbers_) {
        numbers = numbers_;
    }

    function questionId(Question calldata q) public pure returns (bytes32) {
        return keccak256(abi.encode(q));
    }

    function resolve(address market, Question calldata q) external {
        (uint256 yes, uint256 no, bytes32 reportHash) = answer(q);
        bytes32 qid = questionId(q);
        uint256[] memory payouts = new uint256[](2);
        payouts[0] = yes;
        payouts[1] = no;
        emit Resolved(qid, market, yes, no, reportHash);
        IConditionalTokens(market).reportPayouts(qid, payouts);
    }

    /// What the question pays now: (1, 0) yes, (0, 1) no, (1, 1) void. Reverts while it is still open.
    function answer(Question calldata q) public view returns (uint256 yes, uint256 no, bytes32 reportHash) {
        TickerzNumbers.Number[] memory all = numbers.history(q.id, q.periodStart);
        uint256 i;
        while (i < all.length && all[i].recountedAt == 0) i++;
        if (i < all.length) {
            TickerzNumbers.Number memory n = all[i];
            uint256 fixedAt = uint256(n.recountedAt) + WAIT;
            // Only corrections come after a final number. One that came once the day was over changes nothing.
            bool stands = n.recountedAt < q.deadline && (i + 1 == all.length || all[i + 1].carriedAt >= fixedAt);
            if (stands && n.settleable && n.decimals == q.decimals && n.publishedAt >= q.periodEnd) {
                // A number that came in time is waited for, even past the deadline.
                if (block.timestamp < fixedAt) revert NotReady();
                return n.value > q.above ? (1, 0, n.reportHash) : (0, 1, n.reportHash);
            }
        }
        if (block.timestamp < q.deadline) revert NotReady();
        return (1, 1, bytes32(0));
    }
}
