// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

interface IReporterModule {
    function initializeReporterModule(bytes29 eventId, bytes calldata data) external;
    function updateRules(bytes32 requestId, bytes calldata updatedRules) external;
}

/// A stand-in for the part of Polymarket's OracleAggregator a reporter touches, for the tests only: it opens a market
/// with one reporter and keeps what that reporter says, once. `polymarket.ts` runs against the real one.
contract OracleAggregator {
    mapping(bytes29 => address) public reporter;
    mapping(bytes29 => uint8) public kind;
    mapping(bytes32 => bool) public told;
    mapping(bytes32 => uint256) public result;

    error AlreadyVoted();

    function open(bytes29 eventId, uint8 kind_, address reporter_, bytes calldata data) external {
        reporter[eventId] = reporter_;
        kind[eventId] = kind_;
        IReporterModule(reporter_).initializeReporterModule(eventId, data);
    }

    function edit(address reporter_) external {
        IReporterModule(reporter_).updateRules(0, "new text");
    }

    function getRequestShape(bytes32 requestId) external view returns (uint8, uint16) {
        return (kind[bytes29(requestId)], atOnce(requestId) ? slots(requestId) : 1);
    }

    function atOnce(bytes32 requestId) private view returns (bool) {
        return kind[bytes29(requestId)] == 2 || kind[bytes29(requestId)] == 3;
    }

    function slots(bytes32 requestId) private pure returns (uint16) {
        return uint16(uint256(requestId) >> 104);
    }

    function reportResult(bytes32 requestId, uint256[] calldata out) external {
        require(msg.sender == reporter[bytes29(requestId)] && out.length == 1);
        // As in theirs: a market that resolves at once takes the number of the range, and any other takes a payout.
        require(atOnce(requestId) ? out[0] < slots(requestId) && bytes3(requestId << 232) == 0 : out[0] <= 1_000_000);
        if (told[requestId]) revert AlreadyVoted();
        told[requestId] = true;
        result[requestId] = out[0];
    }
}
