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
    uint8 public mode; // 0 normal, 1 revert, 2 short return

    function set(bool registered_, uint8 algorithm_, bytes calldata publicKey_, bool proven_) external {
        (registered, algorithm, publicKey, proven) = (registered_, algorithm_, publicKey_, proven_);
    }

    function setMode(uint8 mode_) external {
        mode = mode_;
    }

    function pqcKeyStatus(address) external view returns (bytes memory) {
        require(mode != 1);
        bytes memory out = mode == 2 ? new bytes(128) : abi.encode(registered, algorithm, publicKey, proven);
        assembly {
            return(add(out, 32), mload(out))
        }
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
    string constant ID = "lot-a.meter-12";
    string constant LABEL = "Lot A meter 12";

    address authority = 0xf006F6cA7eCE5Ff41Cf04a5A292b04405485aF1A;
    address payee = 0xDF4b91d2282FfC7b202D64BA48a6D4E23ccD939B;
    address other = 0xac43320d41f248b82550608Fd36726744b783Ff6;
    address attacker = address(0xBAD);

    bytes authorityKey = _filled(2592, 0x11);
    bytes otherKey = _filled(2592, 0x22);

    PayeeRegistry registry;
    MockKeyStatus keyStatus;
    MockVerify verifier;
    uint8 seed;

    event Endorsed(bytes32 indexed merchantKey, string merchantId, address indexed payee, string label, uint64 expiry, uint256 revision);
    event Revoked(bytes32 indexed merchantKey, string merchantId, address indexed payee, uint256 revision);
    event Paid(bytes32 indexed merchantKey, string merchantId, address indexed payee, address indexed payer, uint256 amount);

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

    function _signed(string memory text) internal pure returns (bytes memory) {
        return abi.encodePacked("qorechain-msg-v1|", CHAIN, "|", text);
    }

    /// The authority signs `text` with its key; each call yields a distinct signature.
    function _sign(string memory text) internal returns (bytes memory sig) {
        sig = _filled(4627, ++seed);
        verifier.sign(authorityKey, sig, _signed(text));
    }

    function _signEndorse(string memory id, address to, string memory label, uint64 expiry) internal returns (bytes memory) {
        return _sign(registry.endorsementText(id, to, label, expiry));
    }

    function _signRevoke(string memory id) internal returns (bytes memory) {
        return _sign(registry.revocationText(id));
    }

    function _year() internal view returns (uint64) {
        return uint64(block.timestamp + 365 days);
    }

    function _endorse(string memory id, address to) internal {
        bytes memory sig = _signEndorse(id, to, LABEL, _year());
        registry.endorse(id, to, LABEL, _year(), sig);
    }

    function _revoke(string memory id) internal {
        bytes memory sig = _signRevoke(id);
        registry.revoke(id, sig);
    }

    function _status(PayeeRegistry.Status s) internal pure returns (uint8) {
        return uint8(s);
    }

    // ---- endorsement ----

    function test_endorse_storesPayee_andAnyoneCanRelay() public {
        uint64 expiry = uint64(block.timestamp + 30 days);
        bytes memory sig = _signEndorse(ID, payee, LABEL, expiry);
        vm.expectEmit(address(registry));
        emit Endorsed(keccak256(bytes(ID)), ID, payee, LABEL, expiry, 1);
        vm.prank(attacker);
        registry.endorse(ID, payee, LABEL, expiry, sig);

        (PayeeRegistry.Status status, address to, string memory qor, string memory label, uint64 exp) = registry.lookup(ID);
        assertEq(_status(status), _status(PayeeRegistry.Status.Ok));
        assertEq(to, payee);
        assertEq(qor, "qor1ma9er53g9l78kgpdvjay3fk5ug7vmyumvxe92k");
        assertEq(label, LABEL);
        assertEq(exp, expiry);
        assertEq(registry.revision(keccak256(bytes(ID))), 1);
    }

    function test_endorsementText_isExactAndBindsEveryField() public {
        string memory head = string.concat(
            "Placard v1\n",
            "action=ENDORSE\n",
            "chain=qorechain-diana\n",
            "evm_chain_id=", vm.toString(block.chainid), "\n",
            "registry=", vm.toLowercase(vm.toString(address(registry))), "\n",
            "merchant_id=lot-a.meter-12\n"
        );
        assertEq(
            registry.endorsementText(ID, payee, LABEL, 1_830_297_600),
            string.concat(
                head,
                "revision=1\n",
                "payee_qor=qor1ma9er53g9l78kgpdvjay3fk5ug7vmyumvxe92k\n",
                "payee_evm=0xdf4b91d2282ffc7b202d64ba48a6d4e23ccd939b\n",
                "replaces_qor=none\n",
                "expires_utc=2028-01-01\n",
                "expiry_unix=1830297600\n",
                "label=Lot A meter 12"
            )
        );

        _endorse(ID, payee);
        assertEq(
            registry.endorsementText(ID, other, LABEL, 1_830_297_600),
            string.concat(
                head,
                "revision=2\n",
                "payee_qor=", registry.toQor(other), "\n",
                "payee_evm=0xac43320d41f248b82550608fd36726744b783ff6\n",
                "replaces_qor=qor1ma9er53g9l78kgpdvjay3fk5ug7vmyumvxe92k\n",
                "expires_utc=2028-01-01\n",
                "expiry_unix=1830297600\n",
                "label=Lot A meter 12"
            )
        );
    }

    function test_revocationText_isExactAndNamesCurrentPayee() public {
        _endorse(ID, payee);
        assertEq(
            registry.revocationText(ID),
            string.concat(
                "Placard v1\n",
                "action=REVOKE\n",
                "chain=qorechain-diana\n",
                "evm_chain_id=", vm.toString(block.chainid), "\n",
                "registry=", vm.toLowercase(vm.toString(address(registry))), "\n",
                "merchant_id=lot-a.meter-12\n",
                "revision=2\n",
                "payee_qor=qor1ma9er53g9l78kgpdvjay3fk5ug7vmyumvxe92k\n",
                "payee_evm=0xdf4b91d2282ffc7b202d64ba48a6d4e23ccd939b"
            )
        );
    }

    function test_textViews_refuseInputsThatCouldFakeALine() public {
        vm.expectRevert(PayeeRegistry.BadMerchantId.selector);
        registry.endorsementText("x\npayee_qor=qor1evil", payee, LABEL, _year());
        vm.expectRevert(PayeeRegistry.BadLabel.selector);
        registry.endorsementText(ID, payee, "Lot A\npayee_qor=qor1evil", _year());
        vm.expectRevert(PayeeRegistry.NotEndorsed.selector);
        registry.revocationText(ID);
    }

    function test_refuses_forgedSignature() public {
        vm.expectRevert(PayeeRegistry.BadPqcSignature.selector);
        registry.endorse(ID, attacker, LABEL, _year(), _filled(4627, 0xEE));
    }

    function test_refuses_signatureMovedToAnotherPayee() public {
        bytes memory sig = _signEndorse(ID, payee, LABEL, _year());
        vm.expectRevert(PayeeRegistry.BadPqcSignature.selector);
        registry.endorse(ID, attacker, LABEL, _year(), sig);
    }

    function test_refuses_signatureMovedToAnotherTerminal_label_or_expiry() public {
        uint64 expiry = _year();
        bytes memory sig = _signEndorse(ID, payee, LABEL, expiry);
        assertEq(_status(registry.checkEndorse("lot-a.meter-13", payee, LABEL, expiry, sig)), _status(PayeeRegistry.Status.BadPqcSignature));
        assertEq(_status(registry.checkEndorse(ID, payee, "Lot B meter 12", expiry, sig)), _status(PayeeRegistry.Status.BadPqcSignature));
        assertEq(_status(registry.checkEndorse(ID, payee, LABEL, expiry + 1, sig)), _status(PayeeRegistry.Status.BadPqcSignature));
        assertEq(_status(registry.checkEndorse(ID, payee, LABEL, expiry, sig)), _status(PayeeRegistry.Status.Ok));
    }

    function test_refuses_signatureForAnotherRegistry() public {
        PayeeRegistry second = new PayeeRegistry(authority, keccak256(authorityKey), CHAIN);
        bytes memory sig = _signEndorse(ID, payee, LABEL, _year());
        vm.expectRevert(PayeeRegistry.BadPqcSignature.selector);
        second.endorse(ID, payee, LABEL, _year(), sig);
    }

    function test_refuses_signatureForAnotherChainId() public {
        PayeeRegistry mainnetText = new PayeeRegistry(authority, keccak256(authorityKey), "qorechain-vladi");
        bytes memory sig = _sign(mainnetText.endorsementText(ID, payee, LABEL, _year()));
        vm.expectRevert(PayeeRegistry.BadPqcSignature.selector);
        mainnetText.endorse(ID, payee, LABEL, _year(), sig);
    }

    function test_refuses_signatureWithoutDomainPrefix() public {
        bytes memory sig = _filled(4627, 0x77);
        verifier.sign(authorityKey, sig, bytes(registry.endorsementText(ID, payee, LABEL, _year())));
        vm.expectRevert(PayeeRegistry.BadPqcSignature.selector);
        registry.endorse(ID, payee, LABEL, _year(), sig);
    }

    function test_refuses_replay() public {
        bytes memory sig = _signEndorse(ID, payee, LABEL, _year());
        registry.endorse(ID, payee, LABEL, _year(), sig);
        vm.expectRevert(PayeeRegistry.BadPqcSignature.selector);
        registry.endorse(ID, payee, LABEL, _year(), sig);
    }

    function test_refuses_wrongLengthSignature() public {
        vm.expectRevert(PayeeRegistry.BadPqcSignature.selector);
        registry.endorse(ID, payee, LABEL, _year(), new bytes(4626));
    }

    function test_refuses_expiredFarFutureAndZeroPayee() public {
        bytes memory sig = _filled(4627, 1);
        vm.expectRevert(PayeeRegistry.EndorsementExpired.selector);
        registry.endorse(ID, payee, LABEL, uint64(block.timestamp), sig);
        vm.expectRevert(PayeeRegistry.ExpiryTooFar.selector);
        registry.endorse(ID, payee, LABEL, uint64(block.timestamp + 731 days), sig);
        vm.expectRevert(PayeeRegistry.ZeroPayee.selector);
        registry.endorse(ID, address(0), LABEL, _year(), sig);
    }

    // ---- stale signatures: authorization, not just signatures ----

    function test_staleEndorsement_cannotUndoRevocation() public {
        bytes memory first = _signEndorse(ID, payee, LABEL, _year());
        bytes memory retry = _signEndorse(ID, payee, LABEL, _year());
        registry.endorse(ID, payee, LABEL, _year(), first);
        _revoke(ID);
        vm.expectRevert(PayeeRegistry.BadPqcSignature.selector);
        registry.endorse(ID, payee, LABEL, _year(), retry);
        (PayeeRegistry.Status status,,,,) = registry.lookup(ID);
        assertEq(_status(status), _status(PayeeRegistry.Status.EndorsementRevoked));
    }

    function test_supersededEndorsement_cannotBeRelayedLater() public {
        bytes memory wrong = _signEndorse(ID, attacker, LABEL, _year());
        bytes memory right = _signEndorse(ID, payee, LABEL, _year());
        registry.endorse(ID, payee, LABEL, _year(), right);
        vm.expectRevert(PayeeRegistry.BadPqcSignature.selector);
        registry.endorse(ID, attacker, LABEL, _year(), wrong);
    }

    function test_oldRevocation_cannotKillAFreshEndorsement() public {
        _endorse(ID, payee);
        bytes memory oldRevoke = _signRevoke(ID);
        _endorse(ID, payee);
        vm.expectRevert(PayeeRegistry.BadPqcSignature.selector);
        registry.revoke(ID, oldRevoke);
    }

    function test_reEndorse_afterRevocation_needsAFreshSignature() public {
        _endorse(ID, payee);
        _revoke(ID);
        _endorse(ID, payee);
        (PayeeRegistry.Status status,,,,) = registry.lookup(ID);
        assertEq(_status(status), _status(PayeeRegistry.Status.Ok));
        assertEq(registry.revision(keccak256(bytes(ID))), 3);
    }

    function test_terminalsDoNotShareReplayState() public {
        _endorse("lot-a.meter-1", payee);
        bytes memory sig = _signEndorse("lot-a.meter-2", payee, LABEL, _year());
        registry.endorse("lot-a.meter-2", payee, LABEL, _year(), sig);
    }

    // ---- the authority's key ----

    function test_refuses_rotatedAuthorityKey() public {
        keyStatus.set(true, 1, otherKey, true);
        bytes memory sig = _filled(4627, 0x55);
        verifier.sign(otherKey, sig, _signed(registry.endorsementText(ID, attacker, LABEL, _year())));
        vm.expectRevert(PayeeRegistry.KeyChanged.selector);
        registry.endorse(ID, attacker, LABEL, _year(), sig);
    }

    function test_refuses_unprovenOrUnregisteredKey() public {
        bytes memory sig = _signEndorse(ID, payee, LABEL, _year());

        keyStatus.set(true, 1, authorityKey, false);
        vm.expectRevert(PayeeRegistry.KeyNotProven.selector);
        registry.endorse(ID, payee, LABEL, _year(), sig);

        keyStatus.set(false, 0, "", false);
        vm.expectRevert(PayeeRegistry.KeyNotRegistered.selector);
        registry.endorse(ID, payee, LABEL, _year(), sig);

        keyStatus.set(true, 2, authorityKey, true);
        vm.expectRevert(PayeeRegistry.KeyNotRegistered.selector);
        registry.endorse(ID, payee, LABEL, _year(), sig);
    }

    function test_failsClosed_whenPrecompileRevertsShortOrMissing() public {
        bytes memory sig = _signEndorse(ID, payee, LABEL, _year());

        keyStatus.setMode(1);
        vm.expectRevert(PayeeRegistry.PrecompileUnavailable.selector);
        registry.endorse(ID, payee, LABEL, _year(), sig);

        keyStatus.setMode(2);
        vm.expectRevert(PayeeRegistry.PrecompileUnavailable.selector);
        registry.endorse(ID, payee, LABEL, _year(), sig);

        keyStatus.setMode(0);
        vm.etch(VERIFY, "");
        vm.expectRevert(PayeeRegistry.PrecompileUnavailable.selector);
        registry.endorse(ID, payee, LABEL, _year(), sig);

        vm.etch(KEY_STATUS, "");
        vm.expectRevert(PayeeRegistry.PrecompileUnavailable.selector);
        registry.endorse(ID, payee, LABEL, _year(), sig);
    }

    // ---- input rules ----

    function test_refuses_lineInjectionInLabel() public view {
        string[6] memory bad = ["Lot A\npayee_qor=qor1attacker", "Lot A|x", "Lot \"A\"", "Lot\\A", " Lot A", "Lot A "];
        for (uint256 i; i < bad.length; ++i) {
            assertEq(_status(registry.checkEndorse(ID, payee, bad[i], _year(), "")), _status(PayeeRegistry.Status.BadLabel));
        }
        assertEq(_status(registry.checkEndorse(ID, payee, "", _year(), "")), _status(PayeeRegistry.Status.BadLabel));
        assertEq(_status(registry.checkEndorse(ID, payee, string(_filled(81, 0x41)), _year(), "")), _status(PayeeRegistry.Status.BadLabel));
    }

    function test_refuses_badMerchantIds() public view {
        string[5] memory bad = ["", "Lot-A", "lot a", "lot\nmerchant_id=x", "lot/a"];
        for (uint256 i; i < bad.length; ++i) {
            assertEq(_status(registry.checkEndorse(bad[i], payee, LABEL, _year(), "")), _status(PayeeRegistry.Status.BadMerchantId));
        }
        assertEq(
            _status(registry.checkEndorse(string(_filled(65, 0x61)), payee, LABEL, _year(), "")),
            _status(PayeeRegistry.Status.BadMerchantId)
        );
    }

    // ---- revocation ----

    function test_revoke_needsAuthoritySignature() public {
        _endorse(ID, payee);
        vm.expectRevert(PayeeRegistry.BadPqcSignature.selector);
        registry.revoke(ID, _filled(4627, 0xEE));

        bytes memory sig = _signRevoke(ID);
        vm.expectEmit(address(registry));
        emit Revoked(keccak256(bytes(ID)), ID, payee, 2);
        registry.revoke(ID, sig);

        (PayeeRegistry.Status status,,,,) = registry.lookup(ID);
        assertEq(_status(status), _status(PayeeRegistry.Status.EndorsementRevoked));
        assertEq(_status(registry.checkRevoke(ID, sig)), _status(PayeeRegistry.Status.EndorsementRevoked));
    }

    function test_revoke_unknownTerminal() public {
        vm.expectRevert(PayeeRegistry.NotEndorsed.selector);
        registry.revoke("lot-a.meter-99", _filled(4627, 5));
    }

    // ---- payment ----

    function test_payEndorsed_forwardsValue() public {
        _endorse(ID, payee);
        uint256 before = payee.balance;
        vm.deal(address(this), 1 ether);
        vm.expectEmit(address(registry));
        emit Paid(keccak256(bytes(ID)), ID, payee, address(this), 0.25 ether);
        registry.payEndorsed{value: 0.25 ether}(ID, payee);
        assertEq(payee.balance - before, 0.25 ether);
        assertEq(address(registry).balance, 0);
    }

    function test_payEndorsed_refusesWhenPayeeChangedSincePayerLooked() public {
        _endorse(ID, payee);
        _endorse(ID, other);
        vm.deal(address(this), 1 ether);
        vm.expectRevert(PayeeRegistry.PayeeChanged.selector);
        registry.payEndorsed{value: 1}(ID, payee);
    }

    function test_payEndorsed_refusesUnknownRevokedExpiredAndZero() public {
        vm.deal(address(this), 1 ether);
        vm.expectRevert(PayeeRegistry.NotEndorsed.selector);
        registry.payEndorsed{value: 1}(ID, payee);

        _endorse(ID, payee);
        vm.expectRevert(PayeeRegistry.ZeroAmount.selector);
        registry.payEndorsed{value: 0}(ID, payee);

        _revoke(ID);
        vm.expectRevert(PayeeRegistry.EndorsementRevoked.selector);
        registry.payEndorsed{value: 1}(ID, payee);

        _endorse("lot-b.meter-1", payee);
        vm.warp(block.timestamp + 366 days);
        vm.expectRevert(PayeeRegistry.EndorsementExpired.selector);
        registry.payEndorsed{value: 1}("lot-b.meter-1", payee);
    }

    function test_payEndorsed_revertsWhenPayeeRefuses() public {
        address refusing = address(new Reverter());
        _endorse(ID, refusing);
        vm.deal(address(this), 1 ether);
        vm.expectRevert(PayeeRegistry.PaymentFailed.selector);
        registry.payEndorsed{value: 1}(ID, refusing);
    }

    // ---- encoders ----

    function test_toQor_matchesReferenceEncoder() public view {
        assertEq(registry.toQor(address(0)), "qor1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq8ghujl");
        assertEq(registry.toQor(address(type(uint160).max)), "qor1lllllllllllllllllllllllllllllllltekn44");
        assertEq(registry.toQor(payee), "qor1ma9er53g9l78kgpdvjay3fk5ug7vmyumvxe92k");
        assertEq(registry.toQor(authority), "qor17qr0djn7ee0lg88sffdzj2cygp2gttc6fpfhmk");
        assertEq(registry.toQor(0x0123456789abcDEF0123456789abCDef01234567), "qor1qy352euf40x77qfrg4ncn27dauqjx3t8adlqzu");
        assertEq(registry.toQor(0x8000000000000000000000000000000000000001), "qor1sqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqpxwskfx");
    }

    function test_expiresUtc_handlesLeapYearsAndMonthEnds() public view {
        string[4] memory expected = ["2028-02-29", "2028-03-01", "2027-12-31", "2028-01-01"];
        uint64[4] memory at = [uint64(1_835_395_200), 1_835_481_600, 1_830_211_200, 1_830_297_600];
        for (uint256 i; i < 4; ++i) {
            string memory text = registry.endorsementText(ID, payee, LABEL, at[i]);
            assertTrue(vm.contains(text, string.concat("expires_utc=", expected[i], "\n")), expected[i]);
        }
    }
}
