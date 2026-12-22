// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {BuildingGovernance} from "../src/BuildingGovernance.sol";
import {DemoClock} from "../src/DemoClock.sol";
import {InterbankSettlement} from "../src/InterbankSettlement.sol";
import {IGrantIssuer} from "../src/IGrantIssuer.sol";
import {MockDepositToken} from "../src/MockDepositToken.sol";
import {MockWholesaleCBDC} from "../src/MockWholesaleCBDC.sol";
import {SettlementVault} from "../src/SettlementVault.sol";
import {GrantIssuer} from "../src/GrantIssuer.sol";
import {GrantPrograms} from "../src/GrantPrograms.sol";
import "../src/Errors.sol";

contract MultibankTest is Test {
    address private constant CB = address(0xC0);
    address private constant OPERATOR = address(0xC1);
    address private constant PLATFORM = address(0xF0);
    address private constant REP = address(0xD0);
    address private constant DISTRICT = address(0xD1);
    address private constant RETURN_WALLET = address(0xD2);
    address private constant R1 = address(0x101);
    address private constant R2 = address(0x102);
    address private constant VENDOR_B = address(0x200);
    address private constant VENDOR_C = address(0x201);
    address private constant VENDOR_D = address(0x202);
    address private constant RENTAL_VENDOR = address(0x203);
    address private constant OTHER = address(0x300);
    address private constant BANK_H = address(0xB001);
    address private constant BANK_A = address(0xB002);
    address private constant BANK_B = address(0xB005);
    address private constant BANK_C = address(0xB003);
    address private constant BANK_D = address(0xB004);
    uint256 private constant START = 1790812800;
    uint256 private constant MONTH_START = 1790780400;
    uint256 private constant EXPIRY = 1798729199;
    uint32 private constant PERIOD = 202610;
    uint256 private constant PARKING_BALANCE = 100;
    uint256 private constant WHOLESALE_OPENING = 500;
    bytes32 private constant CLEANING = "cleaning";
    bytes32 private constant PAINTING = "painting";
    bytes32 private constant LIGHTING = "lighting";
    bytes32 private constant RENTAL = "rental";
    bytes32 private constant BUILDING = "building";
    bytes32 private constant MAINTENANCE = "parking-maintenance";
    bytes32 private constant LIGHTING_SCOPE = "parking-lighting";

    MockWholesaleCBDC private wholesale;
    InterbankSettlement private settlement;
    DemoClock private clock;
    MockDepositToken private tokenH;
    MockDepositToken private tokenA;
    MockDepositToken private tokenB;
    MockDepositToken private tokenC;
    MockDepositToken private tokenD;
    SettlementVault private vault;
    GrantIssuer private issuer;

    event PaymentExecuted(
        uint256 indexed requestId,
        address indexed recipient,
        uint256 amount,
        address payerBank,
        address payeeBank,
        bytes32 purpose,
        uint32 period,
        uint256 policyId
    );
    event IssuanceHoldSet(bool held);

    function setUp() public {
        wholesale = new MockWholesaleCBDC(CB);
        settlement = new InterbankSettlement(wholesale);
        wholesale.wireSettlement(address(settlement));
        tokenH = _registerBank(BANK_H);
        tokenA = _registerBank(BANK_A);
        tokenB = _registerBank(BANK_B);
        tokenC = _registerBank(BANK_C);
        tokenD = _registerBank(BANK_D);
        vm.startPrank(CB);
        wholesale.issueWholesale(BANK_H, WHOLESALE_OPENING);
        wholesale.issueWholesale(BANK_A, WHOLESALE_OPENING);
        vm.stopPrank();
        clock = new DemoClock(OPERATOR, START);
        vault = _newVault(REP, R1);
        issuer = _newIssuer(DISTRICT);
        _registerCustomer(tokenA, DISTRICT);
        _registerCustomer(tokenA, RETURN_WALLET);
        _registerCustomer(tokenB, VENDOR_B);
        _registerCustomer(tokenB, RENTAL_VENDOR);
        _registerCustomer(tokenC, VENDOR_C);
        _registerCustomer(tokenD, VENDOR_D);
        vm.prank(PLATFORM);
        vault.submitSettlement("parking", PARKING_BALANCE);
        vm.prank(BANK_H);
        tokenH.convertSettlement(address(vault), "parking", PARKING_BALANCE);
    }

    function testParkingAndGrantPayThroughTheirBanks() public {
        _wire(vault);
        _activatePolicy(VENDOR_B, VENDOR_C);
        uint256 parking = _request(40, VENDOR_B, CLEANING, SettlementVault.PaymentSource.ParkingRevenue);
        _ready(parking);
        vm.expectEmit(true, true, false, true, address(vault));
        emit PaymentExecuted(parking, VENDOR_B, 40, BANK_H, BANK_B, CLEANING, PERIOD, 1);
        vm.prank(BANK_H);
        vault.executePayment(parking);
        assertEq(tokenH.balanceOf(address(vault)), PARKING_BALANCE - 40);
        assertEq(tokenB.balanceOf(VENDOR_B), 40);
        _assertWholesale(WHOLESALE_OPENING - 40, WHOLESALE_OPENING, 40, 0, 0);
        _assertExecutionRefused(BANK_H, parking, AlreadyPaid.selector);

        bytes32 homeBefore = _tokenState(tokenH, address(vault));
        _issueGrants();
        assertEq(_tokenState(tokenH, address(vault)), homeBefore);
        uint256 grant = _request(100, VENDOR_C, PAINTING, SettlementVault.PaymentSource.Grant);
        _ready(grant);
        vm.expectEmit(true, true, false, true, address(vault));
        emit PaymentExecuted(grant, VENDOR_C, 100, BANK_A, BANK_C, PAINTING, PERIOD, 1);
        vm.prank(BANK_A);
        vault.executePayment(grant);
        assertEq(tokenC.balanceOf(VENDOR_C), 100);
        assertEq(issuer.grantBalance(address(vault), 0), 0);
        assertEq(issuer.grantBalance(address(vault), 1), 40);
        _assertWholesale(WHOLESALE_OPENING - 40, WHOLESALE_OPENING - 100, 40, 100, 0);
        _assertExecutionRefused(BANK_A, grant, AlreadyPaid.selector);

        uint256 lighting = _request(20, VENDOR_D, LIGHTING, SettlementVault.PaymentSource.Grant);
        _ready(lighting);
        vm.expectEmit(true, true, false, true, address(vault));
        emit PaymentExecuted(lighting, VENDOR_D, 20, BANK_A, BANK_D, LIGHTING, PERIOD, 1);
        vm.prank(BANK_A);
        vault.executePayment(lighting);
        assertEq(tokenD.balanceOf(VENDOR_D), 20);
        assertEq(issuer.grantBalance(address(vault), 0), 0);
        assertEq(issuer.grantBalance(address(vault), 1), 20);
        _assertWholesale(WHOLESALE_OPENING - 40, WHOLESALE_OPENING - 120, 40, 100, 20);
        assertEq(_tokenState(tokenH, address(vault)), homeBefore);
        _assertCustody();
        _assertExecutionRefused(BANK_A, lighting, AlreadyPaid.selector);
    }

    function testOtherBanksAndUnrelatedCallerCannotExecute() public {
        _prepare();
        uint256 parking = _request(40, VENDOR_B, CLEANING, SettlementVault.PaymentSource.ParkingRevenue);
        uint256 grant = _request(100, VENDOR_C, PAINTING, SettlementVault.PaymentSource.Grant);
        _ready(parking);
        _ready(grant);
        address[5] memory parkingCallers = [BANK_A, BANK_B, BANK_C, BANK_D, OTHER];
        address[5] memory grantCallers = [BANK_H, BANK_B, BANK_C, BANK_D, OTHER];
        for (uint256 i; i < parkingCallers.length; ++i) {
            _assertExecutionRefused(parkingCallers[i], parking, ForbiddenRole.selector);
            _assertExecutionRefused(grantCallers[i], grant, ForbiddenRole.selector);
        }
    }

    function testIssuingBankStillNeedsServiceConfirmationAndApprovals() public {
        _prepare();
        uint256 id = _request(100, VENDOR_C, PAINTING, SettlementVault.PaymentSource.Grant);
        _assertExecutionRefused(BANK_A, id, ServiceIncomplete.selector);
        vm.startPrank(R1);
        vault.confirmService(id);
        vault.approvePayment(id);
        vm.stopPrank();
        _assertExecutionRefused(BANK_A, id, ApprovalsMissing.selector);
    }

    function testIssuingBankStillNeedsMonthlyAllowanceAndAllowedScope() public {
        _prepare();
        uint256 first = _request(100, VENDOR_C, PAINTING, SettlementVault.PaymentSource.Grant);
        uint256 second = _request(40, VENDOR_C, PAINTING, SettlementVault.PaymentSource.Grant);
        uint256 rental = _request(10, RENTAL_VENDOR, RENTAL, SettlementVault.PaymentSource.Grant);
        _ready(first);
        _ready(second);
        _ready(rental);
        vm.prank(BANK_A);
        vault.executePayment(first);
        _assertExecutionRefused(BANK_A, second, MonthlyLimit.selector);
        _assertExecutionRefused(BANK_A, rental, ScopeNotAllowed.selector);
    }

    function testOperatingFundsCannotPayLightingAndIncentiveFundsCannotPayPainting() public {
        _wire(vault);
        _activatePolicy(VENDOR_B, VENDOR_C);
        _fundBudgets();
        _issueProgram(0, 5);
        uint256 lighting = _request(20, VENDOR_D, LIGHTING, SettlementVault.PaymentSource.Grant);
        _ready(lighting);
        _assertExecutionRefused(BANK_A, lighting, ScopeNotAllowed.selector);

        uint256 painting = _request(100, VENDOR_C, PAINTING, SettlementVault.PaymentSource.Grant);
        _ready(painting);
        vm.prank(BANK_A);
        vault.executePayment(painting);
        _issueProgram(1, 4);
        uint256 incentivePainting = _request(20, VENDOR_C, PAINTING, SettlementVault.PaymentSource.Grant);
        _ready(incentivePainting);
        _assertExecutionRefused(BANK_A, incentivePainting, ScopeNotAllowed.selector);
    }

    function testParkingRevenueCannotPaySupportPurposes() public {
        _activatePolicy(VENDOR_B, VENDOR_C);
        uint256 preexisting = _request(10, VENDOR_C, PAINTING, SettlementVault.PaymentSource.ParkingRevenue);
        _ready(preexisting);
        _wire(vault);
        _assertRequestRefused(
            VENDOR_C, PAINTING, SettlementVault.PaymentSource.ParkingRevenue, ScopeNotAllowed.selector
        );
        _assertRequestRefused(
            VENDOR_D, LIGHTING, SettlementVault.PaymentSource.ParkingRevenue, ScopeNotAllowed.selector
        );
        _assertExecutionRefused(BANK_H, preexisting, ScopeNotAllowed.selector);
    }

    function testBanksAndUnrelatedCallerCannotSpendDirectlyFromIssuer() public {
        _prepare();
        bytes32 beforeState = _moneyState();
        address[6] memory callers = [BANK_H, BANK_A, BANK_B, BANK_C, BANK_D, OTHER];
        for (uint256 i; i < callers.length; ++i) {
            vm.expectRevert(ForbiddenRole.selector);
            vm.prank(callers[i]);
            issuer.spend(VENDOR_C, PAINTING, 100);
            assertEq(_moneyState(), beforeState);
        }
    }

    function testCleaningAndLightingMintFailuresRollBackBothLedgersAndRequest() public {
        _prepare();
        uint256 parking = _request(40, VENDOR_B, CLEANING, SettlementVault.PaymentSource.ParkingRevenue);
        _assertPayeeMintFailureRollsBack(parking, BANK_H, tokenB, VENDOR_B, 40);
        uint256 lighting = _request(20, VENDOR_D, LIGHTING, SettlementVault.PaymentSource.Grant);
        _assertPayeeMintFailureRollsBack(lighting, BANK_A, tokenD, VENDOR_D, 20);
        assertEq(tokenB.balanceOf(VENDOR_B), 40);
        assertEq(tokenD.balanceOf(VENDOR_D), 20);
        assertEq(issuer.grantBalance(address(vault), 0), 100);
        assertEq(issuer.grantBalance(address(vault), 1), 20);
        _assertWholesale(WHOLESALE_OPENING - 40, WHOLESALE_OPENING - 20, 40, 0, 20);
        _assertCustody();
    }

    function _assertPayeeMintFailureRollsBack(
        uint256 id,
        address payerBank,
        MockDepositToken payeeToken,
        address payee,
        uint256 amount
    ) private {
        _ready(id);
        assertEq(vault.precheckExecution(payerBank, id), bytes4(0));
        bytes32 beforeState = _paymentState(id);
        vm.mockCallRevert(
            address(payeeToken),
            abi.encodeCall(payeeToken.settlementMint, (payee, amount)),
            abi.encodeWithSelector(NotRegisteredCustomer.selector)
        );
        vm.expectRevert(NotRegisteredCustomer.selector);
        vm.prank(payerBank);
        vault.executePayment(id);
        assertEq(_paymentState(id), beforeState);
        assertEq(uint256(vault.requestStatus(id)), uint256(SettlementVault.Status.Ready));
        _assertCustody();
        vm.clearMockedCalls();
        vm.prank(payerBank);
        vault.executePayment(id);
        assertEq(uint256(vault.requestStatus(id)), uint256(SettlementVault.Status.Paid));
    }

    function testIssuanceHoldRollsBackLightingGrantAfterWholesaleTransfer() public {
        _prepare();
        uint256 id = _request(20, VENDOR_D, LIGHTING, SettlementVault.PaymentSource.Grant);
        _ready(id);

        vm.prank(BANK_D);
        tokenD.setIssuanceHold(true);

        assertEq(issuer.precheckSpend(address(vault), LIGHTING_SCOPE, 20, VENDOR_D), bytes4(0));
        _assertIssuanceHoldRollsBack(id, tokenA, address(issuer), tokenD, VENDOR_D, 20);
    }

    function testIssuanceHoldRollsBackCleaningParkingRevenueAfterWholesaleTransfer() public {
        _prepare();
        uint256 id = _request(40, VENDOR_B, CLEANING, SettlementVault.PaymentSource.ParkingRevenue);
        _ready(id);

        vm.prank(BANK_B);
        tokenB.setIssuanceHold(true);

        _assertIssuanceHoldRollsBack(id, tokenH, address(vault), tokenB, VENDOR_B, 40);

        vm.prank(BANK_B);
        tokenB.setIssuanceHold(false);
        vm.prank(BANK_H);
        vault.executePayment(id);
        assertEq(uint256(vault.requestStatus(id)), uint256(SettlementVault.Status.Paid));
        assertEq(tokenH.balanceOf(address(vault)), PARKING_BALANCE - 40);
        assertEq(tokenB.balanceOf(VENDOR_B), 40);
        _assertWholesale(WHOLESALE_OPENING - 40, WHOLESALE_OPENING, 40, 0, 0);
    }

    function testIssuanceHoldReleaseLetsSameRequestSucceed() public {
        _prepare();
        uint256 id = _request(20, VENDOR_D, LIGHTING, SettlementVault.PaymentSource.Grant);
        _ready(id);

        vm.expectEmit(false, false, false, true, address(tokenD));
        emit IssuanceHoldSet(true);
        vm.prank(BANK_D);
        tokenD.setIssuanceHold(true);
        assertTrue(tokenD.issuanceHeld());
        vm.expectRevert(IssuanceHeld.selector);
        vm.prank(BANK_A);
        vault.executePayment(id);
        assertEq(uint256(vault.requestStatus(id)), uint256(SettlementVault.Status.Ready));

        vm.expectEmit(false, false, false, true, address(tokenD));
        emit IssuanceHoldSet(false);
        vm.prank(BANK_D);
        tokenD.setIssuanceHold(false);
        assertFalse(tokenD.issuanceHeld());

        uint256 payerBalance = tokenA.balanceOf(address(issuer));
        vm.prank(BANK_A);
        vault.executePayment(id);
        assertEq(uint256(vault.requestStatus(id)), uint256(SettlementVault.Status.Paid));
        assertEq(tokenA.balanceOf(address(issuer)), payerBalance - 20);
        assertEq(tokenD.balanceOf(VENDOR_D), 20);
        assertEq(issuer.grantBalance(address(vault), 1), 20);
        _assertWholesale(WHOLESALE_OPENING, WHOLESALE_OPENING - 20, 0, 0, 20);
        _assertCustody();
    }

    function testIssuanceHoldRejectsNonOwningBankAndOtherCallers() public {
        vm.expectRevert(ForbiddenRole.selector);
        tokenD.setIssuanceHold(true);
        vm.prank(CB);
        vm.expectRevert(ForbiddenRole.selector);
        tokenD.setIssuanceHold(true);
        assertFalse(tokenD.issuanceHeld());

        vm.prank(BANK_D);
        tokenD.setIssuanceHold(true);
        vm.prank(BANK_A);
        vm.expectRevert(ForbiddenRole.selector);
        tokenD.setIssuanceHold(false);
        assertTrue(tokenD.issuanceHeld());
    }

    function _assertIssuanceHoldRollsBack(
        uint256 id,
        MockDepositToken payerToken,
        address payer,
        MockDepositToken payeeToken,
        address payee,
        uint256 amount
    ) private {
        address payerBank = payerToken.bank();
        address payeeBank = payeeToken.bank();
        assertEq(vault.precheckExecution(payerBank, id), bytes4(0));
        assertEq(uint256(vault.requestStatus(id)), uint256(SettlementVault.Status.Ready));
        bytes32 beforeState = _paymentState(id);
        vm.startStateDiffRecording();
        vm.expectRevert(IssuanceHeld.selector);
        vm.prank(payerBank);
        vault.executePayment(id);
        VmSafe.AccountAccess[] memory accesses = vm.stopAndReturnStateDiff();
        address[3] memory targets = [address(payerToken), address(wholesale), address(payeeToken)];
        bytes[3] memory data = [
            abi.encodeCall(payerToken.settlementBurn, (payer, amount)),
            abi.encodeCall(wholesale.settle, (payerBank, payeeBank, amount)),
            abi.encodeCall(payeeToken.settlementMint, (payee, amount))
        ];
        uint256 callCount;
        for (uint256 i; i < accesses.length; ++i) {
            VmSafe.AccountAccess memory access = accesses[i];
            if (access.kind != VmSafe.AccountAccessKind.Call || access.accessor != address(settlement)) {
                continue;
            }
            assertLt(callCount, targets.length);
            assertEq(access.account, targets[callCount]);
            assertEq(access.data, data[callCount]);
            ++callCount;
        }
        assertEq(callCount, targets.length);
        assertEq(_paymentState(id), beforeState);
        assertEq(uint256(vault.requestStatus(id)), uint256(SettlementVault.Status.Ready));
        _assertCustody();
    }

    function testWiringRefusesIssuingBankAsResident() public {
        _assertWiringRefused(issuer, _newVault(REP, BANK_A));
        _wire(vault);
    }

    function testWiringRefusesIssuingBankAsRepresentative() public {
        _assertWiringRefused(issuer, _newVault(BANK_A, R1));
        _wire(vault);
    }

    function testWiringRefusesDistrictAsVaultBank() public {
        _assertWiringRefused(_newIssuer(BANK_H), vault);
        _wire(vault);
    }

    function testIssuingBankCannotReceiveEitherPaymentSource() public {
        _registerCustomer(tokenC, BANK_A);
        _activatePolicy(BANK_A, BANK_A);
        assertEq(wholesale.customerBank(BANK_A), BANK_C);
        assertTrue(vault.governance().isRecipient(CLEANING, BANK_A));
        assertTrue(vault.governance().isRecipient(PAINTING, BANK_A));
        uint256 beforeWiring = _request(40, BANK_A, CLEANING, SettlementVault.PaymentSource.ParkingRevenue);
        _ready(beforeWiring);
        assertEq(vault.precheckExecution(BANK_H, beforeWiring), bytes4(0));
        _wire(vault);
        _issueGrants();
        _assertRequestRefused(
            BANK_A, CLEANING, SettlementVault.PaymentSource.ParkingRevenue, UnregisteredRecipient.selector
        );
        _assertRequestRefused(
            BANK_A, PAINTING, SettlementVault.PaymentSource.Grant, UnregisteredRecipient.selector
        );
        _assertExecutionRefused(BANK_H, beforeWiring, UnregisteredRecipient.selector);
    }

    function testDistrictEnrollsVaultAtHButRejectsUnregisteredApplicant() public {
        _wire(vault);
        _activatePolicy(VENDOR_B, VENDOR_C);
        assertTrue(tokenH.registered(address(vault)));
        assertFalse(tokenA.registered(address(vault)));
        _enrollVault();
        (BuildingGovernance.SupportMode mode, uint256 spaces,,, bool enrolled) =
            issuer.enrollment(address(vault));
        assertTrue(enrolled);
        assertEq(uint256(mode), uint256(BuildingGovernance.SupportMode.OperatingSubsidy));
        assertEq(spaces, 5);

        vm.prank(OTHER);
        issuer.applySupport(BuildingGovernance.SupportMode.OperatingSubsidy);
        assertEq(wholesale.customerBank(OTHER), address(0));
        vm.expectRevert(NotRegisteredCustomer.selector);
        vm.prank(DISTRICT);
        issuer.enroll(OTHER, 5, MONTH_START, EXPIRY);
        (,,,, enrolled) = issuer.enrollment(OTHER);
        assertFalse(enrolled);
    }

    function testDistrictEnrollsApplicantOnlyAfterNonIssuingBankRegistersCustomer() public {
        vm.startPrank(OTHER);
        tokenC.applyToBank();
        issuer.applySupport(BuildingGovernance.SupportMode.OperatingSubsidy);
        vm.stopPrank();
        assertEq(wholesale.applicationOf(OTHER), BANK_C);
        assertEq(wholesale.customerBank(OTHER), address(0));

        vm.expectRevert(NotRegisteredCustomer.selector);
        vm.prank(DISTRICT);
        issuer.enroll(OTHER, 5, MONTH_START, EXPIRY);
        (,,,, bool enrolled) = issuer.enrollment(OTHER);
        assertFalse(enrolled);

        vm.prank(BANK_C);
        tokenC.registerCustomer(OTHER);
        assertEq(wholesale.customerBank(OTHER), BANK_C);

        vm.prank(DISTRICT);
        issuer.enroll(OTHER, 5, MONTH_START, EXPIRY);
        (,,,, enrolled) = issuer.enrollment(OTHER);
        assertTrue(enrolled);
    }

    function testExpiryReturnsUnusedGrantsAndBudgetInIssuingBankTokens() public {
        bytes32 homeBefore = _tokenState(tokenH, address(vault));
        _prepare();
        assertEq(_tokenState(tokenH, address(vault)), homeBefore);
        uint256 id = _request(100, VENDOR_C, PAINTING, SettlementVault.PaymentSource.Grant);
        _ready(id);
        vm.prank(BANK_A);
        vault.executePayment(id);
        uint256 lighting = _request(20, VENDOR_D, LIGHTING, SettlementVault.PaymentSource.Grant);
        _ready(lighting);
        vm.prank(BANK_A);
        vault.executePayment(lighting);
        assertEq(_tokenState(tokenH, address(vault)), homeBefore);
        _assertCustody();

        vm.prank(OPERATOR);
        clock.advance(EXPIRY + 1);
        issuer.returnExpired(address(vault), 1);
        assertEq(tokenA.balanceOf(RETURN_WALLET), 20);
        assertEq(issuer.cumulativeReturned(1), 20);
        _assertCustody();
        issuer.returnBudgetExpired(0);
        _assertCustody();
        issuer.returnBudgetExpired(1);
        assertEq(tokenA.balanceOf(RETURN_WALLET), 380);
        assertEq(issuer.cumulativeBudgetReturned(0), 200);
        assertEq(issuer.cumulativeBudgetReturned(1), 160);
        assertEq(tokenA.balanceOf(address(issuer)), 0);
        assertEq(_tokenState(tokenH, address(vault)), homeBefore);
        _assertCustody();
    }

    function testMissingRequestChecksVaultBankFirst() public {
        _wire(vault);
        _assertExecutionRefused(BANK_H, 1, RequestMissing.selector);
        _assertExecutionRefused(BANK_A, 1, ForbiddenRole.selector);
    }

    function _registerBank(address bank) private returns (MockDepositToken token) {
        vm.prank(CB);
        wholesale.registerBank(bank);
        token = new MockDepositToken(bank, wholesale);
        settlement.registerToken(token);
        token.wireSettlement(address(settlement));
    }

    function _registerCustomer(MockDepositToken token, address customer) private {
        address bank = token.bank();
        vm.prank(customer);
        token.applyToBank();
        vm.prank(bank);
        token.registerCustomer(customer);
    }

    function _newVault(address representative, address firstResident)
        private
        returns (SettlementVault wallet)
    {
        address[] memory residents = new address[](2);
        residents[0] = firstResident;
        residents[1] = R2;
        uint256[] memory weights = new uint256[](2);
        weights[0] = 1;
        weights[1] = 1;
        BuildingGovernance governance = new BuildingGovernance(representative, residents, weights, clock);
        wallet = new SettlementVault(tokenH, settlement, governance, PLATFORM);
        governance.bindVault(address(wallet), BANK_H, PLATFORM);
        vm.prank(BANK_H);
        tokenH.registerCustomer(address(wallet));
    }

    function _newIssuer(address district) private returns (GrantIssuer custodian) {
        bytes32[] memory operatingScopes = new bytes32[](1);
        operatingScopes[0] = MAINTENANCE;
        bytes32[] memory incentiveScopes = new bytes32[](1);
        incentiveScopes[0] = LIGHTING_SCOPE;
        custodian = new GrantIssuer(
            GrantPrograms.Config(district, PLATFORM, tokenA, settlement, clock, RETURN_WALLET),
            GrantPrograms.ProgramInput(5, 20, 0, 0, operatingScopes, EXPIRY),
            GrantPrograms.ProgramInput(0, 10, 8000, 100, incentiveScopes, EXPIRY)
        );
        vm.prank(BANK_A);
        tokenA.registerCustomer(address(custodian));
    }

    function _wire(SettlementVault wallet) private {
        issuer.wireVault(address(wallet));
        wallet.wireGrantIssuerWithParkingScope(IGrantIssuer(address(issuer)), BUILDING);
        assertTrue(issuer.registeredVault(address(wallet)));
        assertEq(address(wallet.grantIssuer()), address(issuer));
    }

    function _assertWiringRefused(GrantIssuer custodian, SettlementVault wallet) private {
        vm.expectRevert(InvalidConfiguration.selector);
        custodian.wireVault(address(wallet));
        assertFalse(custodian.registeredVault(address(wallet)));

        // Satisfy the registration check to exercise the role checks on the reverse call independently.
        vm.mockCall(
            address(custodian), abi.encodeCall(custodian.registeredVault, (address(wallet))), abi.encode(true)
        );
        vm.expectRevert(InvalidConfiguration.selector);
        wallet.wireGrantIssuer(IGrantIssuer(address(custodian)));
        vm.clearMockedCalls();
        assertEq(address(wallet.grantIssuer()), address(0));
    }

    function _activatePolicy(address parkingRecipient, address grantRecipient) private {
        BuildingGovernance governance = vault.governance();
        BuildingGovernance.RuleInput[] memory rules = new BuildingGovernance.RuleInput[](4);
        rules[0] = _rule(CLEANING, BUILDING, parkingRecipient, 80);
        rules[1] = _rule(PAINTING, MAINTENANCE, grantRecipient, 130);
        rules[2] = _rule(LIGHTING, LIGHTING_SCOPE, VENDOR_D, 40);
        rules[3] = _rule(RENTAL, "living-convenience", RENTAL_VENDOR, 50);
        vm.prank(REP);
        uint256 proposal =
            governance.propose(rules, BuildingGovernance.SupportMode.OperatingSubsidy, "opening");
        vm.prank(R1);
        governance.vote(proposal, true);
        vm.prank(R2);
        governance.vote(proposal, true);
        governance.close(proposal);
    }

    function _rule(bytes32 purpose, bytes32 scope, address recipient, uint256 limit)
        private
        pure
        returns (BuildingGovernance.RuleInput memory)
    {
        address[] memory recipients = new address[](1);
        recipients[0] = recipient;
        return BuildingGovernance.RuleInput(purpose, scope, recipients, limit, 2);
    }

    function _prepare() private {
        _wire(vault);
        _activatePolicy(VENDOR_B, VENDOR_C);
        _issueGrants();
    }

    function _enrollVault() private {
        vault.applyForSupport();
        vm.prank(DISTRICT);
        issuer.enroll(address(vault), 5, MONTH_START, EXPIRY);
    }

    function _issueGrants() private {
        _fundBudgets();
        _issueProgram(0, 5);
        _issueProgram(1, 4);
        assertEq(issuer.grantBalance(address(vault), 0), 100);
        assertEq(issuer.grantBalance(address(vault), 1), 40);
    }

    function _fundBudgets() private {
        _enrollVault();
        vm.startPrank(BANK_A);
        tokenA.recordDeposit(DISTRICT, "budget", 500);
        tokenA.issue(DISTRICT, 500);
        vm.stopPrank();
        vm.startPrank(DISTRICT);
        tokenA.approve(address(issuer), 300);
        issuer.fundBudget(0, 300);
        tokenA.approve(address(issuer), 200);
        issuer.fundBudget(1, 200);
        vm.stopPrank();
        _assertCustody();
    }

    function _issueProgram(uint8 program, uint256 first) private {
        vm.prank(PLATFORM);
        issuer.submitRecord(address(vault), program, PERIOD, first, 5);
        vm.prank(DISTRICT);
        issuer.approveClaim(address(vault), program, PERIOD);
        vm.prank(BANK_A);
        issuer.issueClaim(address(vault), program, PERIOD);
        _assertCustody();
    }

    function _request(
        uint256 amount,
        address recipient,
        bytes32 purpose,
        SettlementVault.PaymentSource source
    ) private returns (uint256) {
        vm.prank(REP);
        return vault.requestPayment(amount, recipient, purpose, source);
    }

    function _ready(uint256 id) private {
        vm.startPrank(R1);
        vault.confirmService(id);
        vault.approvePayment(id);
        vm.stopPrank();
        vm.prank(R2);
        vault.approvePayment(id);
    }

    function _assertRequestRefused(
        address recipient,
        bytes32 purpose,
        SettlementVault.PaymentSource source,
        bytes4 reason
    ) private {
        bytes32 beforeState = _moneyState();
        assertEq(vault.precheckRequest(REP, 10, recipient, purpose, source), reason);
        vm.expectRevert(reason);
        _request(10, recipient, purpose, source);
        assertEq(_moneyState(), beforeState);
    }

    function _assertExecutionRefused(address caller, uint256 id, bytes4 reason) private {
        bytes32 beforeState = _paymentState(id);
        assertEq(vault.precheckExecution(caller, id), reason);
        vm.expectRevert(reason);
        vm.prank(caller);
        vault.executePayment(id);
        assertEq(_paymentState(id), beforeState);
    }

    function _assertCustody() private view {
        uint256 allocations = issuer.grantBalance(address(vault), 0) + issuer.grantBalance(address(vault), 1);
        assertEq(issuer.outstanding(0) + issuer.outstanding(1), allocations);
        assertEq(tokenA.balanceOf(address(issuer)), issuer.budget(0) + issuer.budget(1) + allocations);
    }

    function _assertWholesale(uint256 h, uint256 a, uint256 b, uint256 c, uint256 d) private view {
        assertEq(wholesale.balanceOf(BANK_H), h);
        assertEq(wholesale.balanceOf(BANK_A), a);
        assertEq(wholesale.balanceOf(BANK_B), b);
        assertEq(wholesale.balanceOf(BANK_C), c);
        assertEq(wholesale.balanceOf(BANK_D), d);
        assertEq(wholesale.totalSupply(), 2 * WHOLESALE_OPENING);
    }

    function _tokenState(MockDepositToken token, address holder) private view returns (bytes32) {
        return keccak256(
            abi.encode(
                token.balanceOf(holder),
                token.totalSupply(),
                token.cumulativeSent(),
                token.cumulativeReceived(),
                wholesale.balanceOf(token.bank())
            )
        );
    }

    function _programState(uint8 program) private view returns (bytes32) {
        return keccak256(
            abi.encode(
                issuer.budget(program),
                issuer.grantBalance(address(vault), program),
                issuer.outstanding(program),
                issuer.cumulativeIssued(program),
                issuer.cumulativeSpent(program),
                issuer.cumulativeReturned(program),
                issuer.cumulativeBudgetReturned(program)
            )
        );
    }

    function _moneyState() private view returns (bytes32) {
        bytes32 tokenState = keccak256(
            abi.encode(
                _tokenState(tokenH, address(vault)),
                _tokenState(tokenA, address(issuer)),
                _tokenState(tokenB, VENDOR_B),
                _tokenState(tokenC, VENDOR_C),
                _tokenState(tokenD, VENDOR_D),
                tokenB.balanceOf(RENTAL_VENDOR),
                tokenA.balanceOf(DISTRICT),
                tokenA.balanceOf(RETURN_WALLET),
                tokenC.balanceOf(BANK_A)
            )
        );
        return keccak256(
            abi.encode(
                tokenState,
                _programState(0),
                _programState(1),
                vault.paidByPeriod(CLEANING, clock.period()),
                vault.paidByPeriod(PAINTING, clock.period()),
                vault.paidByPeriod(LIGHTING, clock.period()),
                vault.paidByPeriod(RENTAL, clock.period()),
                vault.nextRequestId()
            )
        );
    }

    function _paymentState(uint256 id) private view returns (bytes32) {
        return keccak256(
            abi.encode(_moneyState(), vault.getRequest(id), vault.approved(id, R1), vault.approved(id, R2))
        );
    }
}
