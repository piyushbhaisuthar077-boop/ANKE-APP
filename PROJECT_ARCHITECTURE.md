# ANKE CLOUD OS — 98-RULE MASTER ARCHITECTURE CONSTITUTION

> **ENFORCEMENT MANDATE:** This document is the permanent, binding technical and functional constitution of **Anke Cloud OS**. Every future engineering task, feature module, UI component, refactor, and bug fix **MUST** read this file first (Rule 7) and comply strictly with Rules 1–98 as well as all entries in the **`CUSTOM AMENDMENTS & NEW RULES (Rule 99+)`** section at the bottom. Violations of core invariants (palette, keyboard engine, double-entry balance, `.anke` encryption, brand isolation, or `index.html` protection) are strictly prohibited.

---

## 1. CORE ARCHITECTURE, DESIGN SYSTEM, VAULT SECURITY & BRAND ISOLATION
*(Rules 1–7 & Rules 65–67)*

- **Rule 1 — Unified UI Shell (`src/ui/anke-ui-kit.ts`):** Every application screen (Dashboard, Masters, Vouchers, Inventory, Statutory, and Reports) must mount inside the single unified Anke Cloud OS workspace shell rendered via `src/ui/anke-ui-kit.ts`: consistent left navigation/voucher sidebar, top contextual shortcut bar, context-aware right-hand docked selection list (which opens on lookup focus and auto-closes on non-lookup focus), and a single unified bottom footer bar. Never create duplicate sidebars, duplicate footers, or floating quick-action cards that conflict with the shell.
- **Rule 2 — Fixed 60-30-10 Matte Corporate Palette (`src/ui/anke-theme.css`):** Strictly enforce the matte corporate visual identity defined in `src/ui/anke-theme.css`:
  - **60% Base Canvas:** Matte Ivory (`#FDFBF7`) with warm hairline borders (`#DFD8C8` / `#EFEAE0`)
  - **30% Structural Surfaces & Typography:** Charcoal Grey (`#333333` / `#2C2C2C`)
  - **10% Primary Brand Accent:** Rich Maroon (`#800000`, hover `#660000`)
  - **Focus & Highlight Accent:** Soft Gold (`#D4AF37`)
  - Never introduce neon gradients, glassmorphism, dark-mode overrides, or off-palette brand colors inside the accounting workspace.
- **Rule 3 — Universal 4-Way Keyboard Engine:** Keyboard behavior must remain 100% identical across Dashboards, Vouchers, Masters, and Reports:
  - `↑` / `↓`: Vertical highlight navigation inside active selection lists, or vertical row/section traversal when no list captures arrows.
  - `←` / `→`: Horizontal cell navigation across visible inputs when the caret is at index `0` (`←`) or end of value (`→`) or whole text is selected.
  - `Enter`: Select highlighted master/item, advance to the next visible enabled field (automatically skipping hidden/disabled columns), or drill down in reports.
  - `Esc`: Step back cleanly (close modal → cancel prompt → return to previous screen/Gateway).
  - `Backspace`: Strictly deletes characters inside the currently focused input—**never** jumps focus backward to a previous field.
  - Global Standard Shortcuts: `Ctrl+A` (Accept & Save), `Ctrl+Enter` (In-Place Master / Voucher Alteration), `Alt+C` (Context-Aware Quick Master Creation), `F2` (Date / Period), `Ctrl+H` (Change Mode), `Ctrl+P` (Print Preview).
