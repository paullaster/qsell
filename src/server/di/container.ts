import { FinanceError } from '@/server/domains/finance/errors';
import { PETTY_TOP_UP, pettyCashTopUpSource } from '@/server/domains/petty-cash/top-up-source';
import { vendorApprovals } from '@/server/domains/vendors/approval-gate';
import { BuiltInPendingRegistry } from '@/server/kernel/approvals/built-in-pending';
import { pendingApprovalSources } from '@/server/domains/finance/pending-approvals';
import { AdvanceService } from '@/server/domains/finance/advances/advance-service';
import { ADVANCE_SOURCE, advancePaymentSource } from '@/server/domains/finance/advances/advance-source';
import { PayableSourceRegistry, manualSource } from '@/server/domains/finance/payables/payable-source';
import { PayeeVoucherService } from '@/server/domains/finance/payables/payee-voucher-service';
import { remittanceAdviceMaker } from '@/server/domains/vendors/remittance-advice';
import { BusinessTimeService } from '@/server/domains/company/business-time-service';
import { followBusinessTimeZone } from '@/server/kernel/numbering/business-date';
import { ParkedActions } from '@/server/kernel/approvals/parked-actions';
import { registerApprovalHandlers } from '@/server/di/approval-wiring';
import { ApprovalConfigService } from '@/server/kernel/approvals/config-service';
import { ApprovalEngine } from '@/server/kernel/approvals/engine';
import { PricingConfigService } from '@/server/domains/pricing/config-service';
import { PricingService } from '@/server/domains/pricing/service';
import { PriceGuardService } from '@/server/domains/pricing/guard-service';
import { RebateService } from '@/server/domains/pricing/rebate-service';
import { RebateConfigService } from '@/server/domains/pricing/rebate-config-service';
import { LoyaltyService } from '@/server/domains/pricing/loyalty-service';
import { GiftCardService } from '@/server/domains/pricing/giftcard-service';
import { OrderTenderService } from '@/server/domains/pricing/tender-service';
import { ReturnReceiptService } from '@/server/domains/returns/return-receipt-service';
import { InsightsService } from '@/server/domains/pricing/insights-service';
import { PriceBookService } from '@/server/domains/pricing/price-book-service';
import { DiscountService } from '@/server/domains/pricing/discount-service';
import { DiscountConfigService } from '@/server/domains/pricing/discount-config-service';
import { KitConfigService, KitService } from '@/server/domains/pricing/kit-service';
import { PackageConfigService } from '@/server/domains/pricing/package-service';
import { PackageShopService } from '@/server/domains/pricing/package-shop-service';
import { PackageOrderService } from '@/server/domains/pricing/package-order-service';
import { PreparationService } from '@/server/domains/pricing/preparation-service';
import { PackageGroupService } from '@/server/domains/pricing/package-group-service';
import { SalesInvoiceService } from '@/server/domains/selling/sales-invoice-service';
import { OrderDocumentsService } from '@/server/domains/selling/order-documents-service';
import { CounterReturnService } from '@/server/domains/selling/cash-sales/counter-return-service';
import { TillSettingsService } from '@/server/domains/selling/cash-sales/till-settings-service';
import { HeldSaleService } from '@/server/domains/selling/cash-sales/held-sale-service';
import { CounterCatalogueService } from '@/server/domains/selling/cash-sales/counter-catalogue-service';
import { OfflineSaleService } from '@/server/domains/selling/offline/offline-sale-service';
import { VanSalesSettingsService } from '@/server/domains/van-sales/settings-service';
import { VanService } from '@/server/domains/van-sales/vans';
import { RepService } from '@/server/domains/van-sales/reps';
import { RouteService } from '@/server/domains/van-sales/routes';
import { VanDayService } from '@/server/domains/van-sales/days';
import { VanLoadService } from '@/server/domains/van-sales/loads';
import { VanRunService } from '@/server/domains/van-sales/run';
import { VanCashService } from '@/server/domains/van-sales/cash';
import { VanCollectionService } from '@/server/domains/van-sales/collections';
import { VanReturnService } from '@/server/domains/van-sales/returns';
import { VanOfflineService } from '@/server/domains/van-sales/offline';
import { SalesReturnsRegister } from '@/server/domains/returns/sales-returns-register';
import { ReturnRequestService } from '@/server/domains/returns/return-request-service';
import { VanReportService } from '@/server/domains/van-sales/report';
import { VanCommissionService } from '@/server/domains/van-sales/commission';
import { VanSettleService } from '@/server/domains/van-sales/settle';
import { RepAppService } from '@/server/domains/van-sales/rep-app';
import { VanDropService } from '@/server/domains/van-sales/drops';
import { VanSaleService } from '@/server/domains/van-sales/sales';
import { PartialBillingService } from '@/server/domains/selling/partial-billing-service';
import { CashSaleService } from '@/server/domains/selling/cash-sales/cash-sale-service';
import { TillPrompts } from '@/server/domains/selling/cash-sales/till-prompts';
import { TillMpesa } from '@/server/domains/selling/cash-sales/till-mpesa';
import { UnverifiedMpesa } from '@/server/domains/selling/cash-sales/unverified-mpesa';
import { StaffDebtorService } from '@/server/domains/finance/receivables/staff-debtor-service';
import { ShiftService } from '@/server/domains/selling/shifts/shift-service';
import { SalesOrderService } from '@/server/domains/selling/sales-order-service';
import { SellingSettingsService } from '@/server/domains/selling/selling-settings-service';
import { EmailRouteService } from '@/server/domains/email-routing/email-route-service';
import { PackageQuoteRequestService } from '@/server/domains/pricing/package-quote-request-service';
import { PriceGuardConfigService } from '@/server/domains/pricing/guard-config-service';
import type { EmailPort, InvoicePdfPort } from '@/server/ports/communications';
import { PdfKitInvoiceAdapter, resolveLocalLogoPath } from '@/server/adapters/pdf/pdfkit-invoice.adapter';
import { brandBlock, headingFor, resolveReportPrint } from '@/lib/print-branding';
import { reportModuleCodes } from '@/server/domains/reports/registry/modules';
import { emailRuntimeConfig } from '@/server/adapters/email/config';
import { ReservedDomainGuard } from '@/server/adapters/email/reserved-domains';
import {
  ConsoleEmailAdapter,
  NodemailerSmtpAdapter,
} from '@/server/adapters/email/nodemailer.adapter';
import { PostingGroupService } from '@/server/domains/finance/posting-groups/service';
import { BankGroupService } from '@/server/domains/finance/posting-groups/bank-groups';
import { ItemPostingGroupService } from '@/server/domains/item-card/posting-group';
import { eq, sql } from 'drizzle-orm';
import { customerReceipts, customers, salesQuoteSettings } from '@/server/db/drizzle/schema';
import { ReportsService } from '@/server/domains/reports/service';
import { ReportRunner, registerExecutor } from '@/server/domains/reports/engine/run';
import { ReportAuditService } from '@/server/domains/reports/audit/report-audit-service';
import { ReportExportService } from '@/server/domains/reports/export/export-service';
import { overviewExecutor } from '@/server/domains/reports/executors/overview';
import { collectionsExecutors } from '@/server/domains/reports/executors/collections';
import { financialExecutors } from '@/server/domains/reports/executors/financial';
import { inventoryExecutors } from '@/server/domains/reports/executors/inventory';
import { salesExecutors } from '@/server/domains/reports/executors/sales';
import { receivablesAgeingExecutor } from '@/server/domains/reports/executors/receivables-ageing';
import { payablesAgeingExecutor } from '@/server/domains/reports/executors/payables-ageing';
import { drizzleDb, kernelDb, type DrizzleDb } from '@/server/db/drizzle/client';
import { CompanySettingsRepository, toCompanyProfile } from '@/server/domains/company/repository';
import { InvoiceService } from '@/server/domains/invoices/service';
import { BranchRepository, OrganizationRepository } from '@/server/domains/branches/repository';
import { PaymentRegistry } from '@/server/domains/payments/registry';
import { PaymentService } from '@/server/domains/payments/service';
import {
  PaymentConfigRepository,
  PaymentAttemptRepository,
} from '@/server/domains/payments/repository';
import { OrderRepository } from '@/server/domains/orders/repository';
import { UserRepository } from '@/server/domains/auth/user-repository';
import { DimensionRepository } from '@/server/domains/dimensions/repository';
import { UnitRepository } from '@/server/domains/units/repository';
import { UnitWriteService } from '@/server/domains/units/write-service';
import { DimensionSetService } from '@/server/domains/dimensions/set-service';
import { CustomerMasterService } from '@/server/domains/customers/master-service';
import { CustomerCreditSettingsService } from '@/server/domains/customers/customer-credit-settings-service';
import { VendorService } from '@/server/domains/vendors/service';
import { VendorFileStore } from '@/server/domains/vendors/file-store';
import { VendorProfileService } from '@/server/domains/vendors/profile-service';
import { VendorReviewService } from '@/server/domains/vendors/review-service';
import { VendorNotifier } from '@/server/domains/vendors/notifier';
import { VendorHomeService } from '@/server/domains/vendors/vendor-home-service';
import { PrequalPanelService } from '@/server/domains/vendors/prequal-panel-service';
import { VendorReviewRequestService } from '@/server/domains/vendors/review-request-service';
import { OrderSlaService } from '@/server/domains/orders/sla-service';
import { StockLocationService } from '@/server/domains/stock/locations';
import { BinService } from '@/server/domains/stock/bins';
import { BinAssignmentService } from '@/server/domains/stock/bin-assignments';
import { BinModeService } from '@/server/domains/stock/bin-modes';
import { BinStockService } from '@/server/domains/stock/bin-stock';
import { StockLotService } from '@/server/domains/stock/lots';
import { PutawayRuleService } from '@/server/domains/stock/putaway';
import { RemovalRuleService } from '@/server/domains/stock/removal-rules';
import { BinIntegrityService } from '@/server/domains/stock/bin-integrity';
import { HandlingUnitService } from '@/server/domains/stock/handling-units';
import { StockTaskService } from '@/server/domains/stock/tasks';
import { StockPickingService } from '@/server/domains/stock/picking';
import { ReplenishmentService } from '@/server/domains/stock/replenishment';
import { CountScheduleService } from '@/server/domains/stock/count-schedules';
import { BinReportService } from '@/server/domains/stock/bin-reports';
import { VelocityService } from '@/server/domains/stock/velocity';
import { StockLedger } from '@/server/domains/stock/ledger';
import type { StockAvailability } from '@/server/domains/stock/availability';
import type { StockSettingsService } from '@/server/domains/stock/settings';
import { StockShadow } from '@/server/domains/stock/shadow';
import { TransferService } from '@/server/domains/stock/transfers';
import { CountService } from '@/server/domains/stock/counts';
import { AdjustmentService } from '@/server/domains/stock/adjustments';
import { StockCutover } from '@/server/domains/stock/cutover';
import { StockReservations } from '@/server/domains/stock/reservations';
import { OrderSlaNotifier } from '@/server/domains/orders/sla-notifier';
import { VendorBankChangeService } from '@/server/domains/vendors/bank-change-service';
import { VendorLifecycleService } from '@/server/domains/vendors/lifecycle-service';
import { VendorExpiryService } from '@/server/domains/vendors/expiry-service';
import { VendorInvitationService } from '@/server/domains/vendors/invitation-service';
import { VendorDocumentTypeService } from '@/server/domains/vendors/document-type-service';
import { CategoryService } from '@/server/domains/vendors/category-service';
import { PrequalService } from '@/server/domains/vendors/prequal-service';
import { PrequalReviewService } from '@/server/domains/vendors/prequal-review-service';
import { PrequalLifecycle } from '@/server/domains/vendors/prequal-lifecycle';
import { RfqService } from '@/server/domains/vendors/rfq-service';
import { RfqPortalService } from '@/server/domains/vendors/rfq-portal-service';
import { RfqEvaluationService } from '@/server/domains/vendors/rfq-evaluation-service';
import { PurchaseOrderService } from '@/server/domains/vendors/po-service';
import { PurchaseOrderPortalService } from '@/server/domains/vendors/po-portal-service';
import { AdvancePaymentService } from '@/server/domains/vendors/advance-service';
import { RgnService } from '@/server/domains/vendors/rgn-service';
import { SupplierInvoicePortalService } from '@/server/domains/vendors/invoice-portal-service';
import { InvoiceLinesPortalService } from '@/server/domains/vendors/invoice-lines-service';
import { InvoiceProcessingService } from '@/server/domains/vendors/invoice-processing-service';
import { SupplierInvoiceEntryService } from '@/server/domains/vendors/invoice-entry-service';
import { SupplierInvoiceService } from '@/server/domains/vendors/invoice-service';
import { SupplierInvoicePostingService } from '@/server/domains/vendors/invoice-posting-service';
import { VendorPaymentService } from '@/server/domains/vendors/payment-service';
import { PayablesReportService } from '@/server/domains/vendors/payables-report-service';
import { PaymentRunService } from '@/server/domains/vendors/payment-run-service';
import { PaymentTermsService } from '@/server/domains/vendors/payment-terms-service';
import { CreditMemoPortalService } from '@/server/domains/vendors/credit-memo-portal-service';
import { CreditMemoService } from '@/server/domains/vendors/credit-memo-service';
import { PayablesFxService } from '@/server/domains/vendors/payables-fx-service';
import { EdiService } from '@/server/domains/vendors/edi-service';
import { ScorecardService } from '@/server/domains/vendors/scorecard-service';
import { LandedCostService } from '@/server/domains/vendors/landed-cost-service';
import { PlacesService } from '@/server/domains/places/service';
import { AsnService } from '@/server/domains/vendors/asn-service';
import { ContractService } from '@/server/domains/vendors/contract-service';
import { RequisitionService } from '@/server/domains/vendors/requisition-service';
import { PurchaseReturnService } from '@/server/domains/vendors/purchase-return-service';
import { StockReturnService } from '@/server/domains/vendors/stock-return-service';
import { VendorRefundService } from '@/server/domains/vendors/refund-service';
import { RateLimitService } from '@/server/kernel/rate-limit/service';
import { DoorMpesa } from '@/server/domains/delivery/door-mpesa';
import { amountDue } from '@/server/domains/orders/amount-due';
import { waitMessage } from '@/lib/rate-limit';
import { VendorInsightsService } from '@/server/domains/vendors/insights-service';
import { PettyCashService } from '@/server/domains/petty-cash/service';
import { TransactionLedgerService } from '@/server/domains/transactions/ledger-service';
import { TransactionReconcileService } from '@/server/domains/transactions/reconcile-service';
import { PaymentCallbackService } from '@/server/domains/payments/callback-service';
import { AccessControlService } from '@/server/domains/access-control/engine';
import { UsersAdminRepository } from '@/server/domains/users/repository';
import { seedAccessControl } from '@/server/domains/access-control/seed';
import { CatalogRepository, PaymentRecordsRepository } from '@/server/domains/catalog/repository';
import { UserSessionRepository } from '@/server/domains/auth/session-repository';
import { AuthTokenRepository } from '@/server/domains/auth/token-repository';
import { AccountService } from '@/server/domains/auth/account-service';
import { ProductImportService } from '@/server/domains/catalog/import-service';
import { MediaService } from '@/server/domains/media/service';
import { MediaPortRegistry } from '@/server/adapters/media/registry';
import { GEO_ADAPTERS, GeoPortRegistry } from '@/server/adapters/geo/registry';
import { GeoSettingsService } from '@/server/domains/geo/settings';
import { GeoService } from '@/server/domains/geo/service';
import { createDeliveryServices } from './delivery-wiring';
import type { DeliveryZones } from '@/server/domains/delivery/zones';
import type { DeliveryMethods } from '@/server/domains/delivery/methods';
import type { ChargePolicies } from '@/server/domains/delivery/charge-policies';
import type { DeliveryQuotes } from '@/server/domains/delivery/quote';
import type { DeliveryPlans } from '@/server/domains/delivery/plan';
import type { OrderCollections } from '@/server/domains/delivery/collection';
import type { DeliveryDocuments } from '@/server/domains/delivery/documents';
import type { StockReissue } from '@/server/domains/delivery/reissue';
import { DeliveryCostBooks } from '@/server/domains/delivery/cost-books';
import { OrderVisits } from '@/server/domains/delivery/visits';
import type { DeliverySlots } from '@/server/domains/delivery/slots';
import type { CourierAccounts } from '@/server/domains/delivery/courier-accounts';
import type { CourierSync } from '@/server/domains/delivery/courier-sync';
import { DeliverySla } from '@/server/domains/delivery/sla';
import { DeliveryReports } from '@/server/domains/delivery/reports';
import { CourierInvoices } from '@/server/domains/delivery/courier-invoices';
import { DeliverySlaNotices } from '@/server/domains/delivery/sla-notices';
import { DeliveryPush } from '@/server/domains/delivery/push';
import { QuoteAcceptanceNotices } from '@/server/domains/quotes/acceptance-notices';
import type { DeliveryTextSettings } from '@/server/domains/delivery/text-settings';
import { SmsAccounts } from '@/server/domains/sms/accounts';
import { DeliverySlaTexts } from '@/server/domains/delivery/sla-texts';
import type { PushPort } from '@/server/ports/push';
import { NoPushAdapter, WebPushAdapter } from '@/server/adapters/push/web-push.adapter';
import { pushRuntimeConfig } from '@/server/adapters/push/config';
import { RiderPins } from '@/server/domains/delivery/rider-pins';
import { RiderPay } from '@/server/domains/delivery/rider-pay';
import { DeliveryPerformanceReports } from '@/server/domains/delivery/performance';
import type { DeliveryCosts } from '@/server/domains/delivery/costs';
import { DoorHandIns } from '@/server/domains/delivery/door-hand-ins';
import type { DoorPayments } from '@/server/domains/delivery/door-payments';
import type { DoorWork } from '@/server/domains/delivery/door';
import type { RiderRuns } from '@/server/domains/delivery/rider-runs';
import type { DeliveryRiders } from '@/server/domains/delivery/riders';
import type { DeliveryRuns } from '@/server/domains/delivery/runs';
import type { DeliveryVehicles } from '@/server/domains/delivery/vehicles';
import type { CourierShipments } from '@/server/domains/delivery/shipments';
import type { TrackingLinks } from '@/server/domains/delivery/tracking-links';
import type { DeliveryMessages } from '@/server/domains/delivery/messages';
import type { TrackedOrders } from '@/server/domains/delivery/tracked-order';
import type { OrderDeliveries } from '@/server/domains/delivery/order-delivery';
import type { DeliveryBilling } from '@/server/domains/delivery/billing';
import { KraConfigRepository } from '@/server/domains/kra/repository';
import { KraConfigResolver } from '@/server/domains/kra/resolver';
import { EtimsTransmissionService } from '@/server/domains/kra/etims/transmission-service';
import { EtimsItemService } from '@/server/domains/kra/etims/item-service';
import { KraSigningPolicy } from '@/server/domains/kra/signing/policy';
import { DecisionLog } from '@/server/kernel/decision-log/service';
import { ReasonCodes } from '@/server/kernel/reason-codes/service';
import { NumberSeriesService } from '@/server/kernel/numbering/service';
import { createFinanceServices, type FinanceServices } from '@/server/domains/finance';
import { ProjectService } from '@/server/domains/projects/service';
import { createPaymentEngine, type PaymentEngine } from '@/server/domains/payments/engine';
import { orElse } from '@/lib/values';
import { PaymentClaims } from '@/server/domains/payments/payment-claims';
import { FinanceC2bConsumer } from '@/server/domains/finance/receivables/c2b-consumer';
import { CreditNoteService } from '@/server/domains/credit-notes/service';
import { DocumentSigningService } from '@/server/domains/kra/signing/service';
import { getWorkerUtils } from '@/server/queue/worker';

