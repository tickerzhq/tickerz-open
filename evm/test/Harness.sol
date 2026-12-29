// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {SCL_EIP6565} from "../vendor/scl/src/lib/libSCL_EIP6565.sol";
import {SignedReport} from "../src/SignedReport.sol";

/// Test only: the vendored signature check with any key and message, and the report reader without a signature.
contract Harness {
    function verify(bytes calldata m, bytes32 r, bytes32 s, bytes32 key, uint256 x, uint256 y) external view returns (bool) {
        (uint256 wx, uint256 wy) = SCL_EIP6565.Edwards2WeierStrass(x, y);
        return SCL_EIP6565.Verify_LE(string(m), uint256(r), uint256(s), [wx, wy, 0, 0, uint256(key)]);
    }

    function read(bytes calldata report, uint256 tail) external pure returns (SignedReport.Fields memory) {
        return SignedReport.read(report, tail);
    }
}
