// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20, IMessageTransmitterV2, ITokenMessengerV2} from "./interfaces.sol";

/// @title OrrerySpoke
/// @notice One pocket of an Orrery treasury on an EVM chain: a keyless,
///         immutable USDC holder that obeys a single controller, the Orrery hub
///         contract on Stellar (CCTP domain 27).
///
/// There is no owner, no upgrade path and no way to send USDC anywhere except
/// home to the hub. Everything the spoke does is one of three things:
///
/// - `completeInbound`: finish a CCTP burn addressed to this spoke (the hub's
///   pushes name the spoke as destination caller, so only the spoke can
///   complete them) and count it.
/// - `handleReceiveFinalizedMessage`: obey a hub command that arrived through
///   Circle's MessageTransmitter. RECALL burns USDC home: the mint recipient
///   and the destination caller are the hub, so only the hub can complete it,
///   and the hub's ledger sees every dollar. REPORT sends a receipt.
/// - `report`: anyone can make the spoke tell the hub its balance (rate limited).
///
/// Money may also come in from outside: `pay` takes a customer's payment with
/// a reference (an invoice number, say) and logs both; a plain USDC transfer
/// or a CCTP burn to the spoke works too. The hub counts it at the next receipt.
///
/// Every receipt is one snapshot, read in one transaction: sequence number,
/// the flight id it answers, the balance, and two cumulative counters. The
/// hub keeps the snapshot with the highest sequence number and derives money
/// in flight from the counters, so receipts may arrive in any order.
contract OrrerySpoke {
    uint32 public constant HUB_DOMAIN = 27;
    uint32 public constant FINALIZED = 2000;
    uint8 public constant VERSION = 1;
    uint8 public constant KIND_RECALL = 1;
    uint8 public constant KIND_REPORT = 2;
    uint8 public constant KIND_RECEIPT = 3;
    uint256 public constant COMMAND_LEN = 74;

    // CCTP V2 message layout: 148-byte header, then the burn message body.
    uint256 private constant SOURCE_DOMAIN_AT = 4;
    uint256 private constant RECIPIENT_AT = 76;
    uint256 private constant DESTINATION_CALLER_AT = 108;
    uint256 private constant MINT_RECIPIENT_AT = 148 + 36;
    uint256 private constant AMOUNT_AT = 148 + 68;
    uint256 private constant MESSAGE_SENDER_AT = 148 + 100;
    uint256 private constant MAX_FEE_AT = 148 + 132;
    uint256 private constant FEE_EXECUTED_AT = 148 + 164;
    uint256 private constant HOOK_AT = 148 + 228;

    IMessageTransmitterV2 public immutable transmitter;
    ITokenMessengerV2 public immutable messenger;
    IERC20 public immutable usdc;
    /// The hub's Soroban contract id, as a CCTP bytes32 address.
    bytes32 public immutable hub;
    /// Minimum seconds between two `report()` calls.
    uint256 public immutable reportInterval;

    /// Receipts sent so far.
    uint64 public seq;
    /// Sum of (amount - maxFee) of every completed burn the hub sent here.
    uint256 public inMinTotal;
    /// Sum of every amount burned home.
    uint256 public outTotal;
    uint256 public lastReport;

    event Inbound(uint64 indexed id, bool fromHub, uint256 amount, uint256 maxFee, uint256 feeExecuted);
    event Recalled(uint64 indexed id, uint256 amount, uint256 maxFee);
    event Receipt(uint64 indexed seq, uint64 indexed id, uint256 balance, uint256 inMinTotal, uint256 outTotal);
    /// A payment into the treasury, such as a customer settling an invoice.
    event Payment(address indexed payer, bytes32 indexed ref, uint256 amount);

    error NotTransmitter();
    error NotHub();
    error NotFinalized();
    error BadCommand();
    error NotForThisSpoke();
    error TooSoon();
    error ApproveFailed();
    error ReceiveFailed();
    error NothingToPay();
    error PayFailed();

    constructor(
        IMessageTransmitterV2 transmitter_,
        ITokenMessengerV2 messenger_,
        IERC20 usdc_,
        bytes32 hub_,
        uint256 reportInterval_
    ) {
        transmitter = transmitter_;
        messenger = messenger_;
        usdc = usdc_;
        hub = hub_;
        reportInterval = reportInterval_;
    }

    /// Finish a CCTP burn whose destination caller is this spoke, and send a
    /// receipt. Anyone may call it with Circle's attestation. Only burns the
    /// hub sent count toward `inMinTotal`; any other burn here is a deposit.
    function completeInbound(bytes calldata message, bytes calldata attestation) external {
        bytes32 self = bytes32(uint256(uint160(address(this))));
        // Anyone may send any message through CCTP, and Circle signs it. Only one
        // addressed to Circle's TokenMessenger is a burn, and mints what it says.
        if (bytes32(message[RECIPIENT_AT:RECIPIENT_AT + 32]) != bytes32(uint256(uint160(address(messenger))))) {
            revert NotForThisSpoke();
        }
        if (bytes32(message[DESTINATION_CALLER_AT:DESTINATION_CALLER_AT + 32]) != self) revert NotForThisSpoke();
        if (bytes32(message[MINT_RECIPIENT_AT:MINT_RECIPIENT_AT + 32]) != self) revert NotForThisSpoke();

        uint256 amount = uint256(bytes32(message[AMOUNT_AT:AMOUNT_AT + 32]));
        uint256 maxFee = uint256(bytes32(message[MAX_FEE_AT:MAX_FEE_AT + 32]));
        uint256 feeExecuted = uint256(bytes32(message[FEE_EXECUTED_AT:FEE_EXECUTED_AT + 32]));
        bool fromHub = uint32(bytes4(message[SOURCE_DOMAIN_AT:SOURCE_DOMAIN_AT + 4])) == HUB_DOMAIN
            && bytes32(message[MESSAGE_SENDER_AT:MESSAGE_SENDER_AT + 32]) == hub;
        uint64 id = message.length >= HOOK_AT + 8 ? uint64(bytes8(message[HOOK_AT:HOOK_AT + 8])) : 0;
        // Counted the way the hub values money in flight: amount - maxFee.
        if (fromHub) {
            inMinTotal += amount - maxFee;
        }
        emit Inbound(id, fromHub, amount, maxFee, feeExecuted);
        // Circle verifies the attestation and mints amount - feeExecuted here.
        if (!transmitter.receiveMessage(message, attestation)) revert ReceiveFailed();
        _receipt(fromHub ? id : 0);
    }

    /// A hub command, delivered by Circle's MessageTransmitter.
    /// Body: version (1) | kind (1) | id (8) | amount (32) | maxFee (32), amounts in USDC's 6 decimals.
    function handleReceiveFinalizedMessage(
        uint32 sourceDomain,
        bytes32 sender,
        uint32, /* finalityThresholdExecuted */
        bytes calldata body
    ) external returns (bool) {
        if (msg.sender != address(transmitter)) revert NotTransmitter();
        if (sourceDomain != HUB_DOMAIN || sender != hub) revert NotHub();
        if (body.length != COMMAND_LEN || uint8(body[0]) != VERSION) revert BadCommand();
        uint8 kind = uint8(body[1]);
        uint64 id = uint64(bytes8(body[2:10]));
        if (kind == KIND_RECALL) {
            uint256 amount = uint256(bytes32(body[10:42]));
            uint256 maxFee = uint256(bytes32(body[42:74]));
            if (amount == 0 || maxFee >= amount) revert BadCommand();
            outTotal += amount;
            emit Recalled(id, amount, maxFee);
            if (!usdc.approve(address(messenger), amount)) revert ApproveFailed();
            // Home is the only destination: the hub mints, and only the hub may complete it.
            messenger.depositForBurnWithHook(
                amount, HUB_DOMAIN, hub, address(usdc), hub, maxFee, FINALIZED, abi.encodePacked(id, VERSION)
            );
        } else if (kind == KIND_REPORT) {
            _receipt(0);
        } else {
            revert BadCommand();
        }
        return true;
    }

    /// Commands must be final on Stellar (a few seconds anyway).
    function handleReceiveUnfinalizedMessage(uint32, bytes32, uint32, bytes calldata) external pure returns (bool) {
        revert NotFinalized();
    }

    /// Anyone may ask the spoke to report its balance to the hub, at most once
    /// per `reportInterval`.
    function report() external {
        // A validator can shift block.timestamp by seconds; that only moves a rate limit.
        // forge-lint: disable-next-line(block-timestamp)
        if (lastReport != 0 && block.timestamp < lastReport + reportInterval) revert TooSoon();
        lastReport = block.timestamp;
        _receipt(0);
    }

    /// Pay the treasury: `amount` USDC moves from the caller (who approved it)
    /// to the spoke, and `ref` stays in the log so the payee can match the
    /// payment to its invoice. The hub counts the money at the spoke's next
    /// receipt; this payment sends one unless a report went out less than
    /// `reportInterval` ago.
    function pay(uint256 amount, bytes32 ref) external {
        if (amount == 0) revert NothingToPay();
        // forge-lint: disable-next-line(block-timestamp)
        bool tell = lastReport == 0 || block.timestamp >= lastReport + reportInterval;
        if (tell) lastReport = block.timestamp;
        emit Payment(msg.sender, ref, amount);
        if (!usdc.transferFrom(msg.sender, address(this), amount)) revert PayFailed();
        // USDC is Circle's token, fixed at deployment: the call above cannot reenter.
        if (tell) _receipt(0);
    }

    /// Receipt body (114 bytes): version | kind | seq (8) | id (8) | balance (32) | inMinTotal (32) | outTotal (32).
    function _receipt(uint64 id) private {
        seq += 1;
        uint256 balance = usdc.balanceOf(address(this));
        bytes memory body = abi.encodePacked(VERSION, KIND_RECEIPT, seq, id, balance, inMinTotal, outTotal);
        // The only call before this event is a view call to USDC (a STATICCALL cannot reenter with effects).
        // forge-lint: disable-next-line(reentrancy-events)
        emit Receipt(seq, id, balance, inMinTotal, outTotal);
        transmitter.sendMessage(HUB_DOMAIN, hub, bytes32(0), FINALIZED, body);
    }
}
