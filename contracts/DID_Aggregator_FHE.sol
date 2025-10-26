pragma solidity ^0.8.24;

import { FHE, euint32, ebool } from "@fhevm/solidity/lib/FHE.sol";
import { SepoliaConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

contract DIDAggregatorFHE is SepoliaConfig {
    using FHE for euint32;
    using FHE for ebool;

    address public owner;
    mapping(address => bool) public providers;
    bool public paused;
    uint256 public cooldownSeconds;
    mapping(address => uint256) public lastSubmissionTime;
    mapping(address => uint256) public lastDecryptionRequestTime;

    uint256 public currentBatchId;
    mapping(uint256 => bool) public batchClosed;
    mapping(uint256 => mapping(address => euint32)) public encryptedDIDCounts;
    mapping(uint256 => mapping(address => euint32)) public encryptedVCCounts;

    struct DecryptionContext {
        uint256 batchId;
        bytes32 stateHash;
        bool processed;
    }
    mapping(uint256 => DecryptionContext) public decryptionContexts;

    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event ProviderAdded(address indexed provider);
    event ProviderRemoved(address indexed provider);
    event ContractPaused(address indexed account);
    event ContractUnpaused(address indexed account);
    event CooldownSecondsChanged(uint256 oldCooldownSeconds, uint256 newCooldownSeconds);
    event BatchOpened(uint256 indexed batchId);
    event BatchClosed(uint256 indexed batchId);
    event DIDSubmitted(address indexed provider, uint256 indexed batchId, address indexed user);
    event VCSubmitted(address indexed provider, uint256 indexed batchId, address indexed user);
    event DecryptionRequested(uint256 indexed requestId, uint256 indexed batchId, address indexed user);
    event DecryptionCompleted(uint256 indexed requestId, uint256 indexed batchId, address indexed user, uint256 didCount, uint256 vcCount);

    error NotOwner();
    error NotProvider();
    error Paused();
    error CooldownActive();
    error BatchClosedOrInvalid();
    error ReplayGuard();
    error StateMismatch();
    error InvalidBatchId();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyProvider() {
        if (!providers[msg.sender]) revert NotProvider();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert Paused();
        _;
    }

    modifier checkSubmissionCooldown() {
        if (block.timestamp < lastSubmissionTime[msg.sender] + cooldownSeconds) {
            revert CooldownActive();
        }
        _;
    }

    modifier checkDecryptionCooldown() {
        if (block.timestamp < lastDecryptionRequestTime[msg.sender] + cooldownSeconds) {
            revert CooldownActive();
        }
        _;
    }

    constructor() {
        owner = msg.sender;
        emit OwnershipTransferred(address(0), msg.sender);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        address previousOwner = owner;
        owner = newOwner;
        emit OwnershipTransferred(previousOwner, newOwner);
    }

    function addProvider(address provider) external onlyOwner {
        providers[provider] = true;
        emit ProviderAdded(provider);
    }

    function removeProvider(address provider) external onlyOwner {
        providers[provider] = false;
        emit ProviderRemoved(provider);
    }

    function setPaused(bool _paused) external onlyOwner {
        paused = _paused;
        if (_paused) {
            emit ContractPaused(msg.sender);
        } else {
            emit ContractUnpaused(msg.sender);
        }
    }

    function setCooldownSeconds(uint256 newCooldownSeconds) external onlyOwner {
        uint256 oldCooldownSeconds = cooldownSeconds;
        cooldownSeconds = newCooldownSeconds;
        emit CooldownSecondsChanged(oldCooldownSeconds, newCooldownSeconds);
    }

    function openBatch() external onlyOwner whenNotPaused {
        currentBatchId++;
        batchClosed[currentBatchId] = false;
        emit BatchOpened(currentBatchId);
    }

    function closeBatch(uint256 batchId) external onlyOwner whenNotPaused {
        if (batchId == 0 || batchId > currentBatchId || batchClosed[batchId]) revert InvalidBatchId();
        batchClosed[batchId] = true;
        emit BatchClosed(batchId);
    }

    function submitDID(uint256 batchId, address user, euint32 encryptedDID) external onlyProvider whenNotPaused checkSubmissionCooldown {
        if (batchId == 0 || batchId > currentBatchId || batchClosed[batchId]) revert BatchClosedOrInvalid();
        encryptedDIDCounts[batchId][user] = encryptedDID;
        lastSubmissionTime[msg.sender] = block.timestamp;
        emit DIDSubmitted(msg.sender, batchId, user);
    }

    function submitVC(uint256 batchId, address user, euint32 encryptedVC) external onlyProvider whenNotPaused checkSubmissionCooldown {
        if (batchId == 0 || batchId > currentBatchId || batchClosed[batchId]) revert BatchClosedOrInvalid();
        encryptedVCCounts[batchId][user] = encryptedVC;
        lastSubmissionTime[msg.sender] = block.timestamp;
        emit VCSubmitted(msg.sender, batchId, user);
    }

    function requestAggregatedIdentityProof(uint256 batchId, address user) external whenNotPaused checkDecryptionCooldown {
        if (batchId == 0 || batchId > currentBatchId || !batchClosed[batchId]) revert BatchClosedOrInvalid();

        euint32 memory encryptedDIDCount = encryptedDIDCounts[batchId][user];
        euint32 memory encryptedVCCount = encryptedVCCounts[batchId][user];

        bytes32[] memory cts = new bytes32[](2);
        cts[0] = encryptedDIDCount.toBytes32();
        cts[1] = encryptedVCCount.toBytes32();

        bytes32 stateHash = keccak256(abi.encode(cts, address(this)));
        uint256 requestId = FHE.requestDecryption(cts, this.myCallback.selector);
        decryptionContexts[requestId] = DecryptionContext(batchId, stateHash, false);

        lastDecryptionRequestTime[msg.sender] = block.timestamp;
        emit DecryptionRequested(requestId, batchId, user);
    }

    function myCallback(uint256 requestId, bytes memory cleartexts, bytes memory proof) public {
        if (decryptionContexts[requestId].processed) revert ReplayGuard();
        if (decryptionContexts[requestId].batchId == 0) revert InvalidBatchId();

        uint256 batchId = decryptionContexts[requestId].batchId;
        euint32 memory currentEncDIDCount = encryptedDIDCounts[batchId][msg.sender];
        euint32 memory currentEncVCCount = encryptedVCCounts[batchId][msg.sender];

        bytes32[] memory currentCts = new bytes32[](2);
        currentCts[0] = currentEncDIDCount.toBytes32();
        currentCts[1] = currentEncVCCount.toBytes32();

        bytes32 currentStateHash = keccak256(abi.encode(currentCts, address(this)));
        if (currentStateHash != decryptionContexts[requestId].stateHash) revert StateMismatch();

        FHE.checkSignatures(requestId, cleartexts, proof);

        uint256 didCount = abi.decode(cleartexts, (uint256));
        uint256 vcCount = abi.decode(cleartexts, (uint256)); // Decodes second value from the same bytes

        decryptionContexts[requestId].processed = true;
        emit DecryptionCompleted(requestId, batchId, msg.sender, didCount, vcCount);
    }

    function _hashCiphertexts(bytes32[] memory cts) internal pure returns (bytes32) {
        return keccak256(abi.encode(cts, address(this)));
    }

    function _initIfNeeded(euint32 storage e) internal {
        if (!e.isInitialized()) {
            e = FHE.asEuint32(0);
        }
    }

    function _requireInitialized(euint32 storage e) internal view {
        if (!e.isInitialized()) {
            revert("Ciphertext not initialized");
        }
    }
}