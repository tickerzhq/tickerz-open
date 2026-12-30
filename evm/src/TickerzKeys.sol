// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {SCL_EIP6565} from "../vendor/scl/src/lib/libSCL_EIP6565.sol";
import {SCL_sha512} from "../vendor/scl/src/hash/SCL_sha512.sol";
import {p, d} from "../vendor/scl/src/fields/SCL_wei25519.sol";

/// Says whether Tickerz or its public recount signed a report hash (Ed25519, RFC 8032). It holds two public keys and
/// nothing else. It is a contract of its own because the curve code moves Solidity's memory pointer: whoever asks
/// keeps their own memory.
contract TickerzKeys {
    bytes32 public immutable publisherKey;
    bytes32 public immutable recountKey;
    uint256 private immutable publisherX;
    uint256 private immutable publisherY;
    uint256 private immutable recountX;
    uint256 private immutable recountY;

    /// R as the point of order 1. No honest signature has it. Some checkers refuse it and some do not, so it is refused here.
    bytes32 private constant NEUTRAL = bytes32(uint256(1) << 248);

    error NotAKey();

    /// @param publisher the 32 bytes of the publisher's key, and x its point's x on the Edwards curve
    /// x cannot be wrong: it must sit on the curve with the key's own y and sign, and only one x does.
    constructor(bytes32 publisher, uint256 publisherEdwardsX, bytes32 recount, uint256 recountEdwardsX) {
        publisherKey = publisher;
        recountKey = recount;
        (publisherX, publisherY) = _point(publisher, publisherEdwardsX);
        (recountX, recountY) = _point(recount, recountEdwardsX);
    }

    function _point(bytes32 key, uint256 x) private view returns (uint256, uint256) {
        uint256 k = SCL_sha512.Swap256(uint256(key));
        uint256 y = k & (type(uint256).max >> 1);
        // y = 1, y = 0 and y = p - 1 are the points of order 1, 4 and 2, which belong to no private key.
        if (x == 0 || x >= p || y >= p || y < 2 || y == p - 1 || (x & 1) != k >> 255) revert NotAKey();
        uint256 xx = mulmod(x, x, p);
        uint256 yy = mulmod(y, y, p);
        // -x^2 + y^2 = 1 + d x^2 y^2
        if (addmod(p - xx, yy, p) != addmod(1, mulmod(d, mulmod(xx, yy, p), p), p)) revert NotAKey();
        return SCL_EIP6565.Edwards2WeierStrass(x, y);
    }

    /// The publisher signed the report whose canonical JSON hashes to `reportHash`.
    function publisherSigned(bytes32 reportHash, bytes32 r, bytes32 s) external view returns (bool) {
        return r != NEUTRAL && SCL_EIP6565.Verify_LE(
            string(abi.encodePacked("tickerz-report-v1:", reportHash)), uint256(r), uint256(s), [publisherX, publisherY, 0, 0, uint256(publisherKey)]
        );
    }

    /// The public recount counted the same number as the report whose canonical JSON hashes to `reportHash`.
    function recountSigned(bytes32 reportHash, bytes32 r, bytes32 s) external view returns (bool) {
        return r != NEUTRAL && SCL_EIP6565.Verify_LE(
            string(abi.encodePacked("tickerz-cosign-v1:", reportHash)), uint256(r), uint256(s), [recountX, recountY, 0, 0, uint256(recountKey)]
        );
    }
}
