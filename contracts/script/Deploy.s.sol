// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {PayeeRegistry} from "../src/PayeeRegistry.sol";

contract Deploy is Script {
    function run() external returns (PayeeRegistry registry) {
        address authority = vm.envAddress("PLACARD_AUTHORITY");
        bytes32 keyHash = vm.envBytes32("PLACARD_AUTHORITY_KEY_HASH");
        vm.startBroadcast();
        registry = new PayeeRegistry(authority, keyHash, "qorechain-diana");
        vm.stopBroadcast();
        console.log("PayeeRegistry", address(registry));
    }
}