- **Rule 4 — Single Centralized Double-Entry Accounting Engine (`src/core/anke-accounting-engine.ts`):** Every financial voucher must post through the centralized double-entry engine enforcing strict **Total Debit === Total Credit** balance before persistence. No module may bypass posting validation or mutate ledger balances directly without balanced voucher entries.
- **Rule 5 — Automatic Google Drive Vault Sync (`Anke_Cloud_OS_Vault`):** Every master creation, alteration, voucher save/update, and company configuration change must persist locally and trigger automatic synchronization to Google Drive under `Anke_Cloud_OS_Vault`. Strictly preserve the hardcoded OAuth Client ID (`770901475615-kdn8ellqh5il3gndq4m59chrjd2cr06d.apps.googleusercontent.com`) and custom domain `CNAME` (`ankeapp.in`).
- **Rule 6 — Modular Isolation (`src/modules/`):** **NEVER** read, modify, or expand the legacy monolithic `index.html` file. Build every new feature, voucher screen, report, inventory engine, or statutory utility in small, cleanly isolated TypeScript modules under `src/modules/`, `src/core/`, `src/ui/`, or `src/utils/`.
- **Rule 7 — Architecture-First Discipline:** Before writing or modifying any code, always read `PROJECT_ARCHITECTURE.md` first to confirm architectural placement, visual tokens, keyboard contracts, storage rules, and any newly added custom amendments.
- **Rule 65 — Strict App vs Website Isolation:** Public marketing/landing website pages, copy, assets, and stylesheets must remain 100% isolated from Anke Cloud OS accounting application modules. Never mix website DOM containers, CSS rules, or state stores with the accounting workspace.
- **Rule 66 — 100% Original Brand Identity:** Maintain pure **Anke Cloud OS** branding across all source code, documentation, UI labels, tooltips, printouts, PDF headers, file names, error messages, and user-facing copy. **Never** mention or reference any external accounting software brand names anywhere.
- **Rule 67 — Encrypted Company-Wise Folder Storage (`.anke` Vault):** Never store company financial data in plain-text `.json` files. Each company must reside in its own isolated folder inside Google Drive (`Anke_Cloud_OS_Vault/CMP_XXXXX/`) containing **AES-256 encrypted binary files** using the `.anke` extension:
  - `company.anke` (Company profile, GSTINs, FY config, `F11` feature toggles, numbering rules)
  - `masters.anke` (Chart of Accounts, Ledgers, Groups, Cost Centers, Price Lists)
  - `vouchers_YYYY_YY.anke` (Financial-year partitioned vouchers & double-entry postings)
  - `inventory.anke` (Stock Items, Godowns, Batches, BOMs, Units, Stock movements)
  - `edit_log.anke` (Append-only tamper-proof audit trail & alteration history)
  - Raw financial records must never be readable in plain text in a browser tab or text editor.

---

## 2. ACCOUNTING INTEGRITY, CUSTOM VOUCHER NUMBERING & STATUTORY ACCURACY
*(Rules 8–17 & Rules 28–31)*

- **Rule 8 — `F11: Company Features` Master Toggles:** Company-level feature flags (GST, Inventory, Bill-by-Bill, Cost Centers, Multi-Godown, Batch/Expiry, TDS/TCS, Multi-Currency, Budgets, Payroll) govern UI visibility across the entire app. Any disabled feature must cleanly hide its columns, inputs, and sidebar items so operators never see clutter.
- **Rule 9 — 3-Level Report Drill-Down Architecture:** Every financial and inventory report must support seamless keyboard (`Enter`/`Esc`) and click drill-down across three deterministic layers: **Summary Report** (Balance Sheet / P&L / Trial Balance / Stock Summary) → **Monthly Summary** → **Day / Voucher Register** → **Voucher Alteration Screen** (`[Alteration]` mode).
- **Rule 10 — Bill-by-Bill Outstanding Tracking:** Sundry Debtors and Sundry Creditors with Bill-by-Bill enabled must allocate every invoice, receipt, payment, and note against explicit reference types: `New Ref`, `Agst Ref`, `Advance`, and `On Account`, preserving exact pending bill balances and due dates.
- **Rule 11 — Master Deletion Protection & Immutable Audit Trail:** Strictly block deletion of any Ledger, Stock Item, Unit, Godown, or Cost Center that has existing voucher references or non-zero transactions. Every creation, alteration, cancellation, or authorized deletion must append an immutable timestamped record to `edit_log.anke`.
- **Rule 12 — Indian Financial Year & Auto Round Off:** Default Financial Year follows **`1 Apr – 31 Mar`** (`FY YYYY-YY`). Automatically compute and post **`Round Off` (`+/- ₹0.50`)** in the bottom ledger allocation block while keeping full manual override capability.
- **Rule 13 — Statutory Tax & Document Auto-Detection:** Automatically detect Intra-State (`Output CGST` 50% + `Output SGST` 50%) vs Inter-State (`Output IGST` 100%) from Company State vs Place of Supply, auto-switch invoice titles between **`TAX INVOICE`** (when any item/service has GST enabled) and **`BILL OF SUPPLY`** (when no GST applies), and trigger VAT, TDS, and E-Way Bill threshold checks automatically.
- **Rule 14 — Real-Time Negative Cash & Negative Stock Warnings:** Display immediate, non-blocking inline warnings whenever a voucher entry pushes a Cash ledger into credit (negative cash) or reduces a Stock Item/Batch/Godown balance below zero.
- **Rule 15 — Universal Print (`Ctrl+P`) & Excel Export (`Alt+E`):** Every voucher and report must provide a clean printable preview (`Ctrl+P`) and structured Excel/CSV export (`Alt+E`) preserving column alignment, totals, and Indian currency formatting.
- **Rule 16 — Deterministic First-Input Auto-Focus:** Opening any voucher, report filter, quick-create modal, or alteration dialog must automatically focus the first active, editable input field so operators can begin typing immediately without touching the mouse.
- **Rule 17 — Live Single-Source Balance Consistency:** Closing ledger balances, party current balances (`Cur Bal`), stock-in-hand quantities, Trial Balance, P&L, and Balance Sheet must derive deterministically from the centralized accounting engine with zero stale cached totals.
- **Rule 28 — Configurable Voucher Numbering:** Default numbering is `Automatic`, fully configurable per voucher type and sub-series:
  - Methods: `Automatic`, `Automatic (Manual Override)`, `Manual`, `Multi-User Auto`, and `None`.
  - Formatting: Custom Prefix, Suffix, Starting Number, and Zero-Padding width (e.g., `INV/26-27/0001`).
  - Restart Frequency: `Yearly`, `Monthly`, `Daily`, or `Never`.
  - Alteration/Deletion Policy: Explicit toggle between **`Retain Original Voucher No.`** (preserving statutory GST audit continuity) and **`Renumber Vouchers`**.
