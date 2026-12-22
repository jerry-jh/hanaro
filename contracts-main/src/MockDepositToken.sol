// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {MockWholesaleCBDC, IWholesaleSettlement} from "./MockWholesaleCBDC.sol";
import "./Errors.sol";

interface ISettlementDeposit {
    function consumeSettlement(bytes32 id, uint256 amount) external returns (uint256);
}

/// @notice Mock for demonstration: one bank's recorded deposits and restricted deposit tokens.
contract MockDepositToken is ERC20 {
    address public immutable bank;
    MockWholesaleCBDC public immutable wholesale;
    address private immutable deployer;
    address public settlement;
    mapping(address => uint256) public depositBalance;
    mapping(bytes32 => bool) public depositRecorded;
    mapping(address => bool) public settlementOnly;
    mapping(address => address) public voucherFunder;
    uint256 public cumulativeConverted;
    uint256 public cumulativeRedeemed;
    uint256 public cumulativeSent;
    uint256 public cumulativeReceived;
    event TokenConfigured(address indexed bank, address indexed wholesale);
    event SettlementWired(address indexed settlement);
    event VaultApplied(address indexed vault);
    event VoucherCustodyApplied(address indexed issuer, address indexed funder);
    event DepositRecorded(address indexed customer, bytes32 indexed referenceId, uint256 amount);
    event DepositIssued(address indexed bank, address indexed customer, uint256 amount);
    event DepositRedeemed(address indexed bank, address indexed customer, uint256 amount);
    event InterbankSent(address indexed customer, uint256 amount);
    event InterbankReceived(address indexed customer, uint256 amount);

    constructor(address bank_, MockWholesaleCBDC wholesale_) ERC20("Mock Bank Deposit", "MBD") {
        if (!wholesale_.banks(bank_)) revert InvalidConfiguration();
        bank = bank_;
        wholesale = wholesale_;
        deployer = msg.sender;
        emit TokenConfigured(bank_, address(wholesale_));
    }

    function decimals() public pure override returns (uint8) {
        return 0;
    }

    function registered(address customer) public view returns (bool) {
        return wholesale.customerBank(customer) == bank;
    }

    function applyToBank() external {
        wholesale.applyCustomer(msg.sender);
    }

    function applyAsVault() external {
        if (settlementOnly[msg.sender]) revert AlreadyRegistered();
        wholesale.applyCustomer(msg.sender);
        settlementOnly[msg.sender] = true;
        emit VaultApplied(msg.sender);
    }

    /// @notice Opt into permanent custody funded only by the issuer spending the district's exact allowance.
    function applyAsVoucherIssuer(address funder) external {
        if (funder == address(0) || settlementOnly[msg.sender]) revert InvalidConfiguration();
        if (voucherFunder[msg.sender] != address(0)) revert AlreadyRegistered();
        wholesale.applyCustomer(msg.sender);
        voucherFunder[msg.sender] = funder;
        emit VoucherCustodyApplied(msg.sender, funder);
    }

    function registerCustomer(address customer) external {
        _bank();
        wholesale.registerCustomer(customer);
    }

    function wireSettlement(address target) external {
        if (msg.sender != deployer) revert ForbiddenRole();
        if (settlement != address(0)) revert AlreadyWired();
        if (
            target.code.length == 0 || IWholesaleSettlement(target).wholesale() != address(wholesale)
                || IWholesaleSettlement(target).tokenOf(bank) != address(this)
        ) revert InvalidConfiguration();
        settlement = target;
        emit SettlementWired(target);
    }

    function recordDeposit(address customer, bytes32 referenceId, uint256 amount) external {
        _bank();
        if (settlementOnly[customer]) revert ForbiddenRole();
        _record(customer, referenceId, amount);
    }

    function issue(address customer, uint256 amount) external {
        _bank();
        if (settlementOnly[customer]) revert ForbiddenRole();
        _issue(customer, amount);
    }

    function convertSettlement(address vault, bytes32 id, uint256 amount) external {
        _bank();
        _customer(vault);
        if (!settlementOnly[vault]) revert ForbiddenRole();
        uint256 share = ISettlementDeposit(vault).consumeSettlement(id, amount);
        if (share != amount) revert SettlementAmountMismatch();
        _record(vault, id, amount);
        _issue(vault, amount);
    }

    function redeem(uint256 amount) external {
        _customer(msg.sender);
        if (amount == 0) revert InvalidAmount();
        if (balanceOf(msg.sender) < amount) revert InsufficientBalance();
        _burn(msg.sender, amount);
        depositBalance[msg.sender] += amount;
        cumulativeRedeemed += amount;
        emit DepositRedeemed(bank, msg.sender, amount);
    }

    function settlementTransfer(address payer, address payee, uint256 amount) external {
        _settlement();
        _transfer(payer, payee, amount);
    }

    function settlementBurn(address payer, uint256 amount) external {
        _settlement();
        _customer(payer);
        if (balanceOf(payer) < amount) revert InsufficientBalance();
        _burn(payer, amount);
        cumulativeSent += amount;
        emit InterbankSent(payer, amount);
    }

    function settlementMint(address payee, uint256 amount) external {
        _settlement();
        _customer(payee);
        _mint(payee, amount);
        cumulativeReceived += amount;
        emit InterbankReceived(payee, amount);
    }

    function _record(address customer, bytes32 referenceId, uint256 amount) private {
        _customer(customer);
        if (depositRecorded[referenceId]) revert DuplicateDeposit();
        if (amount == 0) revert InvalidAmount();
        depositRecorded[referenceId] = true;
        depositBalance[customer] += amount;
        emit DepositRecorded(customer, referenceId, amount);
    }

    function _issue(address customer, uint256 amount) private {
        _customer(customer);
        if (amount == 0) revert InvalidAmount();
        if (depositBalance[customer] < amount) revert DepositMissing();
        depositBalance[customer] -= amount;
        cumulativeConverted += amount;
        _mint(customer, amount);
        emit DepositIssued(bank, customer, amount);
    }

    function _bank() private view {
        if (msg.sender != bank) revert ForbiddenRole();
    }

    function _settlement() private view {
        if (msg.sender != settlement) revert ForbiddenRole();
    }

    function _customer(address customer) private view {
        if (customer == address(0) || !registered(customer)) revert NotRegisteredCustomer();
    }

    function _update(address from, address to, uint256 amount) internal override {
        address funder = voucherFunder[to];
        if (funder != address(0) && (from != funder || msg.sender != to)) revert ForbiddenRole();
        if (from != address(0)) {
            _customer(from);
            if (balanceOf(from) < amount) revert InsufficientBalance();
        }
        if (to != address(0)) _customer(to);
        super._update(from, to, amount);
    }
}
