// SPDX-License-Identifier: LGPL-3.0-only
pragma solidity 0.8.30;

/// The part of Gnosis ConditionalTokens the resolver touches: the condition id holds the oracle's address, and
/// payouts are written once. Same checks and messages as gnosis/conditional-tokens-contracts, for the test only.
contract ConditionalTokens {
    mapping(bytes32 => uint256[]) public payoutNumerators;
    mapping(bytes32 => uint256) public payoutDenominator;

    function prepareCondition(address oracle, bytes32 questionId, uint256 outcomeSlotCount) external {
        require(outcomeSlotCount <= 256, "too many outcome slots");
        require(outcomeSlotCount > 1, "there should be more than one outcome slot");
        bytes32 conditionId = keccak256(abi.encodePacked(oracle, questionId, outcomeSlotCount));
        require(payoutNumerators[conditionId].length == 0, "condition already prepared");
        payoutNumerators[conditionId] = new uint256[](outcomeSlotCount);
    }

    function reportPayouts(bytes32 questionId, uint256[] calldata payouts) external {
        uint256 outcomeSlotCount = payouts.length;
        require(outcomeSlotCount > 1, "there should be more than one outcome slot");
        bytes32 conditionId = keccak256(abi.encodePacked(msg.sender, questionId, outcomeSlotCount));
        require(payoutNumerators[conditionId].length == outcomeSlotCount, "condition not prepared or found");
        require(payoutDenominator[conditionId] == 0, "payout denominator already set");
        uint256 den = 0;
        for (uint256 i = 0; i < outcomeSlotCount; i++) {
            den += payouts[i];
            payoutNumerators[conditionId][i] = payouts[i];
        }
        require(den > 0, "payout is all zeroes");
        payoutDenominator[conditionId] = den;
    }

    function paid(address oracle, bytes32 questionId) external view returns (uint256, uint256, uint256) {
        bytes32 c = keccak256(abi.encodePacked(oracle, questionId, uint256(2)));
        return (payoutNumerators[c][0], payoutNumerators[c][1], payoutDenominator[c]);
    }
}