- **Rule 29 — Bank Reconciliation Statement (`BRS`):** Every bank ledger must maintain both **Voucher Date** (books) and **Bank Date** (statement clearing date), dynamically computing Balance as per Company Books, Amounts Not Reflected in Bank, and Balance as per Bank.
- **Rule 30 — Receivables/Payables Ageing & Credit Limits:** Provide configurable bill ageing buckets (`0–30`, `31–60`, `61–90`, `90+` days) by Invoice Date or Due Date, plus per-party **Credit Limit** & **Credit Days** checks during sales entry.
- **Rule 31 — Inventory Stock Valuation (`FIFO` / `Weighted Average`):** Support company-level and item-level stock valuation methods (`FIFO` and `Weighted Average`) for accurate Cost of Goods Sold (COGS), Gross Profit, and Closing Stock valuation.

---

## 3. HIGH-SPEED KEYBOARD UX, SECURITY & SYSTEM HEALTH
*(Rules 18–27 & Rules 32–39)*

- **Rule 18 — Virtual Scrolling for 5,000+ Rows:** Daybook, Ledger Vouchers, Stock Registers, and Master Lists exceeding 200 rows must use virtualized rendering so 5,000+ records scroll smoothly without frame drops or memory spikes.
- **Rule 19 — Instant Fuzzy Search:** All right-hand lookup lists, reports, and quick-jump menus must support instant case-insensitive fuzzy/substring matching (e.g., typing `"ocg"` matches `"Output CGST"`).
- **Rule 20 — Offline-First Local Encrypted Queue:** All voucher and master writes must succeed instantaneously offline into encrypted local storage (`IndexedDB`/Vault cache) and queue cleanly for background Google Drive sync once connectivity resumes.
- **Rule 21 — `Alt+2` Duplicate Voucher:** Pressing `Alt+2` on any voucher row in Daybook or Ledger reports opens a fresh creation draft pre-filled with that voucher's entries and a newly generated voucher number.
- **Rule 22 — `Ctrl+R` / `Alt+R` Repeat Narration:** Pressing `Ctrl+R` (repeat last voucher narration) or `Alt+R` (repeat previous narration for the same voucher type) fills the Narration input immediately.
- **Rule 23 — Smart Date Shorthand & Sticky Date:** Date inputs must accept high-speed shorthand (`5` → 5th of active month, `5-12` → 5 Dec of active FY, `+` / `-` → next/previous day) and retain the last entered voucher date as the sticky working date until changed.
- **Rule 24 — Party Auto-Defaults & Last-Rate Hint:** Selecting a party must auto-populate Place of Supply, GSTIN, default credit terms, and price tier; selecting a Stock Item for that party must display a subtle **Last Rate** hint from prior invoices.
- **Rule 25 — Inline Numeric Math Evaluator:** Numeric Rate, Qty, and Amount fields must evaluate simple arithmetic expressions on `Enter`/`Tab` (e.g., `500*12` → `6000`, `1200+50` → `1250`).
- **Rule 26 — Non-Blocking 2-Second Toast Alerts:** Surface confirmations, validation messages, and sync status via subtle, non-blocking 2-second toast banners. Never use `window.alert()`, `window.confirm()`, or `window.prompt()`.
- **Rule 27 — `Alt+G` Go-To Quick Jump & Golden Focus Ring:** Pressing `Alt+G` from anywhere opens a global Go-To command palette to jump instantly to any report, master, or voucher without losing unsaved context. Every focused interactive control must show the crisp Soft Gold (`#D4AF37`) focus ring.
- **Rule 32 — Role-Based Access Control & Statutory Period Lock Date:** Enforce user roles (`Admin`, `Accountant`, `Operator`, `Auditor`) and a configurable **GST / ITR Lock Date** that prevents creating, altering, or deleting vouchers dated on or before the locked period without Admin override.
- **Rule 33 — `PDC` & `Optional / Memorandum` Voucher Tags:** Support marking vouchers as **Post-Dated (`PDC`)**, **Optional**, or **Memorandum**—excluding them from official books until regularized while allowing scenario previews in reports.
- **Rule 34 — `F3` Instant Multi-Company Switching:** Pressing `F3` switches cleanly between companies, flushing active in-memory state and loading the target company's isolated `Anke_Cloud_OS_Vault/CMP_XXXXX/*.anke` vault.
- **Rule 35 — WhatsApp / Email PDF Share & Dynamic UPI QR:** Invoices and payment statements must support one-click PDF generation for WhatsApp/Email sharing and embed a dynamic **UPI Payment QR Code** pre-filled with Payee VPA, Invoice No., and exact Balance Due.
- **Rule 36 — Daily Encrypted Backup Snapshots:** Automatically create rolling daily encrypted `.anke` snapshot backups inside the company vault folder with one-click point-in-time restore.
- **Rule 37 — Crash-Recovery `Auto-Draft`:** Continuously save in-progress voucher drafts to encrypted local storage so an accidental tab close, power loss, or reload offers seamless draft recovery on return.
- **Rule 38 — Schema Versioning & Safe Migrations:** Every `.anke` payload must include an explicit `schemaVersion` header and run idempotent forward migrations automatically on load without losing legacy voucher data.
- **Rule 39 — Exact 1-Paisa (`₹0.01`) Reconciliation Precision:** All monetary arithmetic must prevent floating-point drift (using exact 2-decimal paise-level rounding at every line, tax component, round-off, and Dr/Cr posting) so Trial Balance, GST summaries, and Ledger closings reconcile to the exact paisa.

