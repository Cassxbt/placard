// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PayeeRegistry} from "../src/PayeeRegistry.sol";

/// Stands in for 0x0a02: answers with whatever key state the test sets.
contract MockKeyStatus {
    bool public registered = true;
    uint8 public algorithm = 1;
    bytes public publicKey;
    bool public proven = true;
    bool public broken;

    function set(bool registered_, uint8 algorithm_, bytes calldata publicKey_, bool proven_) external {
        (registered, algorithm, publicKey, proven) = (registered_, algorithm_, publicKey_, proven_);
    }

    function breakIt() external {
        broken = true;
    }

    function pqcKeyStatus(address) external view returns (bool, uint8, bytes memory, bool) {
        require(!broken);
        return (registered, algorithm, publicKey, proven);
    }
}

/// Stands in for 0x0a01: a signature is valid only for the exact (key, signature, message) a test signed.
contract MockVerify {
    mapping(bytes32 => bool) public signed;

    function sign(bytes calldata publicKey, bytes calldata signature, bytes calldata message) external {
        signed[keccak256(abi.encode(publicKey, signature, message))] = true;
    }

    function pqcVerify(bytes calldata publicKey, bytes calldata signature, bytes calldata message)
        external
        view
        returns (bool)
    {
        return signed[keccak256(abi.encode(publicKey, signature, message))];
    }
}

contract Reverter {
    receive() external payable {
        revert();
    }
}

