// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

interface IERC165 {
    function supportsInterface(bytes4 interfaceId) external view returns (bool);
}

/// The interface Chainlink's forwarder calls (docs.chain.link/cre/guides/workflow/using-evm-client/onchain-write/building-consumer-contracts).
interface IReceiver is IERC165 {
    function onReport(bytes calldata metadata, bytes calldata report) external;
}

/// Holds what one recount workflow found about a number: the value when every check passed, or the named refusal.
/// Not audited, never deployed. It holds no money and has no owner after the workflow id is set.
///
/// It takes a report only from one forwarder, one workflow owner and one workflow id. A settled value is never
/// written over. A refusal never touches a settled value, and is kept beside it so a reader sees both.
contract RecountConsumer is IReceiver {
    struct Report {
        uint64 chainSelector;
        address consumer;
        uint64 asOf;
        string ticker;
        string period;
        bytes32 ruleHash;
        bytes32 reportHash;
        bool safe;
        bool hasReported;
        int256 reported;
        bool hasRecount;
        int256 recount;
        uint8 decimals;
        string reason;
    }

    struct Settled {
        int256 value;
        int256 recount;
        bytes32 ruleHash;
        bytes32 reportHash;
        uint64 asOf;
        uint8 decimals;
        bool exists;
    }

    struct Refused {
        string reason;
        bool hasReported;
        int256 reported;
        bool hasRecount;
        int256 recount;
        bytes32 reportHash;
        uint64 asOf;
        uint32 times;
    }

    /// A report older than this is refused. A forwarder lets anyone deliver a signed report late or retry a failed one,
    /// and by then the publisher may have revised the number the nodes counted.
    uint64 public constant MAX_AGE = 1 hours;

    address public immutable forwarder;
    address public immutable workflowOwner;
    uint64 public immutable chainSelector;
    address private immutable deployer;
    bytes32 public workflowId;

    mapping(bytes32 key => Settled) private settled;
    mapping(bytes32 key => Refused) private refused;
    mapping(bytes32 key => uint64) public lastAsOf;

    event WorkflowPinned(bytes32 workflowId);
    event ValueSettled(bytes32 indexed key, string ticker, string period, int256 value, bytes32 ruleHash, bytes32 reportHash);
    event SettlementRefused(bytes32 indexed key, string ticker, string period, string reason, bool hasReported, int256 reported, bool hasRecount, int256 recount);

    error ZeroAddress();
    error OnlyDeployerOnce();
    error NotForwarder(address caller);
    error BadMetadata();
    error NotPinnedWorkflow(bytes32 id, address owner);
    error WrongDestination(uint64 chainSelector, address consumer);
    error OldReport(uint64 asOf, uint64 last);
    error StaleReport(uint64 asOf, uint256 deliveredAt);
    error AlreadySettled(bytes32 key);
    error Contradiction();
    error NotSettled(string reason);

    constructor(address forwarder_, address workflowOwner_, uint64 chainSelector_) {
        if (forwarder_ == address(0) || workflowOwner_ == address(0)) revert ZeroAddress();
        forwarder = forwarder_;
        workflowOwner = workflowOwner_;
        chainSelector = chainSelector_;
        deployer = msg.sender;
    }

    /// The id is a hash that covers the workflow's config, and the config names this contract, so the id is only known
    /// after this contract exists. It can be set once and never changed: a new workflow needs a new contract.
    function pinWorkflow(bytes32 id) external {
        if (msg.sender != deployer || workflowId != bytes32(0) || id == bytes32(0)) revert OnlyDeployerOnce();
        workflowId = id;
        emit WorkflowPinned(id);
    }

    function onReport(bytes calldata metadata, bytes calldata report) external override {
        if (msg.sender != forwarder) revert NotForwarder(msg.sender);
        // Packed: bytes32 workflow id, bytes10 workflow name, address workflow owner. A forwarder may add bytes after.
        if (metadata.length < 62) revert BadMetadata();
        bytes32 id = bytes32(metadata[0:32]);
        address owner = address(bytes20(metadata[42:62]));
        if (workflowId == bytes32(0) || id != workflowId || owner != workflowOwner) revert NotPinnedWorkflow(id, owner);

        Report memory r = abi.decode(report, (Report));
        if (r.chainSelector != chainSelector || r.consumer != address(this)) revert WrongDestination(r.chainSelector, r.consumer);
        if (block.timestamp > uint256(r.asOf) + MAX_AGE) revert StaleReport(r.asOf, block.timestamp);
        bytes32 key = keyOf(r.ticker, r.period, r.ruleHash);
        if (r.asOf <= lastAsOf[key]) revert OldReport(r.asOf, lastAsOf[key]);
        lastAsOf[key] = r.asOf;

        if (r.safe) {
            if (settled[key].exists) revert AlreadySettled(key);
            // The workflow already checked this. A safe report whose two numbers differ is a bug, not a value.
            if (!r.hasReported || !r.hasRecount || r.reported != r.recount || bytes(r.reason).length != 0 || r.reportHash == bytes32(0)) revert Contradiction();
            settled[key] = Settled(r.reported, r.recount, r.ruleHash, r.reportHash, r.asOf, r.decimals, true);
            emit ValueSettled(key, r.ticker, r.period, r.reported, r.ruleHash, r.reportHash);
        } else {
            if (bytes(r.reason).length == 0) revert Contradiction();
            refused[key] = Refused(r.reason, r.hasReported, r.reported, r.hasRecount, r.recount, r.reportHash, r.asOf, refused[key].times + 1);
            emit SettlementRefused(key, r.ticker, r.period, r.reason, r.hasReported, r.reported, r.hasRecount, r.recount);
        }
    }

    function keyOf(string memory ticker, string memory period, bytes32 ruleHash) public pure returns (bytes32) {
        return keccak256(abi.encode(ticker, period, ruleHash));
    }

    /// The settled value. Reverts with the last refusal's name when there is none, so no caller can read a zero by mistake.
    function valueOf(string calldata ticker, string calldata period, bytes32 ruleHash) external view returns (Settled memory s) {
        bytes32 key = keyOf(ticker, period, ruleHash);
        s = settled[key];
        if (!s.exists) revert NotSettled(refused[key].reason);
    }

    /// The last refusal, with both numbers when there were two, and how many there have been. `times` is 0 when none.
    function refusalOf(string calldata ticker, string calldata period, bytes32 ruleHash) external view returns (Refused memory) {
        return refused[keyOf(ticker, period, ruleHash)];
    }

    function supportsInterface(bytes4 interfaceId) external pure override returns (bool) {
        return interfaceId == type(IReceiver).interfaceId || interfaceId == type(IERC165).interfaceId;
    }
}
