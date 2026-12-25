// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, Vm} from "./utils/Test.sol";
import {OrrerySpoke} from "../src/OrrerySpoke.sol";

/// The parts of Circle's CCTP V2 MessageTransmitterV2 these tests read or administer.
interface ITransmitter {
    function attesterManager() external view returns (address);
    function enableAttester(address attester) external;
    function signatureThreshold() external view returns (uint256);
    function localDomain() external view returns (uint32);
    function receiveMessage(bytes calldata message, bytes calldata signature) external returns (bool);
}

interface ITokenMessenger {
    function remoteTokenMessengers(uint32 domain) external view returns (bytes32);
}

interface IUSDC {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
}

/// The spoke deployed on testnet, on a fork of its chain, against Circle's
/// real MessageTransmitterV2, TokenMessengerV2, TokenMinterV2 and USDC.
/// Only the attesters differ: Circle's attester manager enables two keys this
/// test holds, on the fork alone, so the test can sign the messages the hub
/// would send. Everything else (message formats, signature checks, nonces,
/// minting, burning) is Circle's deployed code.
///
/// Skipped unless ORRERY_FORK_RPC and ORRERY_SPOKE are set:
/// `npm run fork-test` runs it against every deployed spoke. On Arc, USDC is
/// the native token, moved by a precompile a fork cannot run
/// (ORRERY_FORK_NATIVE_USDC): there the tests that move USDC are skipped.
contract SpokeForkTest is Test {
    bytes32 constant MESSAGE_SENT = keccak256("MessageSent(bytes)");
    uint32 constant HUB_DOMAIN = 27;
    uint32 constant FINALIZED = 2000;

    OrrerySpoke spoke;
    IUSDC usdc;
    ITransmitter transmitter;
    bytes32 hub;
    bytes32 remoteMessenger;
    bytes32 localMessenger;
    bytes32 remoteUsdc;
    uint32 local;
    uint256[] keys;
    uint256 nonce;

    function setUp() public {
        string memory rpc = vm.envOr("ORRERY_FORK_RPC", string(""));
        if (bytes(rpc).length == 0) return;
        vm.createSelectFork(rpc);
        spoke = OrrerySpoke(vm.envAddress("ORRERY_SPOKE"));
        usdc = IUSDC(address(spoke.usdc()));
        transmitter = ITransmitter(address(spoke.transmitter()));
        hub = spoke.hub();
        local = transmitter.localDomain();
        localMessenger = bytes32(uint256(uint160(address(spoke.messenger()))));
        remoteMessenger = ITokenMessenger(address(spoke.messenger())).remoteTokenMessengers(HUB_DOMAIN);
        remoteUsdc = vm.envOr("ORRERY_REMOTE_USDC", bytes32(0));

        // Two attester keys of this test, enabled by Circle's attester manager on the fork.
        uint256 a = uint256(keccak256("orrery fork attester a"));
        uint256 b = uint256(keccak256("orrery fork attester b"));
        if (vm.addr(a) > vm.addr(b)) (a, b) = (b, a);
        keys.push(a);
        keys.push(b);
        uint256 threshold = transmitter.signatureThreshold();
        ok(threshold > 0 && threshold <= keys.length, "the signature threshold fits the test's attesters");
        while (keys.length > threshold) keys.pop();
        vm.startPrank(transmitter.attesterManager());
        for (uint256 i; i < keys.length; i++) {
            transmitter.enableAttester(vm.addr(keys[i]));
        }
        vm.stopPrank();
    }

    modifier forked() {
        if (address(spoke) == address(0)) vm.skip(true);
        _;
    }

    /// The test moves USDC, which a fork of Arc cannot do.
    modifier movesUsdc() {
        if (vm.envOr("ORRERY_FORK_NATIVE_USDC", false)) vm.skip(true);
        _;
    }

    // ------------------------------------------------------------------
    // Messages from the hub, attested by the test's keys
    // ------------------------------------------------------------------

    function attest(bytes memory message) internal view returns (bytes memory signatures) {
        bytes32 digest = keccak256(message);
        for (uint256 i; i < keys.length; i++) {
            (uint8 v, bytes32 r, bytes32 s) = vm.sign(keys[i], digest);
            signatures = abi.encodePacked(signatures, r, s, v);
        }
    }

    function header(bytes32 sender, bytes32 recipient, bytes32 destinationCaller) internal returns (bytes memory) {
        nonce += 1;
        return abi.encodePacked(
            uint32(1),
            HUB_DOMAIN,
            local,
            keccak256(abi.encode("orrery fork nonce", nonce, block.number)),
            sender,
            recipient,
            destinationCaller,
            FINALIZED,
            FINALIZED
        );
    }

    /// A push from the hub: Stellar's TokenMessengerMinter burned `amount`, to be minted at the spoke.
    function push(uint64 id, uint256 amount, uint256 maxFee) internal returns (bytes memory) {
        bytes32 self = bytes32(uint256(uint160(address(spoke))));
        bytes memory body = abi.encodePacked(
            uint32(1), remoteUsdc, self, amount, hub, maxFee, uint256(0), uint256(0), abi.encodePacked(id, uint8(1))
        );
        return abi.encodePacked(header(remoteMessenger, localMessenger, self), body);
    }

    /// A hub command (RECALL or REPORT), addressed to the spoke itself.
    function command(uint8 kind, uint64 id, uint256 amount, uint256 maxFee) internal returns (bytes memory) {
        bytes32 self = bytes32(uint256(uint160(address(spoke))));
        return abi.encodePacked(header(hub, self, bytes32(0)), uint8(1), kind, id, amount, maxFee);
    }

    /// The one message the transmitter sent during the last recorded call.
    function sent() internal returns (bytes memory message) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 found;
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].emitter == address(transmitter) && logs[i].topics[0] == MESSAGE_SENT) {
                message = abi.decode(logs[i].data, (bytes));
                found++;
            }
        }
        eq(found, 1, "messages sent");
    }

    function u32(bytes memory m, uint256 at) internal pure returns (uint256 v) {
        assembly {
            v := shr(224, mload(add(add(m, 32), at)))
        }
    }

    function w(bytes memory m, uint256 at) internal pure returns (bytes32 v) {
        assembly {
            v := mload(add(add(m, 32), at))
        }
    }

    /// A receipt the spoke sent: header to the hub, then version | kind | seq | id | balance | inMin | out.
    function checkReceipt(bytes memory m, uint64 id) internal view {
        bytes32 self = bytes32(uint256(uint160(address(spoke))));
        eq(u32(m, 4), local, "receipt source domain");
        eq(u32(m, 8), HUB_DOMAIN, "receipt destination domain");
        eq(w(m, 44), self, "receipt sender");
        eq(w(m, 76), hub, "receipt recipient");
        eq(u32(m, 140), FINALIZED, "receipt finality");
        eq(m.length, 148 + 114, "receipt length");
        eq(uint8(m[148]), 1, "receipt version");
        eq(uint8(m[149]), 3, "receipt kind");
        eq(uint256(uint64(bytes8(w(m, 150)))), spoke.seq(), "receipt seq");
        eq(uint256(uint64(bytes8(w(m, 158)))), id, "receipt flight id");
        eq(uint256(w(m, 166)), usdc.balanceOf(address(spoke)), "receipt balance");
        eq(uint256(w(m, 198)), spoke.inMinTotal(), "receipt inMinTotal");
        eq(uint256(w(m, 230)), spoke.outTotal(), "receipt outTotal");
    }

    // ------------------------------------------------------------------
    // Tests
    // ------------------------------------------------------------------

    function test_fork_a_push_from_the_hub_is_minted_by_circle_and_answered() public forked movesUsdc {
        if (remoteUsdc == bytes32(0)) vm.skip(true);
        uint256 balance = usdc.balanceOf(address(spoke));
        uint256 inMin = spoke.inMinTotal();
        bytes memory message = push(42, 2_000_000, 1_000);

        vm.recordLogs();
        spoke.completeInbound(message, attest(message));
        bytes memory receipt = sent();

        eq(usdc.balanceOf(address(spoke)), balance + 2_000_000, "minted by Circle's TokenMinterV2 (no fee executed)");
        eq(spoke.inMinTotal(), inMin + 2_000_000 - 1_000, "counted at amount - maxFee");
        checkReceipt(receipt, 42);

        // The same message again: Circle's transmitter refuses a used nonce.
        bytes memory attestation = attest(message);
        vm.expectRevert(bytes("Nonce already used"));
        spoke.completeInbound(message, attestation);
    }

    function test_fork_a_tampered_or_unattested_push_is_refused_by_circle() public forked {
        if (remoteUsdc == bytes32(0)) vm.skip(true);
        bytes memory message = push(43, 1_000_000, 0);
        bytes memory attestation = attest(message);
        message[148 + 68 + 31] = bytes1(uint8(message[148 + 68 + 31]) ^ 0x01); // the amount, by one unit
        vm.expectRevert(bytes("Invalid signature: not attester"));
        spoke.completeInbound(message, attestation);

        // Signed by keys Circle never enabled.
        bytes memory other = push(44, 1_000_000, 0);
        bytes memory forged;
        for (uint256 i; i < keys.length; i++) {
            (uint8 v, bytes32 r, bytes32 s) = vm.sign(keys[i] + 1, keccak256(other));
            forged = abi.encodePacked(forged, r, s, v);
        }
        vm.expectRevert(bytes("Invalid signature: not attester"));
        spoke.completeInbound(other, forged);
    }

    function test_fork_recall_burns_home_through_circles_token_messenger() public forked movesUsdc {
        uint256 balance = usdc.balanceOf(address(spoke));
        ok(balance >= 2, "the spoke holds USDC");
        uint256 amount = balance / 2;
        uint256 out = spoke.outTotal();
        bytes memory message = command(1, 7, amount, 0);

        vm.recordLogs();
        ok(transmitter.receiveMessage(message, attest(message)), "delivered");
        bytes memory burn = sent();

        eq(usdc.balanceOf(address(spoke)), balance - amount, "burned by Circle's TokenMessengerV2");
        eq(spoke.outTotal(), out + amount, "outTotal");
        // Circle's burn message: home is the only destination, and only the hub may complete it.
        eq(u32(burn, 4), local, "burn source domain");
        eq(u32(burn, 8), HUB_DOMAIN, "burn destination domain");
        eq(w(burn, 44), localMessenger, "burn sender");
        eq(w(burn, 76), remoteMessenger, "burn recipient");
        eq(w(burn, 108), hub, "burn destination caller");
        eq(u32(burn, 140), FINALIZED, "burn finality");
        eq(w(burn, 152), bytes32(uint256(uint160(address(usdc)))), "burn token");
        eq(w(burn, 184), hub, "mint recipient");
        eq(uint256(w(burn, 216)), amount, "burn amount");
        eq(w(burn, 248), bytes32(uint256(uint160(address(spoke)))), "burn message sender");
        eq(uint256(w(burn, 280)), 0, "burn max fee");
        eq(burn.length, 148 + 228 + 9, "burn length");
        eq(uint256(uint64(bytes8(w(burn, 376)))), 7, "hook: the flight id");
        eq(uint8(burn[384]), 1, "hook: version");
    }

    function test_fork_report_sends_a_receipt_through_circle() public forked {
        uint256 seq = spoke.seq();
        bytes memory message = command(2, 0, 0, 0);
        vm.recordLogs();
        ok(transmitter.receiveMessage(message, attest(message)), "delivered");
        eq(spoke.seq(), seq + 1, "seq");
        checkReceipt(sent(), 0);
    }

    function test_fork_a_command_from_anyone_but_the_hub_is_refused() public forked {
        bytes32 self = bytes32(uint256(uint160(address(spoke))));
        bytes32 stranger = keccak256("not the hub");
        bytes memory message = abi.encodePacked(header(stranger, self, bytes32(0)), uint8(1), uint8(1), uint64(9), uint256(1), uint256(0));
        bytes memory attestation = attest(message);
        vm.expectRevert(OrrerySpoke.NotHub.selector);
        transmitter.receiveMessage(message, attestation);
    }

    /// Anyone may send any message through CCTP, and Circle signs it. This one is
    /// shaped like a burn from the hub, but addressed to a stranger's contract.
    function forgedPush(uint64 id, uint256 amount) internal returns (bytes memory) {
        bytes32 self = bytes32(uint256(uint160(address(spoke))));
        bytes32 accomplice = bytes32(uint256(uint160(address(new SaysYes()))));
        bytes memory body = abi.encodePacked(
            uint32(1), remoteUsdc, self, amount, hub, uint256(0), uint256(0), uint256(0), abi.encodePacked(id, uint8(1))
        );
        return abi.encodePacked(header(keccak256("a stranger on Stellar"), accomplice, self), body);
    }

    /// This source, against Circle's real contracts: a forged push is refused,
    /// and a real one still arrives.
    function test_fork_a_message_that_is_not_a_burn_is_refused() public forked movesUsdc {
        if (remoteUsdc == bytes32(0)) vm.skip(true);
        spoke = new OrrerySpoke(spoke.transmitter(), spoke.messenger(), spoke.usdc(), hub, spoke.reportInterval());
        uint256[2] memory claims = [uint256(1_000_000e6), type(uint256).max];
        for (uint256 i; i < claims.length; i++) {
            bytes memory m = forgedPush(42, claims[i]);
            bytes memory a = attest(m);
            vm.expectRevert(OrrerySpoke.NotForThisSpoke.selector);
            spoke.completeInbound(m, a);
        }
        bytes memory honest = push(43, 2_000_000, 1_000);
        spoke.completeInbound(honest, attest(honest));
        eq(usdc.balanceOf(address(spoke)), 2_000_000, "minted");
        eq(spoke.inMinTotal(), 1_999_000, "counted once");
    }

    function test_fork_a_customer_pays_with_real_usdc() public forked movesUsdc {
        address customer = address(0xC0FFEE);
        vm.startPrank(address(spoke));
        ok(usdc.transfer(customer, 1), "seed the customer");
        vm.stopPrank();
        uint256 balance = usdc.balanceOf(address(spoke));
        vm.startPrank(customer);
        ok(usdc.approve(address(spoke), 1), "approve");
        spoke.pay(1, keccak256("INV-FORK-1"));
        vm.stopPrank();
        eq(usdc.balanceOf(address(spoke)), balance + 1, "paid in");
    }

    /// A payout the hub burns for Circle's Forwarding Service names no
    /// destination caller: if Circle never forwards it, anyone (a relayer, the
    /// payee) mints it at the payee with Circle's attestation.
    function test_fork_a_payout_circle_does_not_forward_is_minted_by_anyone() public forked movesUsdc {
        if (remoteUsdc == bytes32(0)) vm.skip(true);
        address payee = address(0xBEEF5);
        uint256 amount = 500_000;
        uint256 fee = 50_000;
        bytes memory body = abi.encodePacked(
            uint32(1), remoteUsdc, bytes32(uint256(uint160(payee))), amount, hub, uint256(100_000), fee, uint256(0), bytes32("cctp-forward")
        );
        bytes memory message = abi.encodePacked(header(remoteMessenger, localMessenger, bytes32(0)), body);
        uint256 before = usdc.balanceOf(payee);
        bytes memory attestation = attest(message);
        vm.prank(address(0xA11CE));
        ok(transmitter.receiveMessage(message, attestation), "delivered by a stranger");
        eq(usdc.balanceOf(payee), before + amount - fee, "minted at the payee, less the fee Circle executed");
    }
}

/// A stranger's contract that accepts whatever Circle hands it.
contract SaysYes {
    function handleReceiveFinalizedMessage(uint32, bytes32, uint32, bytes calldata) external pure returns (bool) {
        return true;
    }
}