contract PayeeRegistryTest is Test {
    address constant KEY_STATUS = 0x0000000000000000000000000000000000000a02;
    address constant VERIFY = 0x0000000000000000000000000000000000000a01;
    string constant CHAIN = "qorechain-diana";

    address authority = 0xf006F6cA7eCE5Ff41Cf04a5A292b04405485aF1A;
    address payee = 0xDF4b91d2282FfC7b202D64BA48a6D4E23ccD939B;
    address attacker = address(0xBAD);

    bytes authorityKey = _filled(2592, 0x11);
    bytes otherKey = _filled(2592, 0x22);

    PayeeRegistry registry;
    MockKeyStatus keyStatus;
    MockVerify verifier;

    function setUp() public {
        vm.etch(KEY_STATUS, address(new MockKeyStatus()).code);
        vm.etch(VERIFY, address(new MockVerify()).code);
        keyStatus = MockKeyStatus(KEY_STATUS);
        verifier = MockVerify(VERIFY);
        keyStatus.set(true, 1, authorityKey, true);
        registry = new PayeeRegistry(authority, keccak256(authorityKey), CHAIN);
        vm.warp(1_800_000_000);
    }

    // ---- helpers ----

    function _filled(uint256 length, uint8 value) internal pure returns (bytes memory out) {
        out = new bytes(length);
        for (uint256 i; i < length; ++i) out[i] = bytes1(value);
    }

    function _sig(uint8 seed) internal pure returns (bytes memory) {
        return _filled(4627, seed);
    }

    function _signed(string memory text) internal pure returns (bytes memory) {
        return abi.encodePacked("qorechain-msg-v1|", CHAIN, "|", text);
    }

    function _signEndorse(string memory id, address to, string memory label, uint64 expiry, bytes32 nonce, uint8 seed)
        internal
        returns (bytes memory sig)
    {
        sig = _sig(seed);
        verifier.sign(authorityKey, sig, _signed(registry.endorsementText(id, to, label, expiry, nonce)));
    }

    function _endorse(string memory id, address to, bytes32 nonce) internal {
        uint64 expiry = uint64(block.timestamp + 365 days);
        bytes memory sig = _signEndorse(id, to, "Lot A meter 12", expiry, nonce, 1);
        registry.endorse(id, to, "Lot A meter 12", expiry, nonce, sig);
    }

    // ---- endorsement ----

    function test_endorse_storesPayee_andAnyoneCanRelay() public {
        uint64 expiry = uint64(block.timestamp + 30 days);
        bytes memory sig = _signEndorse("lot-a.meter-12", payee, "Lot A meter 12", expiry, bytes32(uint256(1)), 1);
        vm.prank(attacker);
        registry.endorse("lot-a.meter-12", payee, "Lot A meter 12", expiry, bytes32(uint256(1)), sig);

        (PayeeRegistry.Status status, address to, string memory qor, string memory label, uint64 exp) =
            registry.lookup("lot-a.meter-12");
        assertEq(uint8(status), uint8(PayeeRegistry.Status.Ok));
        assertEq(to, payee);
        assertEq(qor, "qor1ma9er53g9l78kgpdvjay3fk5ug7vmyumvxe92k");
        assertEq(label, "Lot A meter 12");
        assertEq(exp, expiry);
        assertTrue(registry.usedNonces(bytes32(uint256(1))));
    }

    function test_endorsementText_isExactAndBindsEveryField() public view {
        string memory text =
            registry.endorsementText("lot-a.meter-12", payee, "Lot A meter 12", 1_900_000_000, bytes32(uint256(7)));
        string memory expected = string.concat(
            "Placard v1\n",
            "action=ENDORSE\n",
            "chain=qorechain-diana\n",
            "evm_chain_id=", vm.toString(block.chainid), "\n",
            "registry=", vm.toLowercase(vm.toString(address(registry))), "\n",
            "merchant_id=lot-a.meter-12\n",
            "payee_qor=qor1ma9er53g9l78kgpdvjay3fk5ug7vmyumvxe92k\n",
            "payee_evm=0xdf4b91d2282ffc7b202d64ba48a6d4e23ccd939b\n",
            "expiry=1900000000\n",
            "nonce=0x0000000000000000000000000000000000000000000000000000000000000007\n",
            "label=Lot A meter 12"
        );
        assertEq(text, expected);
    }

    function test_refuses_forgedSignature() public {
        uint64 expiry = uint64(block.timestamp + 30 days);
        vm.expectRevert(PayeeRegistry.BadPqcSignature.selector);
        registry.endorse("lot-a.meter-12", attacker, "Lot A meter 12", expiry, bytes32(uint256(1)), _sig(9));
    }

    function test_refuses_signatureMovedToAnotherPayee() public {
        uint64 expiry = uint64(block.timestamp + 30 days);
        bytes memory sig = _signEndorse("lot-a.meter-12", payee, "Lot A meter 12", expiry, bytes32(uint256(1)), 1);
        vm.expectRevert(PayeeRegistry.BadPqcSignature.selector);
        registry.endorse("lot-a.meter-12", attacker, "Lot A meter 12", expiry, bytes32(uint256(1)), sig);
    }

    function test_refuses_signatureMovedToAnotherTerminal_label_expiry_or_nonce() public {
        uint64 expiry = uint64(block.timestamp + 30 days);
        bytes memory sig = _signEndorse("lot-a.meter-12", payee, "Lot A meter 12", expiry, bytes32(uint256(1)), 1);
        assertEq(
            uint8(registry.checkEndorse("lot-a.meter-13", payee, "Lot A meter 12", expiry, bytes32(uint256(1)), sig)),
            uint8(PayeeRegistry.Status.BadSignature)
        );
        assertEq(
            uint8(registry.checkEndorse("lot-a.meter-12", payee, "Lot B meter 12", expiry, bytes32(uint256(1)), sig)),
            uint8(PayeeRegistry.Status.BadSignature)
        );
        assertEq(
            uint8(registry.checkEndorse("lot-a.meter-12", payee, "Lot A meter 12", expiry + 1, bytes32(uint256(1)), sig)),
            uint8(PayeeRegistry.Status.BadSignature)
        );
        assertEq(
            uint8(registry.checkEndorse("lot-a.meter-12", payee, "Lot A meter 12", expiry, bytes32(uint256(2)), sig)),
            uint8(PayeeRegistry.Status.BadSignature)
        );
    }

    function test_refuses_signatureForAnotherRegistry() public {
        PayeeRegistry other = new PayeeRegistry(authority, keccak256(authorityKey), CHAIN);
        uint64 expiry = uint64(block.timestamp + 30 days);
        bytes memory sig = _signEndorse("lot-a.meter-12", payee, "Lot A meter 12", expiry, bytes32(uint256(1)), 1);
        vm.expectRevert(PayeeRegistry.BadPqcSignature.selector);
        other.endorse("lot-a.meter-12", payee, "Lot A meter 12", expiry, bytes32(uint256(1)), sig);
    }

    function test_refuses_signatureWithoutDomainPrefix() public {
        uint64 expiry = uint64(block.timestamp + 30 days);
        bytes memory sig = _sig(1);
        verifier.sign(
            authorityKey, sig, bytes(registry.endorsementText("lot-a.meter-12", payee, "Lot A meter 12", expiry, bytes32(uint256(1))))
        );
        vm.expectRevert(PayeeRegistry.BadPqcSignature.selector);
        registry.endorse("lot-a.meter-12", payee, "Lot A meter 12", expiry, bytes32(uint256(1)), sig);
    }

    function test_refuses_replayedNonce() public {
        _endorse("lot-a.meter-12", payee, bytes32(uint256(1)));
        uint64 expiry = uint64(block.timestamp + 365 days);
        bytes memory sig = _signEndorse("lot-a.meter-12", attacker, "Lot A meter 12", expiry, bytes32(uint256(1)), 2);
        vm.expectRevert(PayeeRegistry.NonceUsed.selector);
        registry.endorse("lot-a.meter-12", attacker, "Lot A meter 12", expiry, bytes32(uint256(1)), sig);
    }

    function test_refuses_wrongLengthSignature() public {
        uint64 expiry = uint64(block.timestamp + 30 days);
        vm.expectRevert(PayeeRegistry.BadPqcSignature.selector);
        registry.endorse("lot-a.meter-12", payee, "Lot A meter 12", expiry, bytes32(uint256(1)), new bytes(4626));
    }

    function test_refuses_expiredAndZeroPayee() public {
        bytes memory sig = _sig(1);
        vm.expectRevert(PayeeRegistry.EndorsementExpired.selector);
        registry.endorse("lot-a.meter-12", payee, "Lot A meter 12", uint64(block.timestamp), bytes32(uint256(1)), sig);
        vm.expectRevert(PayeeRegistry.ZeroPayee.selector);
        registry.endorse("lot-a.meter-12", address(0), "Lot A meter 12", uint64(block.timestamp + 1), bytes32(uint256(1)), sig);
    }

    // ---- the authority's key ----

    function test_refuses_rotatedAuthorityKey() public {
        keyStatus.set(true, 1, otherKey, true);
        uint64 expiry = uint64(block.timestamp + 30 days);
        bytes memory sig = _sig(1);
        verifier.sign(otherKey, sig, _signed(registry.endorsementText("lot-a.meter-12", attacker, "Lot A meter 12", expiry, bytes32(uint256(1)))));
        vm.expectRevert(PayeeRegistry.KeyChanged.selector);
        registry.endorse("lot-a.meter-12", attacker, "Lot A meter 12", expiry, bytes32(uint256(1)), sig);
    }

    function test_refuses_unprovenOrUnregisteredKey() public {
        uint64 expiry = uint64(block.timestamp + 30 days);
        bytes memory sig = _signEndorse("lot-a.meter-12", payee, "Lot A meter 12", expiry, bytes32(uint256(1)), 1);

        keyStatus.set(true, 1, authorityKey, false);
        vm.expectRevert(PayeeRegistry.KeyNotProven.selector);
        registry.endorse("lot-a.meter-12", payee, "Lot A meter 12", expiry, bytes32(uint256(1)), sig);

        keyStatus.set(false, 0, "", false);
        vm.expectRevert(PayeeRegistry.KeyNotRegistered.selector);
        registry.endorse("lot-a.meter-12", payee, "Lot A meter 12", expiry, bytes32(uint256(1)), sig);

        keyStatus.set(true, 2, authorityKey, true);
        vm.expectRevert(PayeeRegistry.KeyNotRegistered.selector);
        registry.endorse("lot-a.meter-12", payee, "Lot A meter 12", expiry, bytes32(uint256(1)), sig);
    }

    function test_failsClosed_whenPrecompileMissingOrBroken() public {
        uint64 expiry = uint64(block.timestamp + 30 days);
        bytes memory sig = _signEndorse("lot-a.meter-12", payee, "Lot A meter 12", expiry, bytes32(uint256(1)), 1);

        keyStatus.breakIt();
        vm.expectRevert(PayeeRegistry.PrecompileUnavailable.selector);
        registry.endorse("lot-a.meter-12", payee, "Lot A meter 12", expiry, bytes32(uint256(1)), sig);

        vm.etch(KEY_STATUS, "");
        vm.expectRevert(PayeeRegistry.PrecompileUnavailable.selector);
        registry.endorse("lot-a.meter-12", payee, "Lot A meter 12", expiry, bytes32(uint256(1)), sig);
    }

    // ---- input rules ----

    function test_refuses_lineInjectionInLabel() public view {
        uint64 expiry = uint64(block.timestamp + 30 days);
        string[6] memory bad = ["Lot A\npayee_qor=qor1attacker", "Lot A|x", "Lot \"A\"", "Lot\\A", " Lot A", "Lot A "];
        for (uint256 i; i < bad.length; ++i) {
            assertEq(
                uint8(registry.checkEndorse("lot-a", payee, bad[i], expiry, bytes32(uint256(1)), _sig(1))),
                uint8(PayeeRegistry.Status.BadLabel)
            );
        }
        assertEq(
            uint8(registry.checkEndorse("lot-a", payee, "", expiry, bytes32(uint256(1)), _sig(1))),
            uint8(PayeeRegistry.Status.BadLabel)
        );
        assertEq(
            uint8(registry.checkEndorse("lot-a", payee, string(_filled(81, 0x41)), expiry, bytes32(uint256(1)), _sig(1))),
            uint8(PayeeRegistry.Status.BadLabel)
        );
    }

    function test_refuses_badMerchantIds() public view {
        uint64 expiry = uint64(block.timestamp + 30 days);
        string[5] memory bad = ["", "Lot-A", "lot a", "lot\nmerchant_id=x", "lot/a"];
        for (uint256 i; i < bad.length; ++i) {
            assertEq(
                uint8(registry.checkEndorse(bad[i], payee, "Lot A", expiry, bytes32(uint256(1)), _sig(1))),
                uint8(PayeeRegistry.Status.BadMerchantId)
            );
        }
        assertEq(
            uint8(registry.checkEndorse(string(_filled(65, 0x61)), payee, "Lot A", expiry, bytes32(uint256(1)), _sig(1))),
            uint8(PayeeRegistry.Status.BadMerchantId)
        );
    }

    // ---- revocation ----

    function test_revoke_needsAuthoritySignature() public {
        _endorse("lot-a.meter-12", payee, bytes32(uint256(1)));
        vm.expectRevert(PayeeRegistry.BadPqcSignature.selector);
        registry.revoke("lot-a.meter-12", bytes32(uint256(2)), _sig(5));

        bytes memory sig = _sig(5);
        verifier.sign(authorityKey, sig, _signed(registry.revocationText("lot-a.meter-12", bytes32(uint256(2)))));
        registry.revoke("lot-a.meter-12", bytes32(uint256(2)), sig);

        (PayeeRegistry.Status status,,,,) = registry.lookup("lot-a.meter-12");
        assertEq(uint8(status), uint8(PayeeRegistry.Status.Revoked));
        assertEq(uint8(registry.checkRevoke("lot-a.meter-12", bytes32(uint256(3)), sig)), uint8(PayeeRegistry.Status.Revoked));
    }

    function test_revoke_unknownTerminal() public {
        vm.expectRevert(PayeeRegistry.NotEndorsed.selector);
        registry.revoke("lot-a.meter-99", bytes32(uint256(2)), _sig(5));
    }

    // ---- payment ----

    function test_payEndorsed_forwardsValue() public {
        _endorse("lot-a.meter-12", payee, bytes32(uint256(1)));
        uint256 before = payee.balance;
        vm.deal(address(this), 1 ether);
        registry.payEndorsed{value: 0.25 ether}("lot-a.meter-12");
        assertEq(payee.balance - before, 0.25 ether);
        assertEq(address(registry).balance, 0);
    }

    function test_payEndorsed_refusesUnknownRevokedAndExpired() public {
        vm.deal(address(this), 1 ether);
        vm.expectRevert(PayeeRegistry.NotEndorsed.selector);
        registry.payEndorsed{value: 1}("lot-a.meter-12");

        _endorse("lot-a.meter-12", payee, bytes32(uint256(1)));
        bytes memory sig = _sig(5);
        verifier.sign(authorityKey, sig, _signed(registry.revocationText("lot-a.meter-12", bytes32(uint256(2)))));
        registry.revoke("lot-a.meter-12", bytes32(uint256(2)), sig);
        vm.expectRevert(PayeeRegistry.EndorsementRevoked.selector);
        registry.payEndorsed{value: 1}("lot-a.meter-12");

        _endorse("lot-b.meter-1", payee, bytes32(uint256(3)));
        vm.warp(block.timestamp + 366 days);
        vm.expectRevert(PayeeRegistry.EndorsementExpired.selector);
        registry.payEndorsed{value: 1}("lot-b.meter-1");
    }

    function test_payEndorsed_revertsWhenPayeeRefuses() public {
        address refusing = address(new Reverter());
        _endorse("lot-a.meter-12", refusing, bytes32(uint256(1)));
        vm.deal(address(this), 1 ether);
        vm.expectRevert(PayeeRegistry.PaymentFailed.selector);
        registry.payEndorsed{value: 1}("lot-a.meter-12");
    }

    function test_reEndorse_byAuthority_movesTerminal() public {
        _endorse("lot-a.meter-12", payee, bytes32(uint256(1)));
        _endorse("lot-a.meter-12", attacker, bytes32(uint256(2)));
        (, address to,,,) = registry.lookup("lot-a.meter-12");
        assertEq(to, attacker);
    }

    // ---- bech32 ----

    function test_toQor_matchesReferenceEncoder() public view {
        assertEq(registry.toQor(address(0)), "qor1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq8ghujl");
        assertEq(registry.toQor(address(type(uint160).max)), "qor1lllllllllllllllllllllllllllllllltekn44");
        assertEq(registry.toQor(payee), "qor1ma9er53g9l78kgpdvjay3fk5ug7vmyumvxe92k");
        assertEq(registry.toQor(authority), "qor17qr0djn7ee0lg88sffdzj2cygp2gttc6fpfhmk");
        assertEq(
            registry.toQor(0x0123456789abcDEF0123456789abCDef01234567), "qor1qy352euf40x77qfrg4ncn27dauqjx3t8adlqzu"
        );
        assertEq(
            registry.toQor(0x8000000000000000000000000000000000000001), "qor1sqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqpxwskfx"
        );
    }
}