/** Installs/updates the job-queue schema once per process, before the first enqueue. */
let queueReady: Promise<void> | null = null;
function ensureQueueSchema(): Promise<void> {
  queueReady ??= getWorkerUtils()
    .then(async (utils) => {
      await utils.migrate();
    })
    .catch((error: unknown) => {
      queueReady = null;
      throw error;
    });
  return queueReady;
}

export interface AppContainer {
  db: DrizzleDb;
  invoicePdf: InvoicePdfPort;
  email: EmailPort;
  companySettings: CompanySettingsRepository;
  invoices: InvoiceService;
  branches: BranchRepository;
  organizations: OrganizationRepository;
  paymentRegistry: PaymentRegistry;
  paymentConfigs: PaymentConfigRepository;
  paymentAttempts: PaymentAttemptRepository;
  payments: PaymentService;
  orders: OrderRepository;
  orderSla: OrderSlaService;
  stockLocations: StockLocationService;
  stockBins: BinService;
  stockBinAssignments: BinAssignmentService;
  stockBinModes: BinModeService;
  stockBinStock: BinStockService;
  stockLots: StockLotService;
  stockPutawayRules: PutawayRuleService;
  stockRemovalRules: RemovalRuleService;
  stockBinIntegrity: BinIntegrityService;
  stockTasks: StockTaskService;
  stockHandlingUnits: HandlingUnitService;
  stockPicking: StockPickingService;
  stockReplenishment: ReplenishmentService;
  stockCountSchedules: CountScheduleService;
  stockBinReports: BinReportService;
  stockVelocity: VelocityService;
  stockLedger: StockLedger;
  stockAvailability: StockAvailability;
  stockShadow: StockShadow;
  stockSettings: StockSettingsService;
  stockReservations: StockReservations;
  stockTransfers: TransferService;
  stockCounts: CountService;
  stockAdjustments: AdjustmentService;
  stockCutover: StockCutover;
  users: UserRepository;
  usersAdmin: UsersAdminRepository;
  accessControl: AccessControlService;
  reports: ReportsService;
  /** The one door through which a registered report is produced (permissions, scope, cache, as-of, audit). */
  reportRunner: ReportRunner;
  /** Turns a registered report into a CSV, Excel or PDF file, records the download, and refuses what must not be exported. */
  reportExport: ReportExportService;
  /** Who ran or downloaded a sensitive report. */
  reportAudit: ReportAuditService;
  dimensions: DimensionRepository;
  units: UnitRepository;
  unitWriter: UnitWriteService;
  dimensionSets: DimensionSetService;
  customers: CustomerMasterService;
  /** Vendors: the master record, portal links and events (F-7). */
  vendors: VendorService;
  /** Countries, counties, cities and towns. */
  places: PlacesService;
  /** A vendor's own profile, documents and submission (portal side). */
  vendorProfile: VendorProfileService;
  /** Staff review of a submitted profile: verify documents, approve, send back, refuse. */
  vendorReview: VendorReviewService;
  vendorFiles: VendorFileStore;
  vendorNotifier: VendorNotifier;
  vendorReviewRequests: VendorReviewRequestService;
  /** Changes to an approved vendor's bank details, under change control. */
  vendorBank: VendorBankChangeService;
  vendorLifecycle: VendorLifecycleService;
  vendorExpiry: VendorExpiryService;
  vendorInvitations: VendorInvitationService;
  vendorDocumentTypes: VendorDocumentTypeService;
  /** Procurement categories, vendor prequalification, and the question "is this vendor qualified for that category". */
  categories: CategoryService;
  prequal: PrequalService;
  prequalReview: PrequalReviewService;
  prequalPanel: PrequalPanelService;
  vendorHome: VendorHomeService;
  prequalLifecycle: PrequalLifecycle;
  /** Requests for quotation: the document, the vendor's side, and the buyer's comparison and award. */
  rfqs: RfqService;
  rfqPortal: RfqPortalService;
  rfqEvaluation: RfqEvaluationService;
  /** Purchase orders, the vendor's view of them, and the advance payment document. */
  purchaseOrders: PurchaseOrderService;
  poPortal: PurchaseOrderPortalService;
  asns: AsnService;
  advances: AdvancePaymentService;
  /** The advance payment as a Finance document: the register, staff advances, recoveries and write-offs. */
  advanceDocs: AdvanceService;
  /** Documents waiting for approval that no workflow holds, so the Approvals inbox can list them too. */
  builtInPending: BuiltInPendingRegistry;
  /** Received goods notes: what arrived against an order, stock in, reversal, and received-not-invoiced. */
  rgns: RgnService;
  /** Supplier invoices: the vendor's own side, the staff pipeline, and booking to payables. */
  invoicePortal: SupplierInvoicePortalService;
  invoiceLines: InvoiceLinesPortalService;
  invoiceEntry: SupplierInvoiceEntryService;
  invoiceProcessing: InvoiceProcessingService;
  supplierInvoices: SupplierInvoiceService;
  invoicePosting: SupplierInvoicePostingService;
  /** Payment vouchers for invoices and advances, and what we owe (ageing, statements). */
  vendorPayments: VendorPaymentService;
  payeeVouchers: PayeeVoucherService;
  payableSources: PayableSourceRegistry;
  payablesReports: PayablesReportService;
  /** Payment runs: suggested from what is due, approved as one, released as a bank file or a cheque run. */
  paymentRuns: PaymentRunService;
  /** The rules of paying vendors: withholding codes, discount terms, payment accounts, tolerance, and certificates. */
  paymentTerms: PaymentTermsService;
  /** Credit notes from vendors: the vendor's side, and the staff pipeline that books them. */
  creditMemoPortal: CreditMemoPortalService;
  creditMemos: CreditMemoService;
  /** Petty cash: floats with a custodian and limits, small vouchers with receipts, and top-ups. */
  pettyCash: PettyCashService;
  /** Cross-vendor reports: commitments, performance, purchases and the watch list. */
  vendorInsights: VendorInsightsService;
  /** Request limits for sign-in, registration, mail forms and vendor uploads and submits. */
  rateLimits: RateLimitService;
  /** Money vendors pay back to us. */
  vendorRefunds: VendorRefundService;
  /** Goods sent back to vendors after they were received. */
  purchaseReturns: PurchaseReturnService;
  stockReturns: StockReturnService;
  /** Internal requests to buy, approved and turned into quotation requests or orders. */
  requisitions: RequisitionService;
  /** Contracts (blanket orders): agreed prices for a period, with limits, that orders are called off against. */
  contracts: ContractService;
  /** Freight, duty and similar charges added to what received goods cost. */
  landedCosts: LandedCostService;
  /** The vendor scorecard: weighted measures and people's ratings. */
  scorecards: ScorecardService;
  /** UBL documents: orders out, invoices in. */
  edi: EdiService;
  /** Foreign-currency payables: revaluation at today's rate, undone the next day. */
  payablesFx: PayablesFxService;
  transactionLedger: TransactionLedgerService;
  transactionReconcile: TransactionReconcileService;
  paymentCallbacks: PaymentCallbackService;
  catalog: CatalogRepository;
  paymentRecords: PaymentRecordsRepository;
  userSessions: UserSessionRepository;
  authTokens: AuthTokenRepository;
  accounts: AccountService;
  productImports: ProductImportService;
  media: MediaService;
  /** Map answers (places, distances, nearest) from whichever provider is chosen, with a built-in estimate to fall back on. */
  geo: GeoService;
  /** Which map service the company uses, how it is set up and how each has behaved. */
  geoSettings: GeoSettingsService;
  /** Delivery zones, their places, and finding the zone of an address or a pin. */
  deliveryZones: DeliveryZones;
  /** Which delivery methods each branch offers. */
  deliveryMethods: DeliveryMethods;
  /** The policies that work out delivery charges, and their life from draft to retired. */
  chargePolicies: ChargePolicies;
  /** The delivery charge for an order from a branch to a customer, with its trace. */
  deliveryQuotes: DeliveryQuotes;
  /** The branch that processes a delivered order, and its charge, decided together from the customer's pin or address. */
  deliveryPlans: DeliveryPlans;
  /** The delivery recorded on each order. */
  orderDeliveries: OrderDeliveries;
  orderCollections: OrderCollections;
  deliveryDocuments: DeliveryDocuments;
  stockReissue: StockReissue;
  deliveryRuns: DeliveryRuns;
  deliveryVehicles: DeliveryVehicles;
  deliveryRiders: DeliveryRiders;
  riderRuns: RiderRuns;
  doorWork: DoorWork;
  doorPayments: DoorPayments;
  deliveryCosts: DeliveryCosts;
  deliveryCostBooks: DeliveryCostBooks;
  deliveryReports: DeliveryReports;
  deliveryPerformance: DeliveryPerformanceReports;
  riderPay: RiderPay;
  riderPins: RiderPins;
  orderVisits: OrderVisits;
  deliverySlots: DeliverySlots;
  deliverySla: DeliverySla;
  deliverySlaNotices: DeliverySlaNotices;
  deliveryPush: DeliveryPush;
  deliverySlaTexts: DeliverySlaTexts;
  smsAccounts: SmsAccounts;
  courierInvoices: CourierInvoices;
  doorHandIns: DoorHandIns;
  doorMpesa: DoorMpesa;
  courierShipments: CourierShipments;
  courierAccounts: CourierAccounts;
  courierSync: CourierSync;
  trackingLinks: TrackingLinks;
  deliveryMessages: DeliveryMessages;
  deliveryTextSettings: DeliveryTextSettings;
  trackedOrders: TrackedOrders;
  /** How delivery is billed on invoices and at KRA. */
  deliveryBilling: DeliveryBilling;
  kraConfigs: KraConfigRepository;
  kraResolver: KraConfigResolver;
  etimsTransmission: EtimsTransmissionService;
  etimsItems: EtimsItemService;
  kraSigning: DocumentSigningService;
  creditNotes: CreditNoteService;
  decisionLog: DecisionLog;
  reasonCodes: ReasonCodes;
  numbering: NumberSeriesService;
  /** Chart of accounts, fiscal periods, posting setup, the posting engine, journals, ledger reports. */
  finance: FinanceServices;
  /** Work for a customer or for the company, with tasks and a budget. */
  projects: ProjectService;
  /** The doors payment platforms knock on, and the checks that decide whether a payment is real. */
  paymentEngine: PaymentEngine;
  paymentClaims: PaymentClaims;
  approvals: ApprovalEngine;
  approvalConfig: ApprovalConfigService;
  /** Parks actions that need approval and carries them out when approved. */
  approvalGate: ParkedActions;
  /** Prices lines from price lists, with the reasons. Read only. */
  pricing: PricingService;
  pricingConfig: PricingConfigService;
  priceGuard: PriceGuardService;
  priceGuardConfig: PriceGuardConfigService;
  discounts: DiscountService;
  discountConfig: DiscountConfigService;
  kits: KitService;
  kitConfig: KitConfigService;
  packageConfig: PackageConfigService;
  emailRoutes: EmailRouteService;
  quoteNotices: QuoteAcceptanceNotices;
  sellingSettings: SellingSettingsService;
  customerCreditSettings: CustomerCreditSettingsService;
  businessTime: BusinessTimeService;
  salesOrders: SalesOrderService;
  shifts: ShiftService;
  cashSales: CashSaleService;
  counterPrompts: TillPrompts;
  tillMpesa: TillMpesa;
  unverifiedMpesa: UnverifiedMpesa;
  staffDebtors: StaffDebtorService;
  postingGroups: PostingGroupService;
  bankGroups: BankGroupService;
  partialBilling: PartialBillingService;
  offlineSales: OfflineSaleService;
  vanSalesSettings: VanSalesSettingsService;
  vans: VanService;
  salesReps: RepService;
  salesRoutes: RouteService;
  vanDays: VanDayService;
  vanLoads: VanLoadService;
  vanRun: VanRunService;
  vanDrops: VanDropService;
  vanCash: VanCashService;
  vanCollections: VanCollectionService;
  vanReturns: VanReturnService;
  vanSettle: VanSettleService;
  vanOffline: VanOfflineService;
  salesReturns: SalesReturnsRegister;
  returnRequests: ReturnRequestService;
  vanReport: VanReportService;
  vanCommission: VanCommissionService;
  repApp: RepAppService;
  vanSales: VanSaleService;
  tillSettings: TillSettingsService;
  heldSales: HeldSaleService;
  counterCatalogue: CounterCatalogueService;
  counterReturns: CounterReturnService;
  orderDocuments: OrderDocumentsService;
  salesInvoices: SalesInvoiceService;
  packageShop: PackageShopService;
  packageOrders: PackageOrderService;
  preparation: PreparationService;
  packageGroups: PackageGroupService;
  packageQuoteRequests: PackageQuoteRequestService;
  rebates: RebateService;
  rebateConfig: RebateConfigService;
  loyalty: LoyaltyService;
  giftCards: GiftCardService;
  tenders: OrderTenderService;
  returns: ReturnReceiptService;
  insights: InsightsService;
  priceBook: PriceBookService;
}