---

## 4. INVENTORY, ORDERS, COSTING & STATUTORY PORTAL COMPLIANCE
*(Rules 40–64)*

- **Rule 40 — Multi-Godown Inventory & Stock Transfer (`Alt+F7`):** Track stock quantities per warehouse/godown and support inter-godown Stock Journal transfers (`Alt+F7`) with zero net accounting distortion.
- **Rule 41 — Batch, Lot & Expiry Tracking:** Support batch/lot numbers, manufacturing dates, and expiry dates with automatic FEFO suggestions and expired/near-expiry warnings during sales billing.
- **Rule 42 — Manufacturing Bill of Materials (`BOM`):** Define multi-component BOM recipes (raw materials, scrap/by-products, additional manufacturing overheads) to auto-compute finished-goods unit cost during production vouchers.
- **Rule 43 — Alternate & Compound Units:** Support dual/compound stock units (e.g., `1 BOX = 12 PCS`, `1 KG = 1000 GMS`) with automatic conversion across invoices, stock ledgers, and valuation.
- **Rule 44 — Party-Specific & Slab Price Lists:** Maintain dated price levels (Wholesale, Retail, Distributor) with quantity-slab pricing and automatic trade discount lookup.
- **Rule 45 — Physical Stock Verification (`Ctrl+F7`) & Reorder Levels:** Support `Ctrl+F7` Physical Stock vouchers to adjust book vs actual stock cleanly, and surface minimum stock / reorder level shortage alerts.
- **Rule 46 — Complete Order-to-Invoice Cycle:** Support `Purchase Order` / `Sales Order` → `Receipt Note` / `Delivery Challan` → `Purchase` / `Sales Invoice` with automatic pending order & unbilled challan tracking.
- **Rule 47 — Rejection In & Rejection Out:** Record goods returned before final invoicing (`Rejection In` / `Rejection Out`) cleanly adjusting pending challans and stock without corrupting GST returns.
- **Rule 48 — Cost Centers & Percentage Allocation:** Allow tagging income/expense vouchers across Cost Categories and Cost Centers using either exact amounts or pre-configured percentage classes.
- **Rule 49 — Budgets vs Actuals Variance:** Define monthly/annual Ledger or Group budgets and display side-by-side Budget, Actual, Variance (`₹`), and Variance (`%`) columns in reports.
- **Rule 50 — Automated Interest Calculation:** Compute simple or compound interest on overdue party bills using configurable grace periods, annual rates, and calendar-year bases (`365`/`366` days), with one-click Debit/Credit Note posting.
- **Rule 51 — GSTR-1 / GSTR-2B Reconciliation & Official UQC Validation:** Generate portal-ready GSTR-1 JSON (B2B, B2CL, B2CS, CDNR, HSN, Docs), reconcile uploaded GSTR-2B JSON against Purchase Register (Matched / Mismatched / Missing), and enforce official GST UQC unit codes (`NOS`, `PCS`, `KGS`, `BOX`, `MTR`, etc.).
- **Rule 52 — Reverse Charge Mechanism (`RCM`) & Section 17(5) Blocked Credit:** Track RCM inward supplies with liability/ITC self-invoice flags and tag Section 17(5) ineligible expenses so blocked credits never inflate claimable ITC.
- **Rule 53 — E-Invoice (`IRN`/QR) & E-Way Bill Generation:** Produce NIC-compliant E-Invoice JSON payloads (storing `IRN`, `Ack No`, `Ack Date`, and signed QR code on invoices) and E-Way Bill JSON (Part-A & Part-B transporter/vehicle details) whenever statutory value thresholds are crossed.
- **Rule 54 — TCS (`Section 206C`) & TDS Challan Compliance:** Auto-calculate applicable TCS on sales above threshold and TDS on qualifying vendor bills/payments, generating section-wise summaries and ITNS 281 challan tracking.
- **Rule 55 — Staff Salary Advance (`ઉપાડ`) Separation:** Track employee advances (`ઉપાડ`) strictly under dedicated Staff Advance / Loans & Advances ledgers—never mixing them into direct Salary Expense until formally adjusted against monthly payroll.
- **Rule 56 — Cheque Printing, Cheque Register & NEFT/RTGS Export:** Maintain cheque book ranges, cheque status (`Issued`, `Cleared`, `Cancelled`, `Bounced`), calibrated cheque printing layouts, and bank-ready NEFT/RTGS bulk payment CSV/TXT export files.
- **Rule 57 — Income Tax Cash Limit Alerts (`40A(3)` & `269ST`):** Warn immediately when cash expense payments to a single party exceed **₹10,000 in a single day (`Section 40A(3)`)** or cash receipts reach **₹2,00,000 (`Section 269ST`)**.
- **Rule 58 — Financial Ratio Analysis:** Provide real-time Ratio Analysis covering Current Ratio, Quick Ratio, Debt-Equity Ratio, Gross/Net Profit Margin, Inventory Turnover, Receivable/Payable Days, and Working Capital.
- **Rule 59 — Multi-Column Comparison Reports:** Allow adding comparative columns across custom date ranges, financial years, or companies inside Balance Sheet, P&L, and Trial Balance.
- **Rule 60 — Multi-Criteria Filter (`Ctrl+F`):** Support `Ctrl+F` advanced filtering across all registers and reports by Ledger, Voucher Type, Amount Range, Tax Rate, Narration keyword, GSTIN, or Status.
- **Rule 61 — Custom User-Defined Fields (`UDF`):** Allow companies to configure custom metadata fields (e.g., Vehicle No., Broker Name, Project ID, PO Ref) on vouchers and masters, searchable and printable on invoices.
- **Rule 62 — Maker-Checker Approval & Tamper-Proof Edit Log:** Support optional Maker-Checker workflows where Operator entries enter `Pending Approval` until approved by an Admin/Accountant, with full before/after diffs permanently recorded in `edit_log.anke`.
- **Rule 63 — Duplicate Ledger Merge & Bulk Import:** Provide a safe Duplicate Ledger Merge tool (re-pointing all vouchers atomically without breaking Dr/Cr balances) and validated Excel/CSV bulk importers for Masters and Vouchers.
- **Rule 64 — Idle Auto-Lock (`Ctrl+L`) & Privacy Masking:** Automatically lock the workspace after configurable idle inactivity (or immediately via `Ctrl+L`) and provide a one-click Privacy Mode toggle that masks monetary figures (`₹ ••••••`) during screen-sharing or public desk use.

