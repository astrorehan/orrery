// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "./utils/Test.sol";
import {MockMessenger, MockTransmitter, MockUSDC} from "./utils/MockCctp.sol";
import {OrrerySpoke} from "../src/OrrerySpoke.sol";
import {IERC20, IMessageTransmitterV2, ITokenMessengerV2} from "../src/interfaces.sol";

contract OrrerySpokeTest is Test {
    bytes32 constant HUB = keccak256("orrery hub on stellar");
    uint32 constant STELLAR = 27;
    uint256 constant INTERVAL = 60;

    MockUSDC usdc;
    MockMessenger messenger;
    MockTransmitter transmitter;
    OrrerySpoke spoke;
    uint256 nonce;

    function setUp() public {
        usdc = new MockUSDC();
        messenger = new MockMessenger();
        transmitter = new MockTransmitter(usdc);
        spoke = new OrrerySpoke(
            IMessageTransmitterV2(address(transmitter)),
            ITokenMessengerV2(address(messenger)),
            IERC20(address(usdc)),
            HUB,
            INTERVAL
        );
        vm.warp(1_766_000_000);
    }

    // ------------------------------------------------------------------
    // CCTP V2 messages
    // ------------------------------------------------------------------

    function me() internal view returns (bytes32) {
        return bytes32(uint256(uint160(address(spoke))));
    }

    /// Circle's TokenMessenger here: the recipient of every burn.
    function minter() internal view returns (bytes32) {
        return bytes32(uint256(uint160(address(messenger))));
    }

    function header(uint32 source, bytes32 sender, bytes32 recipient, bytes32 destinationCaller, uint32 finality)
        internal
        returns (bytes memory)
    {
        nonce += 1;
        return abi.encodePacked(
            uint32(1), source, transmitter.LOCAL_DOMAIN(), bytes32(nonce), sender, recipient, destinationCaller, uint32(2000), finality
        );
    }

    function command(uint8 kind, uint64 id, uint256 amount, uint256 maxFee) internal pure returns (bytes memory) {
        return abi.encodePacked(uint8(1), kind, id, amount, maxFee);
    }

    function fromHub(bytes memory body) internal returns (bytes memory) {
        return abi.encodePacked(header(STELLAR, HUB, me(), bytes32(0), 2000), body);
    }

    function burnTo(
        bytes32 caller,
        bytes32 recipient,
        uint32 source,
        bytes32 messageSender,
        uint256 amount,
        uint256 maxFee,
        uint256 feeExecuted,
        uint64 id
    ) internal returns (bytes memory) {
        bytes32 token = bytes32(uint256(uint160(address(usdc))));
        bytes memory body = abi.encodePacked(
            uint32(1), token, recipient, amount, messageSender, maxFee, feeExecuted, uint256(0), abi.encodePacked(id, uint8(1))
        );
        bytes32 remote = transmitter.REMOTE_MESSENGER();
        return abi.encodePacked(header(source, remote, minter(), caller, 2000), body);
    }

    /// A burn to the spoke, sent the way the hub sends it: the spoke is both
    /// the mint recipient and the destination caller.
    function burn(uint32 source, bytes32 messageSender, uint256 amount, uint256 maxFee, uint256 feeExecuted, uint64 id)
        internal
        returns (bytes memory)
    {
        return burnTo(me(), me(), source, messageSender, amount, maxFee, feeExecuted, id);
    }

    function deliver(bytes memory m) internal {
        transmitter.receiveMessage(m, transmitter.attest(m));
    }

    function complete(bytes memory m) internal {
        spoke.completeInbound(m, transmitter.attest(m));
    }

    function word(bytes memory b, uint256 at) internal pure returns (bytes32 w) {
        assembly {
            w := mload(add(add(b, 32), at))
        }
    }

    /// The last receipt the spoke sent, checked for its route and layout.
    function lastReceipt() internal view returns (uint64 seq, uint64 id, uint256 bal, uint256 inMin, uint256 out) {
        MockTransmitter.Sent memory s = transmitter.get(transmitter.count() - 1);
        eq(s.destinationDomain, STELLAR, "receipts go to Stellar");
        eq(s.recipient, HUB, "receipts go to the hub");
        eq(s.destinationCaller, bytes32(0), "anyone may relay a receipt");
        eq(s.minFinalityThreshold, 2000, "receipts are finalized");
        bytes memory b = s.body;
        eq(b.length, 114, "receipt length");
        eq(uint8(b[0]), 1, "version");
        eq(uint8(b[1]), 3, "kind");
        seq = uint64(bytes8(word(b, 2)));
        id = uint64(bytes8(word(b, 10)));
        bal = uint256(word(b, 18));
        inMin = uint256(word(b, 50));
        out = uint256(word(b, 82));
    }

    // ------------------------------------------------------------------
    // Commands
    // ------------------------------------------------------------------

    function testRecallBurnsHomeAndOnlyHome() public {
        usdc.mint(address(spoke), 1_000e6);
        deliver(fromHub(command(1, 7, 400e6, 30_000)));
        eq(messenger.count(), 1, "one burn");
        MockMessenger.Burn memory b = messenger.get(0);
        eq(b.amount, 400e6, "amount");
        eq(b.destinationDomain, STELLAR, "to Stellar");
        eq(b.mintRecipient, HUB, "minted to the hub");
        eq(b.destinationCaller, HUB, "only the hub may complete it");
        eq(b.maxFee, 30_000, "max fee from the command");
        eq(b.minFinalityThreshold, 2000, "finalized");
        eq(b.hookData, abi.encodePacked(uint64(7), uint8(1)), "hook = flight id | version");
        eq(spoke.outTotal(), 400e6, "outTotal");
        eq(usdc.balanceOf(address(spoke)), 600e6, "balance");
    }

    function testOnlyCircleMayDeliverCommands() public {
        usdc.mint(address(spoke), 1_000e6);
        vm.expectRevert(OrrerySpoke.NotTransmitter.selector);
        spoke.handleReceiveFinalizedMessage(STELLAR, HUB, 2000, command(1, 7, 400e6, 0));
    }

    function testOnlyTheHubMayCommand() public {
        usdc.mint(address(spoke), 1_000e6);
        bytes memory body = command(1, 7, 400e6, 0);
        bytes memory stranger = abi.encodePacked(header(STELLAR, keccak256("someone else"), me(), bytes32(0), 2000), body);
        bytes memory att = transmitter.attest(stranger);
        vm.expectRevert(OrrerySpoke.NotHub.selector);
        transmitter.receiveMessage(stranger, att);
        // The hub's id on another chain is someone else.
        bytes memory elsewhere = abi.encodePacked(header(6, HUB, me(), bytes32(0), 2000), body);
        att = transmitter.attest(elsewhere);
        vm.expectRevert(OrrerySpoke.NotHub.selector);
        transmitter.receiveMessage(elsewhere, att);
        eq(messenger.count(), 0, "nothing burned");
    }

    function testCommandsMustBeFinal() public {
        bytes memory m = abi.encodePacked(header(STELLAR, HUB, me(), bytes32(0), 1000), command(1, 7, 1e6, 0));
        bytes memory att = transmitter.attest(m);
        vm.expectRevert(OrrerySpoke.NotFinalized.selector);
        transmitter.receiveMessage(m, att);
    }

    function testMalformedCommandsAreRefused() public {
        usdc.mint(address(spoke), 1_000e6);
        bytes[5] memory bad = [
            abi.encodePacked(command(1, 7, 1e6, 0), uint8(0)),
            abi.encodePacked(uint8(2), uint8(1), uint64(7), uint256(1e6), uint256(0)),
            command(9, 7, 1e6, 0),
            command(1, 7, 0, 0),
            command(1, 7, 1e6, 1e6)
        ];
        for (uint256 i = 0; i < bad.length; i++) {
            bytes memory m = fromHub(bad[i]);
            bytes memory att = transmitter.attest(m);
            vm.expectRevert(OrrerySpoke.BadCommand.selector);
            transmitter.receiveMessage(m, att);
        }
        eq(messenger.count(), 0, "nothing burned");
    }

    function testARecallNeedsTheMoney() public {
        usdc.mint(address(spoke), 100e6);
        bytes memory m = fromHub(command(1, 7, 400e6, 0));
        bytes memory att = transmitter.attest(m);
        vm.expectRevert();
        transmitter.receiveMessage(m, att);
        eq(spoke.outTotal(), 0, "nothing counted");
    }

    function testACommandRunsOnce() public {
        usdc.mint(address(spoke), 1_000e6);
        bytes memory m = fromHub(command(1, 7, 400e6, 0));
        bytes memory att = transmitter.attest(m);
        transmitter.receiveMessage(m, att);
        vm.expectRevert();
        transmitter.receiveMessage(m, att);
        eq(spoke.outTotal(), 400e6, "burned once");
    }

    function testAReportCommandIsAnswered() public {
        usdc.mint(address(spoke), 5e6);
        deliver(fromHub(command(2, 0, 0, 0)));
        (uint64 seq,, uint256 bal,,) = lastReceipt();
        eq(seq, 1, "seq");
        eq(bal, 5e6, "balance");
    }

    // ------------------------------------------------------------------
    // Inbound burns
    // ------------------------------------------------------------------

    function testHubPushesAreCountedAndAnswered() public {
        complete(burn(STELLAR, HUB, 500e6, 50_000, 20_000, 42));
        eq(usdc.balanceOf(address(spoke)), 500e6 - 20_000, "minted amount - fee charged");
        eq(spoke.inMinTotal(), 500e6 - 50_000, "counted at amount - max fee, like the hub");
        (uint64 seq, uint64 id, uint256 bal, uint256 inMin, uint256 out) = lastReceipt();
        eq(seq, 1, "seq");
        eq(id, 42, "the receipt names the push");
        eq(bal, 500e6 - 20_000, "balance");
        eq(inMin, 500e6 - 50_000, "inMinTotal");
        eq(out, 0, "outTotal");
    }

    /// A message a stranger sent to a contract of their own, shaped like a burn
    /// from the hub. Circle signs it like any other, and nothing is minted.
    function testAMessageThatIsNotABurnIsRefused() public {
        bytes32 accomplice = bytes32(uint256(uint160(address(new SaysYes()))));
        uint256[2] memory claims = [uint256(1_000_000e6), type(uint256).max];
        for (uint256 i = 0; i < claims.length; i++) {
            bytes memory body = abi.encodePacked(
                uint32(1), bytes32(0), me(), claims[i], HUB, uint256(0), uint256(0), uint256(0), abi.encodePacked(uint64(42), uint8(1))
            );
            bytes memory m = abi.encodePacked(header(STELLAR, keccak256("a stranger"), accomplice, me(), 2000), body);
            bytes memory att = transmitter.attest(m);
            vm.expectRevert(OrrerySpoke.NotForThisSpoke.selector);
            spoke.completeInbound(m, att);
        }
        eq(spoke.inMinTotal(), 0, "nothing counted");
        eq(spoke.seq(), 0, "nothing reported");
        complete(burn(STELLAR, HUB, 5e6, 0, 0, 43));
        eq(spoke.inMinTotal(), 5e6, "real pushes still arrive");
    }

    function testOtherBurnsAreDeposits() public {
        complete(burn(6, keccak256("a customer"), 70e6, 0, 0, 5));
        eq(spoke.inMinTotal(), 0, "not the hub's");
        (, uint64 id, uint256 bal,,) = lastReceipt();
        eq(id, 0, "no flight");
        eq(bal, 70e6, "balance");
        // The hub's id on another chain is not the hub.
        complete(burn(6, HUB, 30e6, 0, 0, 6));
        eq(spoke.inMinTotal(), 0, "still not the hub's");
        eq(usdc.balanceOf(address(spoke)), 100e6, "both deposits");
    }

    function testInboundMustBeForThisSpoke() public {
        bytes32 other = keccak256("another spoke");
        bytes memory wrongCaller = burnTo(other, me(), STELLAR, HUB, 1e6, 0, 0, 1);
        bytes memory att = transmitter.attest(wrongCaller);
        vm.expectRevert(OrrerySpoke.NotForThisSpoke.selector);
        spoke.completeInbound(wrongCaller, att);
        bytes memory wrongRecipient = burnTo(me(), other, STELLAR, HUB, 1e6, 0, 0, 1);
        att = transmitter.attest(wrongRecipient);
        vm.expectRevert(OrrerySpoke.NotForThisSpoke.selector);
        spoke.completeInbound(wrongRecipient, att);
    }

    function testAPushCompletesOnce() public {
        bytes memory m = burn(STELLAR, HUB, 10e6, 0, 0, 1);
        bytes memory att = transmitter.attest(m);
        spoke.completeInbound(m, att);
        vm.expectRevert();
        spoke.completeInbound(m, att);
        eq(spoke.inMinTotal(), 10e6, "counted once");
    }

    function testAForgedPushIsRefused() public {
        bytes memory m = burn(STELLAR, HUB, 10e6, 0, 0, 1);
        bytes memory att = transmitter.attest(m);
        m[220] = 0xff;
        vm.expectRevert();
        spoke.completeInbound(m, att);
    }

    // ------------------------------------------------------------------
    // Reports
    // ------------------------------------------------------------------

    function testReportIsRateLimited() public {
        usdc.mint(address(spoke), 3e6);
        spoke.report();
        (uint64 seq,, uint256 bal,,) = lastReceipt();
        eq(seq, 1, "seq");
        eq(bal, 3e6, "balance");
        vm.expectRevert(OrrerySpoke.TooSoon.selector);
        spoke.report();
        vm.warp(block.timestamp + INTERVAL);
        spoke.report();
        eq(spoke.seq(), 2, "second report");
    }

    // ------------------------------------------------------------------
    // Payments from outside
    // ------------------------------------------------------------------

    function fund(address payer, uint256 amount) internal {
        usdc.mint(payer, amount);
        vm.prank(payer);
        usdc.approve(address(spoke), amount);
    }

    function payAs(address payer, uint256 amount, bytes32 ref) internal {
        fund(payer, amount);
        vm.prank(payer);
        spoke.pay(amount, ref);
    }

    function testAPaymentIsLoggedAndReported() public {
        address customer = address(0xC0FFEE);
        bytes32 ref = bytes32("INV-2026-0042");
        fund(customer, 250e6);
        vm.expectEmit(true, true, false, true, address(spoke));
        emit OrrerySpoke.Payment(customer, ref, 250e6);
        vm.prank(customer);
        spoke.pay(250e6, ref);
        eq(usdc.balanceOf(address(spoke)), 250e6, "the spoke holds the payment");
        eq(usdc.balanceOf(customer), 0, "the customer paid");
        (uint64 seq, uint64 id, uint256 bal, uint256 inMin, uint256 out) = lastReceipt();
        eq(seq, 1, "a receipt went out");
        eq(id, 0, "it answers no flight");
        eq(bal, 250e6, "it carries the payment");
        eq(inMin + out, 0, "a payment is not a hub push");
    }

    function testPaymentsShareTheReportRateLimit() public {
        payAs(address(1), 10e6, "a");
        payAs(address(2), 20e6, "b");
        eq(spoke.seq(), 1, "the second payment, within the interval, sends no receipt");
        vm.expectRevert(OrrerySpoke.TooSoon.selector);
        spoke.report();
        vm.warp(block.timestamp + INTERVAL);
        payAs(address(3), 30e6, "c");
        (uint64 seq,, uint256 bal,,) = lastReceipt();
        eq(seq, 2, "a later payment reports again");
        eq(bal, 60e6, "every payment is counted");
    }

    function testAPaymentNeedsMoneyAndApproval() public {
        vm.expectRevert(OrrerySpoke.NothingToPay.selector);
        spoke.pay(0, "zero");
        usdc.mint(address(this), 5e6);
        vm.expectRevert(bytes("allowance"));
        spoke.pay(5e6, "no approval");
        usdc.approve(address(spoke), 6e6);
        vm.expectRevert(bytes("balance"));
        spoke.pay(6e6, "more than it has");
        eq(spoke.seq(), 0, "nothing was reported");
    }

    /// The site and the relayer put vaults up from OrrerySpoke.json. After a
    /// change here, copy `bytecode.object` of the build's artifact into it: new
    /// vaults then get new addresses.
    function testTheCommittedCreationCodeIsThisSource() public view {
        eq(vm.parseJsonBytes(vm.readFile("OrrerySpoke.json"), ".creationCode"), type(OrrerySpoke).creationCode, "OrrerySpoke.json");
    }

    // ------------------------------------------------------------------
    // The hub's ledger model
    // ------------------------------------------------------------------

    /// Random pushes, recalls and deposits: the counters, and every receipt,
    /// agree with what the hub sent and commanded, and no USDC appears or
    /// vanishes on the spoke.
    function testFuzzReceiptsAgreeWithTheHub(uint256 seed) public {
        uint256 pushedMin;
        uint256 minted;
        uint256 recalled;
        uint256 deposits;
        for (uint64 step = 1; step <= 24; step++) {
            seed = uint256(keccak256(abi.encode(seed, step)));
            uint256 op = seed % 3;
            uint256 x = 1 + (seed >> 8) % 1_000e6;
            if (op == 0) {
                uint256 maxFee = (seed >> 80) % (x / 10 + 1);
                uint256 fee = maxFee == 0 ? 0 : (seed >> 120) % (maxFee + 1);
                complete(burn(STELLAR, HUB, x, maxFee, fee, step));
                pushedMin += x - maxFee;
                minted += x - fee;
                (, uint64 id,, uint256 inMin,) = lastReceipt();
                eq(id, step, "a push's receipt names it");
                eq(inMin, pushedMin, "receipt inMinTotal");
            } else if (op == 1) {
                uint256 bal = usdc.balanceOf(address(spoke));
                if (bal < 2) continue;
                uint256 amount = 2 + x % (bal - 1);
                deliver(fromHub(command(1, step, amount, amount / 100)));
                recalled += amount;
            } else {
                complete(burn(6, keccak256("customer"), x, 0, 0, step));
                deposits += x;
                (, uint64 id, uint256 bal,, uint256 out) = lastReceipt();
                eq(id, 0, "a deposit names no flight");
                eq(bal, usdc.balanceOf(address(spoke)), "receipt balance");
                eq(out, recalled, "receipt outTotal");
            }
            eq(spoke.inMinTotal(), pushedMin, "inMinTotal");
            eq(spoke.outTotal(), recalled, "outTotal");
            eq(usdc.balanceOf(address(spoke)) + recalled, deposits + minted, "conservation");
        }
    }
}

/// A stranger's contract that accepts whatever Circle hands it.
contract SaysYes {
    function handleReceiveFinalizedMessage(uint32, bytes32, uint32, bytes calldata) external pure returns (bool) {
        return true;
    }
}
