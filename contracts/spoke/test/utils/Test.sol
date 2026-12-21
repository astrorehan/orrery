// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// The few Foundry cheatcodes these tests use (no forge-std dependency).
interface Vm {
    struct Log {
        bytes32[] topics;
        bytes data;
        address emitter;
    }

    function prank(address sender) external;
    function warp(uint256 timestamp) external;
    function expectRevert() external;
    function expectRevert(bytes4 selector) external;
    function expectRevert(bytes calldata revertData) external;
    function expectEmit(bool checkTopic1, bool checkTopic2, bool checkTopic3, bool checkData, address emitter) external;
    function assume(bool condition) external pure;
}

/// Minimal test base: assertions revert with the values that differ.
abstract contract Test {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    error NotEqual(string what, uint256 left, uint256 right);
    error NotEqualBytes32(string what, bytes32 left, bytes32 right);
    error NotEqualBytes(string what, bytes left, bytes right);
    error NotTrue(string what);

    function eq(uint256 a, uint256 b, string memory what) internal pure {
        if (a != b) revert NotEqual(what, a, b);
    }

    function eq(bytes32 a, bytes32 b, string memory what) internal pure {
        if (a != b) revert NotEqualBytes32(what, a, b);
    }

    function eq(bytes memory a, bytes memory b, string memory what) internal pure {
        if (keccak256(a) != keccak256(b)) revert NotEqualBytes(what, a, b);
    }

    function ok(bool c, string memory what) internal pure {
        if (!c) revert NotTrue(what);
    }
}
