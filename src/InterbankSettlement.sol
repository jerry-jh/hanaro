// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {MockWholesaleCBDC} from "./MockWholesaleCBDC.sol";
import {MockDepositToken} from "./MockDepositToken.sol";
import "./Errors.sol";

/// @notice Mock for demonstration: payer-authorized atomic retail and wholesale settlement.
contract InterbankSettlement {
    MockWholesaleCBDC public immutable wholesale;
    address private immutable deployer;
    mapping(address => address) public tokenOf;
    event TokenRegistered(address indexed bank, address indexed token);
    event SettlementConfigured(address indexed wholesale);
    event InterbankSettled(
        address indexed payerBank, address indexed payeeBank, address payer, address payee, uint256 amount
    );
    event SameBankSettled(address indexed bank, address indexed payer, address indexed payee, uint256 amount);

    constructor(MockWholesaleCBDC wholesale_) {
        if (address(wholesale_) == address(0)) revert InvalidConfiguration();
        wholesale = wholesale_;
        deployer = msg.sender;
        emit SettlementConfigured(address(wholesale_));
    }

    function registerToken(MockDepositToken token) external {
        if (msg.sender != deployer) revert ForbiddenRole();
        address bank = token.bank();
        if (tokenOf[bank] != address(0)) revert AlreadyWired();
        if (!wholesale.banks(bank) || address(token.wholesale()) != address(wholesale)) {
            revert InvalidConfiguration();
        }
        tokenOf[bank] = address(token);
        emit TokenRegistered(bank, address(token));
    }

    function pay(MockDepositToken payerToken, MockDepositToken payeeToken, address payee, uint256 amount)
        external
    {
        address payerBank = payerToken.bank();
        address payeeBank = payeeToken.bank();
        if (tokenOf[payerBank] != address(payerToken) || tokenOf[payeeBank] != address(payeeToken)) {
            revert InvalidConfiguration();
        }
        if (amount == 0) revert InvalidAmount();
        if (payerBank == payeeBank) {
            payerToken.settlementTransfer(msg.sender, payee, amount);
            emit SameBankSettled(payerBank, msg.sender, payee, amount);
        } else {
            payerToken.settlementBurn(msg.sender, amount);
            wholesale.settle(payerBank, payeeBank, amount);
            payeeToken.settlementMint(payee, amount);
            emit InterbankSettled(payerBank, payeeBank, msg.sender, payee, amount);
        }
    }
}