function createEmailPort(): EmailPort {
  const { driver } = emailRuntimeConfig(process.env);
  if (driver === 'smtp') {
    return new ReservedDomainGuard(new NodemailerSmtpAdapter());
  }
  return new ConsoleEmailAdapter();
}

function createPushPort(): PushPort {
  const config = pushRuntimeConfig(process.env);
  return config === null ? new NoPushAdapter() : new WebPushAdapter(config);
}

function createPdfPort(): InvoicePdfPort {
  return new PdfKitInvoiceAdapter();
}

/**
 * Where the old numbering schemes left off, so the standard series carry on from there rather
 * than restarting at 1 (quotes had a counter; customers were numbered by counting them).
 */
async function legacyCounterStart(companyId: string, kind: string): Promise<number | null> {
  if (kind === 'sales_quote') {
    const [row] = await kernelDb
      .select({ next: salesQuoteSettings.nextQuoteNumber })
      .from(salesQuoteSettings)
      .where(eq(salesQuoteSettings.companyId, companyId))
      .limit(1);
    return row?.next ?? null;
  }
  if (kind === 'customer') {
    const [row] = await kernelDb
      .select({ count: sql<number>`count(*)::int` })
      .from(customers)
      .where(eq(customers.companyId, companyId));
    return (row?.count ?? 0) + 1;
  }
  return null;
}

