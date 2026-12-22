// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "./Errors.sol";

interface IWholesaleSettlement {
    function wholesale() external view returns (address);
    function tokenOf(address bank) external view returns (address);
}

interface IBankToken {
    function bank() external view returns (address);
}

/// @notice Mock for demonstration: wholesale balances and permanent customer consent registry.
contract MockWholesaleCBDC is ERC20 {
    address public immutable centralBank;
    address private immutable deployer;
    address public settlement;
    mapping(address => bool) public banks;
    mapping(address => address) public applicationOf;
    mapping(address => address) public customerBank;
    event BankRegistered(address indexed bank);
    event WholesaleIssued(address indexed bank, uint256 amount);
    event CustomerApplied(address indexed bank, address indexed customer);
    event CustomerRegistered(address indexed bank, address indexed customer);
    event SettlementWired(address indexed settlement);
    event WholesaleConfigured(address indexed centralBank);

    constructor(address centralBank_) ERC20("Mock Wholesale CBDC", "MWC") {
        if (centralBank_ == address(0)) revert InvalidConfiguration();
        centralBank = centralBank_;
        deployer = msg.sender;
        emit WholesaleConfigured(centralBank_);
    }

    function decimals() public pure override returns (uint8) {
        return 0;
    }

    function registerBank(address bank) external {
        if (msg.sender != centralBank) revert ForbiddenRole();
        if (bank == address(0)) revert InvalidConfiguration();
        if (banks[bank]) revert AlreadyRegistered();
        banks[bank] = true;
        emit BankRegistered(bank);
    }

    function wireSettlement(address target) external {
        if (msg.sender != deployer) revert ForbiddenRole();
        if (settlement != address(0)) revert AlreadyWired();
        if (target.code.length == 0 || IWholesaleSettlement(target).wholesale() != address(this)) {
            revert InvalidConfiguration();
        }
        settlement = target;
        emit SettlementWired(target);
    }

    function issueWholesale(address bank, uint256 amount) external {
        if (msg.sender != centralBank || !banks[bank]) revert ForbiddenRole();
        if (amount == 0) revert InvalidAmount();
        _mint(bank, amount);
        emit WholesaleIssued(bank, amount);
    }

    function applyCustomer(address customer) external {
        address bank = _tokenBank();
        if (customerBank[customer] != address(0)) revert AlreadyRegistered();
        applicationOf[customer] = bank;
        emit CustomerApplied(bank, customer);
    }

    function registerCustomer(address customer) external {
        address bank = _tokenBank();
        if (customer == address(0)) revert InvalidConfiguration();
        if (customerBank[customer] != address(0)) revert AlreadyRegistered();
        if (applicationOf[customer] != bank) revert ApplicationMissing();
        customerBank[customer] = bank;
        emit CustomerRegistered(bank, customer);
    }

    function settle(address from, address to, uint256 amount) external {
        if (msg.sender != settlement) revert ForbiddenRole();
        if (!banks[from] || !banks[to]) revert ForbiddenRole();
        if (balanceOf(from) < amount) revert InsufficientWholesale();
        _transfer(from, to, amount);
    }

    function transfer(address, uint256) public pure override returns (bool) {
        revert ForbiddenRole();
    }

    function transferFrom(address, address, uint256) public pure override returns (bool) {
        revert ForbiddenRole();
    }

    function approve(address, uint256) public pure override returns (bool) {
        revert ForbiddenRole();
    }

    function _tokenBank() private view returns (address bank) {
        if (settlement == address(0) || msg.sender.code.length == 0) revert ForbiddenRole();
        bank = IBankToken(msg.sender).bank();
        if (!banks[bank] || IWholesaleSettlement(settlement).tokenOf(bank) != msg.sender) {
            revert ForbiddenRole();
        }
    }
}