---

## 5. ADVANCED ACCOUNTING, TAX AUTOMATION & ENTERPRISE RELIABILITY
*(Rules 68–97)*

- **Rule 68 — Standard 28-Group Hierarchical Chart of Accounts:** Initialize every new company with the canonical 28-group accounting hierarchy (15 Primary Groups + 13 Sub-Groups) supporting unlimited user-defined sub-groups with proper Balance Sheet / P&L nature inheritance.
- **Rule 69 — Opening Balance Difference Highlight:** Automatically detect and prominently surface any **Difference in Opening Balances** in Trial Balance and Balance Sheet until `Total Opening Dr === Total Opening Cr`.
- **Rule 70 — `F4: Contra` Cash/Bank Slip Tracking:** Support cash deposit/withdrawal denomination breakdowns (`₹500`, `₹200`, `₹100`, etc.) and bank slip reference numbers inside `F4: Contra` vouchers.
- **Rule 71 — `Alt+F6` Credit Note & `Alt+F5` Debit Note Original Invoice Linking:** Require linking GST Credit Notes (`Alt+F6`) and Debit Notes (`Alt+F5`) to their Original Invoice Number, Original Invoice Date, and Reason Code (`Sales Return`, `Post-Sale Discount`, `Rate Difference`, `Deficiency in Service`).
- **Rule 72 — Year-End Depreciation & Prepaid/Accrued Schedule:** Provide an automated Fixed Asset Depreciation register (`WDV` / `SLM` as per Income Tax & Companies Act rates) and Prepaid/Accrued expense adjustment journal generator.
- **Rule 73 — GSTIN Checksum Validator & `CMP-08` Composition Scheme:** Validate every 15-character GSTIN against official state code, PAN structure, and Mod-36 checksum digit; support Composition Dealers (`CMP-08` quarterly turnover tax & mandatory `BILL OF SUPPLY` without tax collection).
- **Rule 74 — Automatic Rate-Wise & HSN/SAC-Wise Tax Summary:** Auto-generate rate-slab (`0%`, `5%`, `12%`, `18%`, `28%`, `40%`) and HSN/SAC summaries across invoices, registers, and GST reports.
- **Rule 75 — Multi-State GSTIN Branch Isolation:** Support companies operating across multiple states with isolated GSTIN registrations, state-specific invoice series, branch-level ITC ledgers, and separate GST return exports.
- **Rule 76 — Legal GST ITC Set-Off Priority Engine:** Compute monthly Electronic Credit Ledger utilization strictly per GST law: exhaust **`IGST` ITC first** (against IGST, then CGST/SGST in optimal order), then **`CGST` ITC** (against CGST, then IGST), then **`SGST` ITC** (against SGST, then IGST)—strictly prohibiting CGST ↔ SGST cross-utilization.
- **Rule 77 — MSME `Section 43B(h)` 15/45-Day Compliance Tracker:** Tag Micro and Small Enterprise suppliers (with Udyam Registration No. and written-agreement flag) and highlight invoices approaching or breaching the 15-day / 45-day statutory payment deadline.
- **Rule 78 — Barcode / SKU Scan-to-Bill & Label Printing:** Support hardware barcode scanner input directly in Item lookup cells (auto-matching SKU/EAN and incrementing Qty on repeat scans) plus printable thermal/A4 barcode sticker sheets.
- **Rule 79 — Free Quantity (`Actual Qty` vs `Billed Qty`):** Support optional split between `Actual Qty` (deducted from physical stock) and `Billed Qty` (multiplied by Rate for invoice value) for trade schemes (e.g., Buy 10 Get 1 Free).
- **Rule 80 — Purchase Landed Cost Allocation:** Distribute purchase overheads (Freight Inward, Customs Duty, Clearing, Packing) proportionally by Value or Quantity into individual Stock Item landed cost for accurate inventory valuation.
- **Rule 81 — Item-Wise Net Margin & Dead-Stock Report:** Compute real-time item profitability (Sales Value minus COGS and Discounts) alongside a Dead-Stock / Slow-Moving Inventory report filtered by days since last sale.
- **Rule 82 — Multi-Currency Forex & Auto Gain/Loss Posting:** Support foreign currency invoices and settlements using transaction-date exchange rates, automatically posting Realized and Unadjusted Unrealized Forex Gain/Loss ledgers.
- **Rule 83 — Automated Overdue Payment Reminders:** Generate ready-to-send WhatsApp and Email payment reminders containing overdue bill numbers, due dates, ageing days, and UPI payment links.
- **Rule 84 — Digital Bill / Photo Vault Attachment:** Allow attaching scanned supplier bills, delivery receipts, or PDFs to any voucher, stored encrypted inside the company `.anke` vault and previewable directly from the voucher screen.
- **Rule 85 — Recurring Voucher Queue:** Define scheduled recurring templates (Rent, Retainers, EMIs, Subscriptions) that surface due entries in a one-click approval queue without duplicating posted months.
- **Rule 86 — Multi-Format Print Designer (A4 / A5 / Thermal):** Provide native print templates for Corporate A4, Half-Page A5, and 58mm/80mm Thermal POS receipts with configurable logo, bank details, terms, and signatory block.
- **Rule 87 — Auditor Review Tags (`Verified` / `Query`):** Allow Auditor-role users to tag individual vouchers as `Verified`, `Query Raised`, or `Clarified` with timestamped audit remarks without altering financial values.
- **Rule 88 — 2-Second Debounced Cloud Vault Sync:** Coalesce rapid successive edits using a 2-second debounce timer before uploading encrypted `.anke` changes to Google Drive, preventing API quota throttling while guaranteeing durability on save/exit.
- **Rule 89 — Desktop-First & Mobile-Adaptive Layout:** Optimize for full-speed desktop keyboard accounting while gracefully adapting sidebars, grids, and footers for tablet and mobile viewports with zero clipped text or horizontal overflow.
- **Rule 90 — Graceful Error Boundary & Self-Healing Recovery:** Wrap every module render and storage load in defensive error boundaries that display a clean recovery action (`Reload Module` / `Restore Auto-Draft`) instead of a blank screen.
- **Rule 91 — Strict XSS & CSV Formula-Injection Sanitization:** Escape all user-supplied strings before DOM rendering (`escapeHtml`) and neutralize leading `=`, `+`, `-`, `@`, `\t`, `\r` characters when exporting CSV/Excel files to prevent spreadsheet formula injection.
- **Rule 92 — Sub-Second `Map`-Indexed Lookups:** Index Ledgers, Stock Items, Groups, and Vouchers by `Map<string, T>` on state load/mutation so lookups, balance lookups, and drill-downs run in `O(1)` time.
- **Rule 93 — Built-In `Demo Sandbox` Practice Company:** Offer a one-click `Demo Sandbox` company pre-seeded with realistic Indian GST transactions that stays 100% isolated from live `.anke` vaults and can be reset anytime.
- **Rule 94 — `F1` Context-Sensitive Shortcut Pocket Guide:** Pressing `F1` opens a lightweight overlay listing the active screen's keyboard shortcuts grouped by Navigation, Voucher Entry, Masters, and Reports.
- **Rule 95 — Split-Screen Compare Mode:** Support opening two reports or a report alongside a voucher side-by-side (e.g., GSTR-2B vs Purchase Register, or Party Ledger vs Sales Voucher) for rapid reconciliation.
- **Rule 96 — Smart Narration Autocomplete:** Suggest previously used narrations matched by active voucher type and party/ledger so operators can complete narrations with a single `→` or `Tab` press.
- **Rule 97 — Actionable Empty States:** Every empty register, master list, or report must show a clear plain-language explanation and direct action button/shortcut (e.g., `Press Alt+C to create your first Ledger` or `Press F8 to record your first Sales Invoice`) instead of an empty blank table.

