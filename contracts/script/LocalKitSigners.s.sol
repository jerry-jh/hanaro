// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script} from "forge-std/Script.sol";

abstract contract LocalKitSignerScript is Script {
    function _localKitSigners() internal view returns (uint256[] memory) {
        return vm.envOr("LOCAL_KIT_SIGNERS", ",", new uint256[](0));
    }

    function _rememberLocalKitSigners() internal {
        uint256[] memory signers = _localKitSigners();
        for (uint256 i; i < signers.length; ++i) {
            vm.rememberKey(signers[i]);
        }
    }
}

/// @notice Derives addresses and signs an unsigned transaction digest inside an offline Forge process.
contract LocalKitSigners is LocalKitSignerScript {
    error ExpectedOneSigner();

    function addresses() external view returns (address[] memory accounts) {
        uint256[] memory signers = _localKitSigners();
        accounts = new address[](signers.length);
        for (uint256 i; i < signers.length; ++i) {
            accounts[i] = vm.addr(signers[i]);
        }
    }

    function sign(bytes32 digest) external view returns (uint8 v, bytes32 r, bytes32 s) {
        uint256[] memory signers = _localKitSigners();
        if (signers.length != 1) revert ExpectedOneSigner();
        return vm.sign(signers[0], digest);
    }
}
