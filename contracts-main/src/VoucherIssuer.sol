// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {VoucherClaims} from "./VoucherClaims.sol";
import {IVoucherBuilding} from "./VoucherPrograms.sol";
import {MockDepositToken} from "./MockDepositToken.sol";
import {BuildingGovernance} from "./BuildingGovernance.sol";
import "./Errors.sol";

/// @notice Mock for demonstration: funded public vouchers remain conditional until final-recipient payment.
contract VoucherIssuer is VoucherClaims {
    using SafeERC20 for IERC20;
    mapping(uint8 => uint256) public cumulativeBudgetReturned;
    event VaultWired(address indexed vault);
    event BudgetFunded(uint8 indexed program, address indexed district, uint256 amount);
    event BudgetReturned(uint8 indexed program, address indexed returnWallet, uint256 amount);
    event VoucherSpent(
        address indexed building,
        address indexed recipient,
        bytes32 indexed purpose,
        bytes32 scope,
        uint256 operatingAmount,
        uint256 incentiveAmount
    );
    event VoucherReturned(
        address indexed building, uint8 indexed program, address indexed returnWallet, uint256 amount
    );

    constructor(Config memory config, ProgramInput memory operating, ProgramInput memory incentive)
        VoucherClaims(config, operating, incentive)
    {}

    function wireVault(address vault) external {
        if (msg.sender != deployer) revert ForbiddenRole();
        if (registeredVault[vault]) revert AlreadyWired();
        if (
            vault.code.length == 0 || enrollment[vault].enrolled
                || application[vault] != BuildingGovernance.SupportMode.None
        ) {
            revert InvalidConfiguration();
        }
        IVoucherBuilding building = IVoucherBuilding(vault);
        MockDepositToken buildingToken = building.token();
        if (
            address(buildingToken).code.length == 0
                || address(buildingToken.wholesale()) != address(token.wholesale())
                || address(building.clock()) != address(clock)
                || address(building.settlement()) != address(settlement) || building.platform() != platform
        ) revert InvalidConfiguration();
        BuildingGovernance governance = building.governance();
        if (
            governance.vault() != vault || address(governance.clock()) != address(clock)
                || bank == governance.representative() || governance.owners(bank)
                || district == building.bank()
        ) revert InvalidConfiguration();
        registeredVault[vault] = true;
        emit VaultWired(vault);
    }

    /// @notice An exact, one-use allowance authorizes only this district-sent budget funding.
    function fundBudget(uint8 program, uint256 amount) external {
        if (msg.sender != district) revert ForbiddenRole();
        _program(program);
        if (amount == 0) revert InvalidAmount();
        if (!token.registered(returnWallet)) revert NotRegisteredCustomer();
        if (amount == type(uint256).max || token.allowance(district, address(this)) != amount) {
            revert ExactAllowanceRequired();
        }
        budget[program] += amount;
        IERC20(address(token)).safeTransferFrom(district, address(this), amount);
        emit BudgetFunded(program, district, amount);
    }

    function precheckSpend(address building, bytes32 scope, uint256 amount, address recipient)
        public
        view
        returns (bytes4)
    {
        if (!registeredVault[building] || IVoucherBuilding(building).voucherIssuer() != address(this)) {
            return ForbiddenRole.selector;
        }
        if (amount == 0) return InvalidAmount.selector;
        bool allowed;
        bool live;
        uint256 available;
        uint256 incompatibleAvailable;
        for (uint8 id; id < 2; ++id) {
            bool eligible = allowedScope[id][scope];
            allowed = allowed || eligible;
            if (clock.timestamp() > programs[id].expiry) continue;
            if (eligible) {
                live = true;
                available += voucherBalance[building][id];
            } else {
                incompatibleAvailable += voucherBalance[building][id];
            }
        }
        if (!allowed) return ScopeNotAllowed.selector;
        if (!live) return VoucherExpired.selector;
        if (available == 0 && amount <= incompatibleAvailable) return ScopeNotAllowed.selector;
        if (amount > available) return InsufficientVoucherBalance.selector;
        address payeeBank = token.wholesale().customerBank(recipient);
        if (payeeBank == address(0)) return NotRegisteredCustomer.selector;
        if (amount > token.balanceOf(address(this))) return InsufficientBalance.selector;
        if (payeeBank != bank && amount > token.wholesale().balanceOf(bank)) {
            return InsufficientWholesale.selector;
        }
        if (MockDepositToken(settlement.tokenOf(payeeBank)).settlement() != address(settlement)) {
            return ForbiddenRole.selector;
        }
        if (MockDepositToken(settlement.tokenOf(payeeBank)).voucherFunder(recipient) != address(0)) {
            return ForbiddenRole.selector;
        }
        return bytes4(0);
    }

    /// @notice Only a wired, resident-governed vault can spend its own vouchers.
    function spend(address recipient, bytes32 purpose, uint256 amount) external {
        if (!registeredVault[msg.sender]) revert ForbiddenRole();
        (,, bytes32 scope) = IVoucherBuilding(msg.sender).governance().rule(purpose);
        _refuse(precheckSpend(msg.sender, scope, amount, recipient));
        uint256 left = amount;
        uint256 operatingAmount;
        for (uint8 id; id < 2; ++id) {
            if (!allowedScope[id][scope] || clock.timestamp() > programs[id].expiry) continue;
            uint256 draw = left < voucherBalance[msg.sender][id] ? left : voucherBalance[msg.sender][id];
            voucherBalance[msg.sender][id] -= draw;
            outstanding[id] -= draw;
            cumulativeSpent[id] += draw;
            left -= draw;
            if (id == 0) operatingAmount = draw;
        }
        address payeeBank = token.wholesale().customerBank(recipient);
        settlement.pay(token, MockDepositToken(settlement.tokenOf(payeeBank)), recipient, amount);
        emit VoucherSpent(msg.sender, recipient, purpose, scope, operatingAmount, amount - operatingAmount);
    }

    function returnExpired(address building, uint8 program) external {
        _program(program);
        if (clock.timestamp() <= programs[program].expiry) revert NotExpired();
        uint256 amount = voucherBalance[building][program];
        if (amount == 0) revert EmptyVoucherBalance();
        voucherBalance[building][program] = 0;
        outstanding[program] -= amount;
        cumulativeReturned[program] += amount;
        IERC20(address(token)).safeTransfer(returnWallet, amount);
        emit VoucherReturned(building, program, returnWallet, amount);
    }

    /// @notice Anyone may return only this program's unallocated budget after its expiry.
    function returnBudgetExpired(uint8 program) external {
        _program(program);
        if (clock.timestamp() <= programs[program].expiry) revert NotExpired();
        uint256 amount = budget[program];
        if (amount == 0) revert EmptyBudget();
        budget[program] = 0;
        cumulativeBudgetReturned[program] += amount;
        IERC20(address(token)).safeTransfer(returnWallet, amount);
        emit BudgetReturned(program, returnWallet, amount);
    }
}