---

## 6. LIVING CONSTITUTION & CANONICAL DIRECTORY MAP
*(Rule 98 & Modular Codebase Structure)*

- **Rule 98 — Open Amendment & Custom Rule Provision:** This constitution is a living engineering standard. Any new rule, workflow refinement, statutory update, or product amendment may be appended to or revised in the **`## CUSTOM AMENDMENTS & NEW RULES (Rule 99+)`** section below at any time. Every future engineering prompt and module **MUST** treat all rules listed in `CUSTOM AMENDMENTS & NEW RULES (Rule 99+)` as equally binding alongside Rules 1–98.

### Canonical Directory Map

```text
/
├── PROJECT_ARCHITECTURE.md       # Binding 98-Rule Master Constitution (always read first — Rule 7)
├── src/
│   ├── ui/
│   │   ├── anke-theme.css        # Fixed 60-30-10 Matte Corporate Palette & focus/print tokens (Rule 2)
│   │   └── anke-ui-kit.ts        # Unified Workspace Shell, Sidebar, Top Bar, Right Panel & Footer (Rule 1)
│   ├── core/
│   │   ├── anke-vault-engine.ts      # AES-256 .anke encrypted company vault & Drive sync (Rules 5, 67, 88)
│   │   └── anke-accounting-engine.ts # Centralized Double-Entry (Dr === Cr), Balances & Indexes (Rules 4, 39, 92)
│   ├── modules/
│   │   └── *.ts                  # Isolated Voucher, Master, Inventory, Report & Tax screens (Rule 6)
│   └── utils/
│       └── *.ts                  # Pure formatters, GST/TDS/HSN validators, math, print & export helpers
```

