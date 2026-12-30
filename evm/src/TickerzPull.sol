// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IPyth} from "@pythnetwork/pyth-sdk-solidity/IPyth.sol";
import {PythStructs} from "@pythnetwork/pyth-sdk-solidity/PythStructs.sol";
import {PythErrors} from "@pythnetwork/pyth-sdk-solidity/PythErrors.sol";
import {TickerzNumbers} from "./TickerzNumbers.sol";

/// Tickerz numbers behind the IPyth interface: a contract written for Pyth's pull model points here instead, sends
/// signed Tickerz reports as its update data and reads the number in the same call. The update is free.
/// Not a Pyth contract, and not affiliated with Pyth.
///
/// A feed id is TickerzNumbers.idOf(ticker, ruleHash). `price` x 10^`expo` is the number and `publishTime` is when
/// Tickerz signed it. `conf` is 0: a count has no trading spread, so 0 says nothing about its error. There is no
/// moving average, so those reads revert instead of returning one. The parse calls revert too: they answer by publish
/// time, and two periods of one number can be signed in the same second, so the caller could choose between them.
contract TickerzPull is IPyth {
    TickerzNumbers public immutable numbers;
    /// Only numbers the public recount signed as well.
    bool public immutable recountedOnly;

    error NotOffered();
    /// The newest recounted number was corrected, and no recount stands behind the correction.
    error Corrected();

    constructor(TickerzNumbers numbers_, bool recountedOnly_) {
        numbers = numbers_;
        recountedOnly = recountedOnly_;
    }

    function getPriceUnsafe(bytes32 id) public view returns (PythStructs.Price memory) {
        try numbers.newest(id, recountedOnly) returns (TickerzNumbers.Number memory n, uint256) {
            if (recountedOnly && n.recountedAt == 0) revert Corrected();
            return _price(n.value, n.decimals, n.publishedAt);
        } catch {
            revert PythErrors.PriceFeedNotFound();
        }
    }

    function getPriceNoOlderThan(bytes32 id, uint256 age) public view returns (PythStructs.Price memory price) {
        price = getPriceUnsafe(id);
        uint256 t = price.publishTime;
        if ((block.timestamp > t ? block.timestamp - t : t - block.timestamp) > age) revert PythErrors.StalePrice();
    }

    /// Each entry is abi.encode(TickerzNumbers.Signed). One that is already here, or older than what is here, is
    /// passed over, as Pyth does. Any other failure reverts them all, a correction whose earlier report is not here
    /// among them: carry that one first.
    function updatePriceFeeds(bytes[] calldata updateData) public payable {
        if (msg.value != 0) revert PythErrors.InvalidArgument();
        for (uint256 i; i < updateData.length; i++) {
            try numbers.carry(abi.decode(updateData[i], (TickerzNumbers.Signed))) {}
            catch (bytes memory why) {
                bytes4 e = bytes4(why);
                if (e != TickerzNumbers.AlreadyCarried.selector && e != TickerzNumbers.NotNewer.selector) {
                    assembly ("memory-safe") {
                        revert(add(why, 32), mload(why))
                    }
                }
            }
        }
    }

    function updatePriceFeedsIfNecessary(bytes[] calldata updateData, bytes32[] calldata priceIds, uint64[] calldata publishTimes) external payable {
        if (priceIds.length != publishTimes.length) revert PythErrors.InvalidArgument();
        for (uint256 i; i < priceIds.length; i++) {
            bool behind = true;
            try numbers.newest(priceIds[i], recountedOnly) returns (TickerzNumbers.Number memory n, uint256) {
                // A number this reader does not serve is not fresh, whatever time it says.
                behind = (recountedOnly && n.recountedAt == 0) || n.publishedAt < publishTimes[i];
            } catch {}
            if (behind) return updatePriceFeeds(updateData);
        }
        revert PythErrors.NoFreshUpdate();
    }

    function getUpdateFee(bytes[] calldata) external pure returns (uint256) {
        return 0;
    }

    function _price(int64 value, uint8 decimals, uint40 publishedAt) private pure returns (PythStructs.Price memory) {
        return PythStructs.Price(value, 0, -int32(uint32(decimals)), publishedAt);
    }

    function getEmaPriceUnsafe(bytes32) external pure returns (PythStructs.Price memory) {
        revert NotOffered();
    }

    function getEmaPriceNoOlderThan(bytes32, uint256) external pure returns (PythStructs.Price memory) {
        revert NotOffered();
    }

    function getTwapUpdateFee(bytes[] calldata) external pure returns (uint256) {
        revert NotOffered();
    }

    function parseTwapPriceFeedUpdates(bytes[] calldata, bytes32[] calldata) external payable returns (PythStructs.TwapPriceFeed[] memory) {
        revert NotOffered();
    }

    function parsePriceFeedUpdates(bytes[] calldata, bytes32[] calldata, uint64, uint64) external payable returns (PythStructs.PriceFeed[] memory) {
        revert NotOffered();
    }

    function parsePriceFeedUpdatesUnique(bytes[] calldata, bytes32[] calldata, uint64, uint64) external payable returns (PythStructs.PriceFeed[] memory) {
        revert NotOffered();
    }

    function parsePriceFeedUpdatesWithConfig(bytes[] calldata, bytes32[] calldata, uint64, uint64, bool, bool, bool)
        external
        payable
        returns (PythStructs.PriceFeed[] memory, uint64[] memory)
    {
        revert NotOffered();
    }
}