/**
 * Number series run on two connection pools: the document's own transaction uses the main one,
 * while block reservation and first-use setup (which happen while that transaction is open) use
 * a small pool of their own, so numbering can never starve the transactions waiting on it.
 */
function createNumbering(decisionLog: DecisionLog, reasonCodes: ReasonCodes): NumberSeriesService {
  const setup = new NumberSeriesService(
    kernelDb,
    new DecisionLog(kernelDb),
    new ReasonCodes(kernelDb),
    { legacyStart: legacyCounterStart, counterDb: kernelDb, autoSetup: false },
  );
  return new NumberSeriesService(drizzleDb, decisionLog, reasonCodes, {
    legacyStart: legacyCounterStart,
    counterDb: kernelDb,
    setupService: setup,
    // A sale must not fail because a document has no branch: fiscal series that number per
    // branch use the company's default branch then.
    fallbackToDefaultBranch: true,
  });
}

let container: AppContainer | null = null;

export function getContainer(): AppContainer {
  if (container) return container;

  const invoicePdf = createPdfPort();
  const email = createEmailPort();
  const pushPort = createPushPort();
  const deliveryPush = new DeliveryPush(drizzleDb, pushPort);
  const companySettings = new CompanySettingsRepository(drizzleDb);
  // A new process learns the company's business time zone at once (read only; every request and job reads it again afterwards).
  void companySettings.getActive().then((row) => followBusinessTimeZone(row?.timezone)).catch(() => undefined);
  const invoices = new InvoiceService({
    db: drizzleDb,
    companySettings,
    invoicePdf,
    email,
  });
  const branches = new BranchRepository(drizzleDb);
  const organizations = new OrganizationRepository(drizzleDb);
  const paymentRegistry = new PaymentRegistry();
  const paymentConfigs = new PaymentConfigRepository(drizzleDb);
  const paymentAttempts = new PaymentAttemptRepository(drizzleDb);
  const payments = new PaymentService(drizzleDb, paymentRegistry, paymentConfigs, paymentAttempts);
  const orders = new OrderRepository(drizzleDb);
  const users = new UserRepository(drizzleDb);
  // Ensure deployment super-admin exists on first container boot.
  void users.ensureSuperAdminSeed().catch((err: unknown) => {
    console.error('[auth] super admin seed failed', err);
  });
  const usersAdmin = new UsersAdminRepository(drizzleDb);
  const accessControl = new AccessControlService(drizzleDb);
  // Bootstrap the permission catalog + system roles from code.
  void seedAccessControl(accessControl.repo).catch((err: unknown) => {
    console.error('[access-control] seed failed', err);
  });
  const reportsService = new ReportsService(drizzleDb, accessControl);
  const dimensions = new DimensionRepository(drizzleDb);
  const dimensionSets = new DimensionSetService(drizzleDb, dimensions);
  const units = new UnitRepository(drizzleDb);
  const unitWriter = new UnitWriteService(units);
  const transactionLedger = new TransactionLedgerService(drizzleDb);
  const transactionReconcile = new TransactionReconcileService(drizzleDb, transactionLedger);
  const customers = new CustomerMasterService(drizzleDb, dimensionSets, transactionLedger);
  const paymentCallbacks = new PaymentCallbackService(
    drizzleDb,
    paymentRegistry,
    paymentConfigs,
    paymentAttempts,
  );
  const catalog = new CatalogRepository(drizzleDb);
  const paymentRecords = new PaymentRecordsRepository(drizzleDb);
  const userSessions = new UserSessionRepository(drizzleDb);
  const authTokens = new AuthTokenRepository(drizzleDb);
  const accounts = new AccountService({
    db: drizzleDb,
    users,
    tokens: authTokens,
    email,
    companySettings,
  });

  const media = new MediaService(drizzleDb, new MediaPortRegistry());
  const kraConfigs = new KraConfigRepository(drizzleDb);
  const kraResolver = new KraConfigResolver(branches, kraConfigs);
  const etimsTransmission = new EtimsTransmissionService(drizzleDb, kraResolver);
  const etimsItems = new EtimsItemService(drizzleDb, kraResolver, branches);
  const kraSigning = new DocumentSigningService(
    drizzleDb,
    new KraSigningPolicy(branches, kraConfigs, kraResolver, {
      taxAuthorityOf: async (companyId) => {
        const company = await companySettings.ensureSeeded();
        return company.id === companyId ? company.taxAuthority : null;
      },
    }),
    etimsItems,
    etimsTransmission,
  );
  const decisionLog = new DecisionLog(drizzleDb);
  const smsAccounts = new SmsAccounts(drizzleDb, decisionLog, undefined);
  const deliverySlaTexts = new DeliverySlaTexts(drizzleDb, smsAccounts, companySettings);
  const reasonCodes = new ReasonCodes(drizzleDb);
  const numbering = createNumbering(decisionLog, reasonCodes);
  const creditNotes = new CreditNoteService(drizzleDb, kraSigning, numbering);
  const vendors = new VendorService(drizzleDb, numbering);
  const vendorFiles = new VendorFileStore(drizzleDb);
  const stockLocations = new StockLocationService(drizzleDb);
  const stockBins = new BinService(drizzleDb, decisionLog);
  const stockBinAssignments = new BinAssignmentService(drizzleDb, decisionLog);
  const stockBinModes = new BinModeService(drizzleDb, decisionLog);
  const stockBinStock = new BinStockService(drizzleDb);
  const stockLots = new StockLotService(drizzleDb, decisionLog);
  const stockPutawayRules = new PutawayRuleService(drizzleDb, decisionLog);
  const stockRemovalRules = new RemovalRuleService(drizzleDb, decisionLog);
  const stockBinIntegrity = new BinIntegrityService(drizzleDb);
  const stockLedger = new StockLedger(drizzleDb);
  const stockCounts = new CountService({ db: drizzleDb, ledger: stockLedger, numbering, decisionLog });
  const stockTasks = new StockTaskService(drizzleDb, numbering, decisionLog, stockCounts);
  const stockHandlingUnits = new HandlingUnitService(drizzleDb, numbering);
  const stockReplenishment = new ReplenishmentService(drizzleDb, stockTasks);
  stockTasks.afterPick = async (companyId, locationId, productId, actor) => {
    await stockReplenishment.scan(companyId, actor, { locationId, productId });
  };
  const stockShadow = new StockShadow(drizzleDb, stockLocations);
  const geoCompanyId = async (): Promise<string> => (await companySettings.ensureSeeded()).id;
  const geoSettings = new GeoSettingsService(drizzleDb, decisionLog, geoCompanyId);
  const geo = new GeoService(new GeoPortRegistry(process.env, GEO_ADAPTERS, geoSettings.selection), undefined, (event) => {
    void geoCompanyId().then((id) => geoSettings.record(id, event)).catch(() => undefined);
  });
  const stockReservations = new StockReservations(drizzleDb, stockLedger, decisionLog);
  const rateLimits = new RateLimitService(drizzleDb);
  const deliveryServices = createDeliveryServices({ db: drizzleDb, decisionLog, geo, companySettings, numbering, stockReservations, email, sms: smsAccounts, usersAdmin, customers });
  const orderSla = new OrderSlaService(drizzleDb, new OrderSlaNotifier(email, companySettings));
  const vendorNotifier = new VendorNotifier(drizzleDb, email, companySettings);
  const prequalLifecycle = new PrequalLifecycle(drizzleDb, vendorNotifier);
  const rfqService = new RfqService(drizzleDb, numbering, prequalLifecycle, vendorNotifier);
  const advancePayments = new AdvancePaymentService(drizzleDb, vendorNotifier, numbering);
  const vendorProfileService = new VendorProfileService(drizzleDb, vendorFiles, vendorNotifier);
  const purchaseOrderService = new PurchaseOrderService(drizzleDb, numbering, prequalLifecycle, vendorNotifier);
  const finance = createFinanceServices(drizzleDb, decisionLog, { numbering, reasons: reasonCodes, paymentConfigs, payments });
  const rgnService = new RgnService(drizzleDb, numbering, finance.fx, vendorNotifier, vendorFiles);
  const invoicePortal = new SupplierInvoicePortalService(drizzleDb, numbering, vendorFiles, advancePayments, vendorNotifier);
  const payablesFx = new PayablesFxService(drizzleDb, finance.engine, finance.fx);
  const payablesReports = new PayablesReportService(drizzleDb, finance.vendorLedger, payablesFx);
  // Reports produced through the registry. Each executor calls the same service its screen calls.
  const companyId = async (): Promise<string> => (await companySettings.ensureSeeded()).id;
  const reportAudit = new ReportAuditService(drizzleDb, companyId);
  const reportRunner = new ReportRunner({
    access: accessControl,
    audit: reportAudit,
    executors: [
      registerExecutor(overviewExecutor(reportsService)),
      registerExecutor(receivablesAgeingExecutor({ companyId, ledger: finance.customerLedger })),
      registerExecutor(payablesAgeingExecutor({ companyId, payables: payablesReports })),
      ...salesExecutors({ db: drizzleDb }),
      ...financialExecutors({ db: drizzleDb, companyId }),
      ...inventoryExecutors({ db: drizzleDb }),
      ...collectionsExecutors({ db: drizzleDb }),
    ],
  });
  const reportExport = new ReportExportService({
    runner: reportRunner,
    access: accessControl,
    audit: reportAudit,
    companyName: async () => {
      const company = await companySettings.ensureSeeded();
      return company.tradingName.trim() === '' ? company.legalName : company.tradingName;
    },
    brand: async (family) => {
      const company = await companySettings.ensureSeeded();
      const show = headingFor(resolveReportPrint(company.uiConfig.reportPrint, reportModuleCodes()), family);
      const { logoUrl, ...block } = brandBlock(toCompanyProfile(company), show);
      return { ...block, logoPath: resolveLocalLogoPath(logoUrl) };
    },
  });
  const vendorInsights = new VendorInsightsService(drizzleDb);
  const vendorPaymentService = new VendorPaymentService(drizzleDb, numbering, finance.engine, finance.vendorLedger, advancePayments, finance.fx, vendorNotifier);
  const payableSources = new PayableSourceRegistry().register(manualSource).register(pettyCashTopUpSource).register(advancePaymentSource);
  const payeeVouchers = new PayeeVoucherService(drizzleDb, numbering, finance.engine, payableSources, async (tx, companyId) => await vendorPaymentService.thresholdCents(tx, companyId));
  vendorPaymentService.usePayeeVouchers(payeeVouchers);
  payeeVouchers.useApprovalGate(async (tx, input) => { await vendorApprovals.submit(tx, { ...input, trigger: 'vendor.payment' }); });
  const advanceDocs = new AdvanceService(drizzleDb, numbering, finance.engine, advancePayments, finance.vendorLedger);
  // A staff advance is paid by a payment voucher to the person: written here as a draft and sent for approval when the company's controls allow.
  advanceDocs.useDesk({
    async write(ctx, input) {
      const saved = await payeeVouchers.saveDraft(ctx, null, { payeeType: 'employee', payeeRef: input.payeeRef, payeeName: input.payeeName, methodId: input.methodId, destination: '', narration: input.description }, [{ sourceType: ADVANCE_SOURCE, sourceId: input.advanceId, description: input.description, amount: input.amount, glAccountId: null }]);
      return { voucherId: saved.id };
    },
  });
  const pettyCash = new PettyCashService(drizzleDb, numbering, finance.engine, finance.vendorLedger);
  pettyCash.useApprovalGate({ submit: async (tx, input) => { await vendorApprovals.submit(tx, { ...input, trigger: 'petty_cash.voucher' }); }, refuseIfHeld: async (tx, companyId, id) => await vendorApprovals.refuseIfHeld(tx, companyId, 'petty_cash_voucher', id) });
  // A top-up is paid by a payment voucher: written here as a draft payment to the float and sent for approval when the company's controls allow.
  pettyCash.useVoucherDesk({
    async write(ctx, input) {
      const saved = await payeeVouchers.saveDraft(ctx, null, { payeeType: 'custodian', payeeRef: input.floatId, payeeName: input.payeeName, methodId: input.methodId, destination: '', narration: input.description }, [{ sourceType: PETTY_TOP_UP, sourceId: input.replenishmentId, description: input.description, amount: input.amount, glAccountId: null }]);
      try {
        await vendorPaymentService.submit(ctx, saved.id);
      } catch (error) {
        // A voucher that needs more before it can go (a document, a second look) stays a draft for Finance to finish.
        if (!(error instanceof FinanceError)) throw error;
      }
      return { voucherId: saved.id };
    },
    async cancel(ctx, voucherId, reason) {
      await vendorPaymentService.cancel(ctx, voucherId, reason);
    },
  });
  vendorPaymentService.useRemittanceAdvice(remittanceAdviceMaker({ db: drizzleDb, payments: vendorPaymentService, profile: () => companySettings.getProfile() }));
  vendorPaymentService.useDestinationOpener((blob) => vendorProfileService.openBankNumber(blob));
  vendorPaymentService.useStatementMatcher(async (tx, ctx, lineId, entryId) => await finance.bankStatements.matchEntriesIn(tx, ctx, lineId, [entryId], 'vendor_payment'));
  const paymentEngine = createPaymentEngine({ db: drizzleDb, registry: paymentRegistry, payments, consumer: new FinanceC2bConsumer(drizzleDb, finance.receipts) });
  const paymentClaims = new PaymentClaims({
    db: drizzleDb,
    payments,
    engine: () => paymentEngine,
    orders,
    rateLimits,
    branch: async () => {
      const company = await companySettings.ensureSeeded();
      return (await organizations.ensureDefaultOrgAndBranch(company.id, orElse(company.tradingName, company.legalName))).branch;
    },
  });
  // The finance side asks banks for statements through the payment engine.
  finance.statementPulls.source = paymentEngine;
  paymentEngine.payoutConsumer = {
    finished: async (op) => {
      if (op.subjectType === 'refund') await finance.refunds.onAutomaticPayoutFinished(op);
      if (op.subjectType === 'vendor_payment') await vendorPaymentService.onAutomaticPayoutFinished(op);
    },
  };

  const approvals = new ApprovalEngine(drizzleDb, decisionLog, reasonCodes);
  const approvalGate = new ParkedActions(drizzleDb, approvals);
  const pricing = new PricingService(drizzleDb);
  const priceGuard = new PriceGuardService(drizzleDb, accessControl);
  const discounts = new DiscountService(drizzleDb, pricing, priceGuard);
  const kits = new KitService(drizzleDb);
  const rebates = new RebateService(drizzleDb, priceGuard, pricing);
  const loyalty = new LoyaltyService(drizzleDb, decisionLog, reasonCodes, finance.fx);
  const giftCards = new GiftCardService(drizzleDb, decisionLog, reasonCodes, finance.fx);
  const packageConfig = new PackageConfigService(drizzleDb, decisionLog, reasonCodes);
  const emailRoutes = new EmailRouteService(drizzleDb, decisionLog, reasonCodes, companySettings);
  const sellingSettings = new SellingSettingsService(drizzleDb, decisionLog, reasonCodes);
  const customerCreditSettings = new CustomerCreditSettingsService(drizzleDb, decisionLog, reasonCodes);
  const businessTime = new BusinessTimeService(drizzleDb, decisionLog, reasonCodes);
  const packageShop = new PackageShopService(drizzleDb, packageConfig, deliveryServices.stockSettings, deliveryServices.stockAvailability);
  const packageOrders = new PackageOrderService(drizzleDb, packageShop);
  const orderDocuments = new OrderDocumentsService(drizzleDb);
  const shifts = new ShiftService(drizzleDb, decisionLog, reasonCodes, numbering, approvals, async () => (await import('@/server/di/container')).getContainer().finance);
  const salesInvoices = new SalesInvoiceService(drizzleDb, invoices);
  const salesOrders = new SalesOrderService(drizzleDb, sellingSettings, packageOrders, customers, branches, customerCreditSettings, finance.customerLedger);
  const counterReturns = new CounterReturnService(drizzleDb, shifts, async () => (await import('@/server/di/container')).getContainer());
  const partialBilling = new PartialBillingService(drizzleDb, decisionLog, reasonCodes, numbering, async (billingId) => await (await import('@/server/di/container')).getContainer().kraSigning.processOrderBillingDocument({ billingId }));
  const cashSales = new CashSaleService(drizzleDb, decisionLog, shifts, salesOrders, async () => (await import('@/server/di/container')).getContainer());
  const tillSettings = new TillSettingsService(drizzleDb);
  const heldSales = new HeldSaleService(drizzleDb, shifts);
  const counterCatalogue = new CounterCatalogueService(drizzleDb);
  const counterPrompts = new TillPrompts(drizzleDb, shifts, cashSales, salesOrders, {
    // Loaded when used: starting a payment reads the container, so it is not imported while the container is being made.
    start: async (input) => await (await import('@/server/domains/payments/start-payment')).startOrderPayment(input),
    limit: async (rule, subject) => {
      const verdict = await rateLimits.hit(rule, subject);
      return verdict.allowed ? null : waitMessage(verdict.retryAfterSeconds);
    },
  });
  const tillMpesa = new TillMpesa(drizzleDb, shifts, cashSales, () => paymentEngine, {
    limit: async (rule, subject) => {
      const verdict = await rateLimits.hit(rule, subject);
      return verdict.allowed ? null : waitMessage(verdict.retryAfterSeconds);
    },
  });
  const staffDebtors = new StaffDebtorService(drizzleDb, finance.engine);
  const bankGroups = new BankGroupService(drizzleDb);
  const postingGroups = new PostingGroupService(drizzleDb, { bank: bankGroups, staff: staffDebtors, items: new ItemPostingGroupService(drizzleDb, decisionLog, finance.postingSetup, finance.engine) });
  // A posting group change planned for a date is carried out when the date comes, even if nobody opens a screen: checked every ten minutes while the server runs.
  const timers = globalThis as { __postingGroupTimer?: ReturnType<typeof setInterval> };
  if (process.env.VITEST === undefined && process.env.NODE_ENV !== 'test' && timers.__postingGroupTimer === undefined) {
    let warned = false;
    timers.__postingGroupTimer = setInterval(
      () =>
        void postingGroups.applyDue().catch((error: unknown) => {
          const missing = (error as { cause?: { code?: string } }).cause?.code === '42P01';
          if (missing && warned) return;
          warned = missing;
          console.error(missing ? '[posting groups] the database has not been migrated yet (run pnpm db:migrate); planned changes wait' : '[posting groups] due changes', missing ? '' : error);
        }),
      10 * 60_000,
    );
    timers.__postingGroupTimer.unref();
  }
  const unverifiedMpesa = new UnverifiedMpesa(drizzleDb, () => paymentEngine, staffDebtors);
  cashSales.unverified = unverifiedMpesa;
  tillMpesa.unverified = unverifiedMpesa;
  unverifiedMpesa.proof = async (companyId, userId, setup, amount, code, limited, rule) => await tillMpesa.proof(companyId, userId, setup, amount, code, limited, rule);
  unverifiedMpesa.topUp = async (ctx, item, extra, statementLineId) => {
    const [first] = await drizzleDb.select({ customerId: customerReceipts.customerId, branchId: customerReceipts.branchId, payerName: customerReceipts.payerName }).from(customerReceipts).where(eq(customerReceipts.id, item.receiptId ?? '')).limit(1);
    if (first === undefined) throw new Error('The receipt this payment was collected on could not be found.');
    const made = await finance.receipts.create(ctx, { customerId: first.customerId, paymentMethodId: item.methodId, amount: extra.toFixed(2), externalReference: `${item.code}+`, payerName: first.payerName, branchId: first.branchId, source: 'bank_statement', sourceRef: `statement_line:${statementLineId}`, narration: `More than was collected on ${item.code}, found on the bank statement`, idempotencyKey: `unverified-extra:${item.id}` });
    await finance.receipts.post(ctx, made.id, { allocate: 'oldest_first' });
  };
  finance.receipts.typedCode = async (companyId, userId, methodId, amount, reference) => await unverifiedMpesa.gate(companyId, userId, methodId, amount, reference);
  cashSales.proof = async (companyId, userId, setup, amount, code, limited, rule) => await tillMpesa.proof(companyId, userId, setup, amount, code, limited, rule);
  // A statement of the till's account settles what waits on it.
  finance.bankStatements.afterImport = async (ctx, bankAccountId) => {
    await unverifiedMpesa.settle(ctx, bankAccountId);
  };
  const offlineSales = new OfflineSaleService(drizzleDb, decisionLog, reasonCodes, shifts, cashSales);
  const vanSalesSettings = new VanSalesSettingsService(drizzleDb, decisionLog, reasonCodes);
  const vans = new VanService(drizzleDb, decisionLog);
  const salesReps = new RepService(drizzleDb, decisionLog);
  const salesRoutes = new RouteService(drizzleDb, decisionLog, vanSalesSettings);
  const vanDays = new VanDayService(drizzleDb, decisionLog, numbering, vanSalesSettings);
  const stockTransfers = new TransferService({ db: drizzleDb, ledger: stockLedger, numbering, decisionLog });
  const vanDrops = new VanDropService(drizzleDb, decisionLog, deliveryServices.orderDeliveries, stockReservations, deliveryServices.deliveryDocuments);
  const vanLoads = new VanLoadService(drizzleDb, decisionLog, stockTransfers, vanDrops, vanSalesSettings);
  const vanSettle = new VanSettleService(drizzleDb, decisionLog, stockTransfers, shifts, vanSalesSettings, vanLoads);
  const vanCash = new VanCashService(drizzleDb, decisionLog, shifts, vanSalesSettings);
  const vanReturns = new VanReturnService(drizzleDb, decisionLog, counterReturns);
  const repApp = new RepAppService(drizzleDb);
  const vanCollections = new VanCollectionService(drizzleDb, decisionLog, finance, shifts, cashSales, vanSalesSettings, vanCash);
  const vanRun = new VanRunService(drizzleDb, decisionLog, shifts, vanDays, vanSalesSettings);
  const vanSales = new VanSaleService(drizzleDb, decisionLog, cashSales, salesOrders, vanSalesSettings, counterPrompts, vanCash);
  const vanReport = new VanReportService(drizzleDb);
  const vanCommission = new VanCommissionService(drizzleDb, decisionLog, reasonCodes, vanReport);
  const salesReturns = new SalesReturnsRegister(drizzleDb);
  const returnReceipts = new ReturnReceiptService(drizzleDb, decisionLog, numbering, reasonCodes);
  const returnRequests = new ReturnRequestService(drizzleDb, () => creditNotes, decisionLog, () => returnReceipts, (companyId) => finance.setup.returnCreditTiming(companyId));
  // A return credited after its goods are counted in is credited the moment the count is complete or closed.
  returnReceipts.counted = (a, receiptId) => returnRequests.creditForReceipt(a, receiptId);
  const vanOffline = new VanOfflineService(drizzleDb, decisionLog, reasonCodes, vanDays, vanLoads, vanRun, vanSales, cashSales, salesOrders, vanCollections, vanReturns);
  const preparation = new PreparationService(drizzleDb);
  const packageGroups = new PackageGroupService(drizzleDb, packageShop, packageOrders);
  const packageQuoteRequests = new PackageQuoteRequestService(drizzleDb, packageShop, packageOrders);
  const insights = new InsightsService(drizzleDb, priceGuard, packageConfig);
  const pricingConfig = new PricingConfigService(
    drizzleDb,
    decisionLog,
    reasonCodes,
    pricing,
    approvals,
    approvalGate,
  );
  container = {
    db: drizzleDb,
    invoicePdf,
    email,
    companySettings,
    invoices,
    branches,
    organizations,
    paymentRegistry,
    paymentConfigs,
    paymentAttempts,
    payments,
    orders,
    orderSla,
    stockLocations,
    stockBins,
    stockBinAssignments,
    stockBinModes,
    stockBinStock,
    stockLots,
    stockPutawayRules,
    stockRemovalRules,
    stockBinIntegrity,
    stockLedger,
    stockAvailability: deliveryServices.stockAvailability,
    stockShadow,
    stockSettings: deliveryServices.stockSettings,
    stockReservations,
    stockTransfers,
    stockCounts,
    stockTasks,
    stockHandlingUnits,
    stockPicking: new StockPickingService(drizzleDb, stockTasks),
    stockReplenishment,
    stockCountSchedules: new CountScheduleService(drizzleDb, stockCounts, decisionLog),
    stockBinReports: new BinReportService(drizzleDb),
    stockVelocity: new VelocityService(drizzleDb, decisionLog),
    stockAdjustments: new AdjustmentService({ db: drizzleDb, ledger: stockLedger, numbering, decisionLog }),
    stockCutover: new StockCutover(drizzleDb, stockShadow, stockLocations, decisionLog),
    users,
    usersAdmin,
    accessControl,
    reports: reportsService,
    reportRunner,
    reportExport,
    reportAudit,
    dimensions,
    units,
    unitWriter,
    dimensionSets,
    customers,
    vendors,
    places: new PlacesService(drizzleDb),
    vendorProfile: vendorProfileService,
    vendorReview: new VendorReviewService(drizzleDb, vendors, reasonCodes, vendorNotifier),
    vendorReviewRequests: new VendorReviewRequestService(drizzleDb, vendorFiles, vendorNotifier),
    vendorFiles,
    vendorNotifier,
    vendorBank: new VendorBankChangeService(drizzleDb, vendorNotifier),
    vendorLifecycle: new VendorLifecycleService(drizzleDb, finance.vendorLedger, reasonCodes, vendorNotifier),
    vendorExpiry: new VendorExpiryService(drizzleDb, vendorNotifier),
    vendorInvitations: new VendorInvitationService(drizzleDb, users, authTokens, vendorNotifier),
    vendorDocumentTypes: new VendorDocumentTypeService(drizzleDb),
    categories: new CategoryService(drizzleDb),
    prequal: new PrequalService(drizzleDb, vendorNotifier),
    prequalReview: new PrequalReviewService(drizzleDb, reasonCodes, vendorNotifier),
    prequalPanel: new PrequalPanelService(drizzleDb, accessControl),
    vendorHome: new VendorHomeService(drizzleDb),
    prequalLifecycle,
    rfqs: rfqService,
    rfqPortal: new RfqPortalService(drizzleDb, prequalLifecycle, vendorNotifier),
    rfqEvaluation: new RfqEvaluationService(drizzleDb, rfqService, reasonCodes, vendorNotifier),
    purchaseOrders: purchaseOrderService,
    poPortal: new PurchaseOrderPortalService(drizzleDb, purchaseOrderService, rgnService),
    asns: new AsnService(drizzleDb),
    advances: advancePayments,
    advanceDocs,
    builtInPending: pendingApprovalSources(drizzleDb).reduce((r, s) => r.register(s), new BuiltInPendingRegistry()),
    rgns: rgnService,
    invoicePortal,
    invoiceLines: new InvoiceLinesPortalService(drizzleDb, advancePayments),
    invoiceEntry: new SupplierInvoiceEntryService(drizzleDb, invoicePortal),
    invoiceProcessing: new InvoiceProcessingService(drizzleDb),
    supplierInvoices: new SupplierInvoiceService(drizzleDb, vendorNotifier),
    invoicePosting: new SupplierInvoicePostingService(drizzleDb, numbering, finance.engine, finance.postingSetup, finance.vendorLedger, finance.fx, vendorNotifier),
    vendorPayments: vendorPaymentService,
    payeeVouchers,
    payableSources,
    paymentTerms: new PaymentTermsService(drizzleDb, vendors),
    creditMemoPortal: new CreditMemoPortalService(drizzleDb, numbering, vendorFiles, vendorNotifier),
    vendorInsights,
    rateLimits,
    purchaseReturns: new PurchaseReturnService(drizzleDb, numbering, vendorNotifier),
    stockReturns: new StockReturnService(drizzleDb, numbering, vendorNotifier),
    contracts: new ContractService(drizzleDb, numbering, vendorNotifier),
    landedCosts: new LandedCostService(drizzleDb, numbering),
    scorecards: new ScorecardService(drizzleDb, vendorInsights),
    edi: new EdiService(drizzleDb, invoicePortal),
    payablesFx,
    requisitions: new RequisitionService(drizzleDb, numbering, rfqService, purchaseOrderService, vendorNotifier),
    vendorRefunds: new VendorRefundService(drizzleDb, numbering, finance.engine, finance.vendorLedger, vendorNotifier),
    pettyCash,
    creditMemos: new CreditMemoService(drizzleDb, finance.engine, finance.postingSetup, finance.vendorLedger, vendorNotifier),
    paymentRuns: new PaymentRunService(drizzleDb, numbering, vendorPaymentService, (blob) => vendorProfileService.openBankNumber(blob)),
    payablesReports,
    transactionLedger,
    transactionReconcile,
    paymentCallbacks,
    catalog,
    paymentRecords,
    userSessions,
    authTokens,
    accounts,
    productImports: new ProductImportService(drizzleDb, ensureQueueSchema, media, {
      numbering: () => numbering,
      companyId: async () => (await companySettings.ensureSeeded()).id,
    }),
    media,
    geo,
    geoSettings,
    deliveryZones: deliveryServices.deliveryZones,
    deliveryMethods: deliveryServices.deliveryMethods,
    chargePolicies: deliveryServices.chargePolicies,
    deliveryQuotes: deliveryServices.deliveryQuotes,
    deliveryPlans: deliveryServices.deliveryPlans,
    orderDeliveries: deliveryServices.orderDeliveries,
    orderCollections: deliveryServices.orderCollections,
    deliveryDocuments: deliveryServices.deliveryDocuments,
    stockReissue: deliveryServices.stockReissue,
    deliveryRuns: deliveryServices.deliveryRuns,
    deliveryRiders: deliveryServices.deliveryRiders,
    riderRuns: deliveryServices.riderRuns,
    doorWork: deliveryServices.doorWork,
    doorPayments: deliveryServices.doorPayments,
    deliveryCosts: deliveryServices.deliveryCosts,
    deliveryCostBooks: new DeliveryCostBooks(drizzleDb, decisionLog, finance.engine, numbering),
    deliveryReports: new DeliveryReports(drizzleDb),
    deliveryPerformance: new DeliveryPerformanceReports(drizzleDb),
    riderPay: new RiderPay(drizzleDb),
    riderPins: new RiderPins(drizzleDb, decisionLog, deliveryServices.deliveryRiders),
    orderVisits: new OrderVisits(drizzleDb, decisionLog, stockLedger, undefined, deliveryServices.deliveryMessages),
    deliverySlots: deliveryServices.deliverySlots,
    deliverySla: new DeliverySla(drizzleDb, decisionLog, undefined, deliveryPush, deliverySlaTexts),
    deliverySlaNotices: new DeliverySlaNotices(drizzleDb, email, companySettings),
    deliveryPush,
    smsAccounts,
    deliverySlaTexts,
    courierInvoices: new CourierInvoices(drizzleDb, decisionLog),
    doorHandIns: new DoorHandIns(drizzleDb, decisionLog, finance.engine, numbering),
    doorMpesa: new DoorMpesa(drizzleDb, {
      // Loaded when used: starting a payment reads the container, so it is not imported while the container is being made.
      start: async (input) => await (await import('@/server/domains/payments/start-payment')).startOrderPayment(input),
      amountDue: async (orderId) => {
        const order = await orders.getById(orderId);
        return order === null ? null : amountDue(order);
      },
      limit: async (rule, subject) => {
        const verdict = await rateLimits.hit(rule, subject);
        return verdict.allowed ? null : waitMessage(verdict.retryAfterSeconds);
      },
    }),
    courierShipments: deliveryServices.courierShipments,
    courierAccounts: deliveryServices.courierAccounts,
    deliveryVehicles: deliveryServices.deliveryVehicles,
    courierSync: deliveryServices.courierSync,
    trackingLinks: deliveryServices.trackingLinks,
    deliveryMessages: deliveryServices.deliveryMessages,
    deliveryTextSettings: deliveryServices.deliveryTextSettings,
    trackedOrders: deliveryServices.trackedOrders,
    deliveryBilling: deliveryServices.deliveryBilling,
    kraConfigs,
    kraResolver,
    etimsTransmission,
    etimsItems,
    kraSigning,
    creditNotes,
    decisionLog,
    reasonCodes,
    numbering,
    finance,
    projects: new ProjectService(drizzleDb, decisionLog, numbering),
    paymentEngine,
    paymentClaims,
    approvals,
    approvalConfig: new ApprovalConfigService(drizzleDb, decisionLog, reasonCodes),
    approvalGate,
    pricing,
    priceGuard,
    priceGuardConfig: new PriceGuardConfigService(drizzleDb, decisionLog, reasonCodes, priceGuard),
    pricingConfig,
    discounts,
    kits,
    kitConfig: new KitConfigService(drizzleDb, decisionLog, reasonCodes, kits),
    packageConfig,
    emailRoutes,
    quoteNotices: new QuoteAcceptanceNotices(drizzleDb, email, emailRoutes, smsAccounts, pushPort),
    sellingSettings,
    customerCreditSettings,
    businessTime,
    salesOrders,
    shifts,
    cashSales,
    counterPrompts,
    tillMpesa,
    unverifiedMpesa,
    staffDebtors,
    postingGroups,
    bankGroups,
    partialBilling,
    offlineSales,
    vanSalesSettings,
    vans,
    salesReps,
    salesRoutes,
    vanDays,
    vanLoads,
    vanRun,
    vanDrops,
    vanCash,
    vanCollections,
    vanReturns,
    vanSettle,
    vanOffline,
    salesReturns,
    returnRequests,
    vanReport,
    vanCommission,
    repApp,
    vanSales,
    tillSettings,
    heldSales,
    counterCatalogue,
    counterReturns,
    orderDocuments,
    salesInvoices,
    packageShop,
    packageOrders,
    preparation,
    packageGroups,
    packageQuoteRequests,
    rebates,
    rebateConfig: new RebateConfigService(drizzleDb, decisionLog, reasonCodes, rebates, approvals),
    loyalty,
    giftCards,
    returns: returnReceipts,
    tenders: new OrderTenderService(drizzleDb, decisionLog, giftCards, loyalty, rebates, () => finance.wallets),
    discountConfig: new DiscountConfigService(
      drizzleDb,
      decisionLog,
      reasonCodes,
      discounts,
      pricing,
      pricingConfig,
      approvals,
      insights,
    ),
    insights,
    priceBook: new PriceBookService(drizzleDb, pricing, priceGuard, discounts),
  };
  registerApprovalHandlers(approvals, approvalGate);

  return container;
}

/** Test helper — reset composition root between suites. */
export function resetContainer(): void {
  container = null;
}