### Encrypted Company Vault Layout (Google Drive)

```text
Anke_Cloud_OS_Vault/
└── CMP_XXXXX/
    ├── company.anke              # AES-256 encrypted company metadata, F11 features & numbering rules
    ├── masters.anke              # AES-256 encrypted Chart of Accounts, Ledgers & Cost Centers
    ├── vouchers_YYYY_YY.anke     # AES-256 encrypted FY-partitioned vouchers & Dr/Cr entries
    ├── inventory.anke            # AES-256 encrypted Stock Items, Godowns, Batches & BOMs
    └── edit_log.anke             # AES-256 encrypted tamper-proof audit & alteration log
```

---

## CUSTOM AMENDMENTS & NEW RULES (Rule 99+)

> *Reserved per **Rule 98**. Add or amend custom product rules below starting at **Rule 99**. All future engineering tasks must read and enforce every rule recorded in this section.*

- **Rule 99 — Default Voucher Entry Modes:** `F4: Contra`, `F5: Payment`, `F6: Receipt`, `F8: Sales`, `F9: Purchase`, `Alt+F6: Credit Note`, and `Alt+F5: Debit Note` MUST default to **Single-Entry Mode** (top Account/Party header card + clean entry grid). Only `F7: Journal` defaults to **Double-Entry Mode (`Dr / Cr`)**. Pressing `Ctrl+H` toggles between Single-Entry / Item / Accounting / Double-Entry modes whenever needed.
- **Rule 100 — Full-Width Canvas & Left-Overlay Selection Drawer (Amends Rule 1):** Remove the permanent right-hand selection dock so the main voucher and report canvas uses **100% available horizontal width**. Whenever a Party, Ledger, Stock Item, or Bill Reference field is focused, open the fuzzy selection list as a crisp **Left-Overlay Drawer directly over the left F-series sidebar** (`left: 0; top: 0; bottom: 0; z-index: 40`), including a bottom contextual hint card displaying Live Balance, Last Rate to Party, or Pending Bills, and closing cleanly on selection (`Enter`) or `Esc`.

