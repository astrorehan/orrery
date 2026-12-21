// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// USDC with 6 decimals, mintable by anyone (test only).
contract MockUSDC {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function decimals() external pure returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        require(allowance[from][msg.sender] >= amount, "allowance");
        require(balanceOf[from] >= amount, "balance");
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function burnFrom(address from, uint256 amount) external {
        require(allowance[from][msg.sender] >= amount, "allowance");
        require(balanceOf[from] >= amount, "balance");
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
    }
}

/// Stand-in for TokenMessengerV2: pulls and burns the USDC, records the burn.
contract MockMessenger {
    struct Burn {
        address sender;
        uint256 amount;
        uint32 destinationDomain;
        bytes32 mintRecipient;
        address burnToken;
        bytes32 destinationCaller;
        uint256 maxFee;
        uint32 minFinalityThreshold;
        bytes hookData;
    }

    Burn[] private burns;

    function depositForBurnWithHook(
        uint256 amount,
        uint32 destinationDomain,
        bytes32 mintRecipient,
        address burnToken,
        bytes32 destinationCaller,
        uint256 maxFee,
        uint32 minFinalityThreshold,
        bytes calldata hookData
    ) external {
        require(maxFee < amount, "max fee must be less than amount");
        MockUSDC(burnToken).burnFrom(msg.sender, amount);
        burns.push(
            Burn(msg.sender, amount, destinationDomain, mintRecipient, burnToken, destinationCaller, maxFee, minFinalityThreshold, hookData)
        );
    }

    function count() external view returns (uint256) {
        return burns.length;
    }

    function get(uint256 i) external view returns (Burn memory) {
        return burns[i];
    }
}

/// Stand-in for MessageTransmitterV2, faithful where the spoke relies on it:
/// the V2 header layout, attestations, single-use nonces, destination callers,
/// minting for burns and handler calls for generic messages.
contract MockTransmitter {
    struct Sent {
        address sender;
        uint32 destinationDomain;
        bytes32 recipient;
        bytes32 destinationCaller;
        uint32 minFinalityThreshold;
        bytes body;
    }

    uint32 public constant LOCAL_DOMAIN = 26;
    /// TokenMessengerV2 on every other chain (sender of burn messages).
    bytes32 public constant REMOTE_MESSENGER = bytes32(uint256(0xeeee));

    MockUSDC public immutable usdc;
    Sent[] private sent;
    mapping(bytes32 => bool) public usedNonces;

    constructor(MockUSDC usdc_) {
        usdc = usdc_;
    }

    function sendMessage(
        uint32 destinationDomain,
        bytes32 recipient,
        bytes32 destinationCaller,
        uint32 minFinalityThreshold,
        bytes calldata messageBody
    ) external {
        sent.push(Sent(msg.sender, destinationDomain, recipient, destinationCaller, minFinalityThreshold, messageBody));
    }

    /// "Circle's signature" in tests: the hash of the message.
    function attest(bytes memory message) public pure returns (bytes memory) {
        return abi.encodePacked(keccak256(message));
    }

    function receiveMessage(bytes calldata message, bytes calldata attestation) external returns (bool) {
        require(keccak256(attestation) == keccak256(attest(message)), "invalid attestation");
        require(uint32(bytes4(message[8:12])) == LOCAL_DOMAIN, "wrong destination domain");
        bytes32 nonce = bytes32(message[12:44]);
        require(!usedNonces[nonce], "nonce already used");
        usedNonces[nonce] = true;
        bytes32 caller = bytes32(message[108:140]);
        require(caller == bytes32(0) || caller == bytes32(uint256(uint160(msg.sender))), "invalid caller");
        bytes32 sender = bytes32(message[44:76]);
        if (sender == REMOTE_MESSENGER) {
            address to = address(uint160(uint256(bytes32(message[184:216]))));
            uint256 amount = uint256(bytes32(message[216:248]));
            uint256 feeExecuted = uint256(bytes32(message[312:344]));
            usdc.mint(to, amount - feeExecuted);
        } else {
            address recipient = address(uint160(uint256(bytes32(message[76:108]))));
            uint32 source = uint32(bytes4(message[4:8]));
            uint32 finality = uint32(bytes4(message[144:148]));
            bytes calldata body = message[148:];
            bool done = finality >= 2000
                ? Handler(recipient).handleReceiveFinalizedMessage(source, sender, finality, body)
                : Handler(recipient).handleReceiveUnfinalizedMessage(source, sender, finality, body);
            require(done, "handler failed");
        }
        return true;
    }

    function count() external view returns (uint256) {
        return sent.length;
    }

    function get(uint256 i) external view returns (Sent memory) {
        return sent[i];
    }
}

interface Handler {
    function handleReceiveFinalizedMessage(uint32, bytes32, uint32, bytes calldata) external returns (bool);
    function handleReceiveUnfinalizedMessage(uint32, bytes32, uint32, bytes calldata) external returns (bool);
}
