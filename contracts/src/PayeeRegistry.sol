// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

/// @title PayeeRegistry
/// @notice A city (the authority) endorses which account each payment terminal pays.
/// Every endorsement and revocation carries the authority's ML-DSA-87 signature, checked
/// on chain against the key QoreChain's PQC registry holds for the authority. A stolen or
/// quantum-broken secp256k1 key cannot add or redirect a single terminal.
/// @dev The authority signs `endorsementText(...)` or `revocationText(...)` with QoreChain
/// message signing v1: ML-DSA-87 over "qorechain-msg-v1|<chain id>|" followed by the text.
/// Anyone may relay a signed text; the signature, not msg.sender, is the authority. Each text
/// names the terminal's next revision, so it is valid once, and only against the state it shows.
/// Testnet only: the 0x0a01 and 0x0a02 precompiles are not active on mainnet, where every check fails closed.
contract PayeeRegistry {
    address internal constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    address internal constant PQC_KEY_STATUS = 0x0000000000000000000000000000000000000a02;

    uint8 internal constant ML_DSA_87 = 1;
    uint256 internal constant ML_DSA_87_PUBLIC_KEY_LENGTH = 2592;
    uint256 internal constant ML_DSA_87_SIGNATURE_LENGTH = 4627;
    uint256 internal constant MAX_MERCHANT_ID_LENGTH = 64;
    uint256 internal constant MAX_LABEL_LENGTH = 80;

    uint256 internal constant MAX_TERM = 730 days;

    enum Status {
        Ok,
        BadMerchantId,
        BadLabel,
        ZeroPayee,
        EndorsementExpired,
        ExpiryTooFar,
        NotEndorsed,
        EndorsementRevoked,
        PrecompileUnavailable,
        KeyNotRegistered,
        KeyNotProven,
        KeyChanged,
        BadPqcSignature
    }

    struct Endorsement {
        address payee;
        uint64 expiry;
        bool revoked;
        string label;
    }

    error BadMerchantId();
    error BadLabel();
    error ZeroPayee();
    error EndorsementExpired();
    error ExpiryTooFar();
    error NotEndorsed();
    error EndorsementRevoked();
    error PrecompileUnavailable();
    error KeyNotRegistered();
    error KeyNotProven();
    error KeyChanged();
    error BadPqcSignature();
    error PayeeChanged();
    error ZeroAmount();
    error PaymentFailed();

    event Endorsed(bytes32 indexed merchantKey, string merchantId, address indexed payee, string label, uint64 expiry, uint256 revision);
    event Revoked(bytes32 indexed merchantKey, string merchantId, address indexed payee, uint256 revision);
    event Paid(bytes32 indexed merchantKey, string merchantId, address indexed payee, address indexed payer, uint256 amount);

    address public immutable authority;
    bytes32 public immutable authorityKeyHash;
    string public chainId;

    mapping(bytes32 => Endorsement) internal endorsements;
    /// @notice Changes made to each terminal so far. Every signed text names the next revision,
    /// so a signature made against any earlier state of the terminal can never be relayed later.
    mapping(bytes32 => uint256) public revision;

    /// @param authority_ The authority's account (its qor1 and 0x forms are the same 20 bytes).
    /// @param authorityKeyHash_ keccak256 of the authority's registered ML-DSA-87 public key. The
    /// registry refuses any other key, so the authority cannot be swapped by changing registry state.
    /// A rotated key needs a new registry: authority and key are fixed for this deployment's life.
    /// @param chainId_ The Cosmos chain id the authority signs under, e.g. "qorechain-diana".
    constructor(address authority_, bytes32 authorityKeyHash_, string memory chainId_) {
        authority = authority_;
        authorityKeyHash = authorityKeyHash_;
        chainId = chainId_;
    }

    function endorse(
        string calldata merchantId,
        address payee,
        string calldata label,
        uint64 expiry,
        bytes calldata signature
    ) external {
        _require(checkEndorse(merchantId, payee, label, expiry, signature));
        bytes32 key = keccak256(bytes(merchantId));
        uint256 rev = ++revision[key];
        endorsements[key] = Endorsement(payee, expiry, false, label);
        emit Endorsed(key, merchantId, payee, label, expiry, rev);
    }

    function revoke(string calldata merchantId, bytes calldata signature) external {
        _require(checkRevoke(merchantId, signature));
        bytes32 key = keccak256(bytes(merchantId));
        uint256 rev = ++revision[key];
        endorsements[key].revoked = true;
        emit Revoked(key, merchantId, endorsements[key].payee, rev);
    }

    /// @notice Pays the endorsed payee of `merchantId`. Reverts if the terminal is unknown, revoked or
    /// expired, or if it no longer pays `expectedPayee`, the account the payer was shown.
    function payEndorsed(string calldata merchantId, address expectedPayee) external payable {
        if (msg.value == 0) revert ZeroAmount();
        bytes32 key = keccak256(bytes(merchantId));
        Endorsement storage e = endorsements[key];
        _require(_standing(e));
        address payee = e.payee;
        if (payee != expectedPayee) revert PayeeChanged();
        (bool ok,) = payee.call{value: msg.value}("");
        if (!ok) revert PaymentFailed();
        emit Paid(key, merchantId, payee, msg.sender, msg.value);
    }

    /// @notice What a payer's app reads after scanning a Placard code.
    function lookup(string calldata merchantId)
        external
        view
        returns (Status status, address payee, string memory payeeQor, string memory label, uint64 expiry)
    {
        Endorsement storage e = endorsements[keccak256(bytes(merchantId))];
        status = _standing(e);
        if (e.payee != address(0)) {
            payee = e.payee;
            payeeQor = toQor(e.payee);
            label = e.label;
            expiry = e.expiry;
        }
    }

    /// @notice Free dry run of `endorse`: the status it would end with.
    function checkEndorse(
        string calldata merchantId,
        address payee,
        string calldata label,
        uint64 expiry,
        bytes calldata signature
    ) public view returns (Status) {
        if (!_validMerchantId(merchantId)) return Status.BadMerchantId;
        if (!_validLabel(label)) return Status.BadLabel;
        if (payee == address(0)) return Status.ZeroPayee;
        if (expiry <= block.timestamp) return Status.EndorsementExpired;
        if (expiry > block.timestamp + MAX_TERM) return Status.ExpiryTooFar;
        return _verifyAuthority(bytes(endorsementText(merchantId, payee, label, expiry)), signature);
    }

    /// @notice Free dry run of `revoke`.
    function checkRevoke(string calldata merchantId, bytes calldata signature) public view returns (Status) {
        Endorsement storage e = endorsements[keccak256(bytes(merchantId))];
        if (e.payee == address(0)) return Status.NotEndorsed;
        if (e.revoked) return Status.EndorsementRevoked;
        return _verifyAuthority(bytes(revocationText(merchantId)), signature);
    }

    /// @notice The exact text the authority signs to endorse a payee, valid only against the
    /// terminal's current state. QoreX shows it verbatim. Refuses inputs that could fake a line.
    function endorsementText(string calldata merchantId, address payee, string calldata label, uint64 expiry)
        public
        view
        returns (string memory)
    {
        if (!_validMerchantId(merchantId)) revert BadMerchantId();
        if (!_validLabel(label)) revert BadLabel();
        address current = endorsements[keccak256(bytes(merchantId))].payee;
        return string.concat(
            _header("ENDORSE", merchantId),
            "payee_qor=", toQor(payee), "\n",
            "payee_evm=", _hex(abi.encodePacked(payee)), "\n",
            "replaces_qor=", current == address(0) ? "none" : toQor(current), "\n",
            "expires_utc=", _date(expiry), "\n",
            "expiry_unix=", _decimal(expiry), "\n",
            "label=", label
        );
    }

    /// @notice The exact text the authority signs to revoke a terminal's current payee.
    function revocationText(string calldata merchantId) public view returns (string memory) {
        if (!_validMerchantId(merchantId)) revert BadMerchantId();
        address payee = endorsements[keccak256(bytes(merchantId))].payee;
        if (payee == address(0)) revert NotEndorsed();
        return string.concat(
            _header("REVOKE", merchantId),
            "payee_qor=", toQor(payee), "\n",
            "payee_evm=", _hex(abi.encodePacked(payee))
        );
    }

    /// @notice Bech32 "qor" form of an address (the 0x0400 bech32 precompile is not active on diana).
    function toQor(address account) public pure returns (string memory) {
        bytes memory charset = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
        uint8[45] memory values;
        (values[0], values[1], values[2], values[3], values[4], values[5], values[6]) = (3, 3, 3, 0, 17, 15, 18);
        uint160 bits = uint160(account);
        for (uint256 i; i < 32; ++i) {
            values[7 + i] = uint8((bits >> (155 - 5 * i)) & 31);
        }
        uint256 checksum = 1;
        for (uint256 i; i < 45; ++i) {
            checksum = _polymodStep(checksum, values[i]);
        }
        checksum ^= 1;

        bytes memory out = new bytes(42);
        (out[0], out[1], out[2], out[3]) = ("q", "o", "r", "1");
        for (uint256 i; i < 32; ++i) {
            out[4 + i] = charset[values[7 + i]];
        }
        for (uint256 i; i < 6; ++i) {
            out[36 + i] = charset[(checksum >> (5 * (5 - i))) & 31];
        }
        return string(out);
    }

    function _header(string memory action, string calldata merchantId) internal view returns (string memory) {
        return string.concat(
            "Placard v1\n",
            "action=", action, "\n",
            "chain=", chainId, "\n",
            "evm_chain_id=", _decimal(block.chainid), "\n",
            "registry=", _hex(abi.encodePacked(address(this))), "\n",
            "merchant_id=", merchantId, "\n",
            "revision=", _decimal(revision[keccak256(bytes(merchantId))] + 1), "\n"
        );
    }

    function _verifyAuthority(bytes memory text, bytes calldata signature) internal view returns (Status) {
        (bool ok, bytes memory ret) = PQC_KEY_STATUS.staticcall(abi.encodeWithSignature("pqcKeyStatus(address)", authority));
        if (!ok || ret.length < 160) return Status.PrecompileUnavailable;
        (bool registered, uint8 algorithm, bytes memory publicKey, bool possessionProven) =
            abi.decode(ret, (bool, uint8, bytes, bool));
        if (!registered || algorithm != ML_DSA_87 || publicKey.length != ML_DSA_87_PUBLIC_KEY_LENGTH) {
            return Status.KeyNotRegistered;
        }
        if (!possessionProven) return Status.KeyNotProven;
        if (keccak256(publicKey) != authorityKeyHash) return Status.KeyChanged;
        if (signature.length != ML_DSA_87_SIGNATURE_LENGTH) return Status.BadPqcSignature;

        bytes memory message = abi.encodePacked("qorechain-msg-v1|", chainId, "|", text);
        (ok, ret) = PQC_VERIFY.staticcall(abi.encodeWithSignature("pqcVerify(bytes,bytes,bytes)", publicKey, signature, message));
        if (!ok || ret.length != 32) return Status.PrecompileUnavailable;
        return abi.decode(ret, (bool)) ? Status.Ok : Status.BadPqcSignature;
    }

    function _standing(Endorsement storage e) internal view returns (Status) {
        if (e.payee == address(0)) return Status.NotEndorsed;
        if (e.revoked) return Status.EndorsementRevoked;
        if (e.expiry <= block.timestamp) return Status.EndorsementExpired;
        return Status.Ok;
    }

    function _require(Status status) internal pure {
        if (status == Status.Ok) return;
        if (status == Status.BadMerchantId) revert BadMerchantId();
        if (status == Status.BadLabel) revert BadLabel();
        if (status == Status.ZeroPayee) revert ZeroPayee();
        if (status == Status.EndorsementExpired) revert EndorsementExpired();
        if (status == Status.ExpiryTooFar) revert ExpiryTooFar();
        if (status == Status.NotEndorsed) revert NotEndorsed();
        if (status == Status.EndorsementRevoked) revert EndorsementRevoked();
        if (status == Status.PrecompileUnavailable) revert PrecompileUnavailable();
        if (status == Status.KeyNotRegistered) revert KeyNotRegistered();
        if (status == Status.KeyNotProven) revert KeyNotProven();
        if (status == Status.KeyChanged) revert KeyChanged();
        revert BadPqcSignature();
    }

    /// @dev Lowercase letters, digits, '.', '_' and '-' only, so an id cannot smuggle a line into the signed text.
    function _validMerchantId(string calldata id) internal pure returns (bool) {
        bytes calldata b = bytes(id);
        if (b.length == 0 || b.length > MAX_MERCHANT_ID_LENGTH) return false;
        for (uint256 i; i < b.length; ++i) {
            bytes1 c = b[i];
            bool allowed = (c >= "a" && c <= "z") || (c >= "0" && c <= "9") || c == "." || c == "_" || c == "-";
            if (!allowed) return false;
        }
        return true;
    }

    /// @dev Printable ASCII without '|', '"' or '\', no leading or trailing space: what the clerk reads is what is signed.
    function _validLabel(string calldata label) internal pure returns (bool) {
        bytes calldata b = bytes(label);
        if (b.length == 0 || b.length > MAX_LABEL_LENGTH) return false;
        if (b[0] == " " || b[b.length - 1] == " ") return false;
        for (uint256 i; i < b.length; ++i) {
            bytes1 c = b[i];
            if (c < 0x20 || c > 0x7e || c == "|" || c == '"' || c == "\\") return false;
        }
        return true;
    }

    function _polymodStep(uint256 checksum, uint8 value) internal pure returns (uint256) {
        uint256 top = checksum >> 25;
        checksum = ((checksum & 0x1ffffff) << 5) ^ value;
        if (top & 1 != 0) checksum ^= 0x3b6a57b2;
        if (top & 2 != 0) checksum ^= 0x26508e6d;
        if (top & 4 != 0) checksum ^= 0x1ea119fa;
        if (top & 8 != 0) checksum ^= 0x3d4233dd;
        if (top & 16 != 0) checksum ^= 0x2a1462b3;
        return checksum;
    }

    function _hex(bytes memory data) internal pure returns (string memory) {
        bytes memory digits = "0123456789abcdef";
        bytes memory out = new bytes(2 + data.length * 2);
        (out[0], out[1]) = ("0", "x");
        for (uint256 i; i < data.length; ++i) {
            out[2 + 2 * i] = digits[uint8(data[i]) >> 4];
            out[3 + 2 * i] = digits[uint8(data[i]) & 15];
        }
        return string(out);
    }

    function _decimal(uint256 value) internal pure returns (string memory) {
        if (value == 0) return "0";
        uint256 length;
        for (uint256 v = value; v != 0; v /= 10) ++length;
        bytes memory out = new bytes(length);
        for (; value != 0; value /= 10) out[--length] = bytes1(uint8(48 + value % 10));
        return string(out);
    }

    /// @dev YYYY-MM-DD in UTC (days-to-civil, H. Hinnant), so a clerk reads the term, not a unix integer.
    function _date(uint256 timestamp) internal pure returns (string memory) {
        uint256 z = timestamp / 86400 + 719468;
        uint256 era = z / 146097;
        uint256 doe = z - era * 146097;
        uint256 yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
        uint256 doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        uint256 mp = (5 * doy + 2) / 153;
        uint256 day = doy - (153 * mp + 2) / 5 + 1;
        uint256 month = mp < 10 ? mp + 3 : mp - 9;
        uint256 year = yoe + era * 400 + (month <= 2 ? 1 : 0);
        return string.concat(_decimal(year), "-", _pad2(month), "-", _pad2(day));
    }

    function _pad2(uint256 value) internal pure returns (string memory) {
        return value < 10 ? string.concat("0", _decimal(value)) : _decimal(value);
    }
}
