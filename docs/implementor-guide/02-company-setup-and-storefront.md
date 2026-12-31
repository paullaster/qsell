# Guide 02: Company Setup & Storefront Identity (`/admin/company`)

The **Company Setup** module establishes the legal, fiscal, operational, and visual identity of the business. It governs how the company presents itself to customers on the web storefront and how legal identity, tax information, and banking instructions appear on formal commercial documents (quotes, invoices, and receipts).

---

## 1. Executive Overview & Commercial Value Proposition

### Operational Problems Solved
- **Inconsistent Branding Across Channels**: Businesses frequently struggle with fragmented brand images—a web shop that looks different from printed counter receipts, and quotes that lack professional banking instructions.
- **KRA Tax Invoicing Compliance Risks**: Failing to display an exact legal name, physical address, and KRA PIN on invoices invalidates customer input tax deductions and incurs penalties from the Kenya Revenue Authority.
- **Costly Custom Development for Simple Storefront Changes**: Minor changes like changing a brand accent color, updating a customer service WhatsApp number, or posting a temporary delivery banner usually require hiring external web developers.

### Target Client Profiles
- **Branded Consumer Retailers & E-Commerce Merchants**: Businesses requiring an online storefront that mirrors their physical store branding and corporate identity.
- **B2B Suppliers & Corporate Wholesalers**: Organizations issuing quotations, proforma invoices and credit invoices requiring legal terms, VAT registration numbers, and wire transfer bank details.

### Commercial Sales Pitch & Talk Track
> *"With QSell, you can launch a fully branded, legally compliant online store and ERP in minutes. You don't need a web developer to change your brand colors, update your customer service hotline, or customize your invoice footer notes. Enter your details once in the Company Setup module, and every quote, invoice, receipt, and web page instantly updates with your brand, your KRA PIN, and your direct bank details."*

### Measurable ROI & Safeguards
- **Zero Developer Fees for Brand & Storefront Management**: 100% no-code configuration of colors, grid density, banners, FAQs, and policies.
- **100% Tax Document Legality**: Guarantees that every printed and emailed invoice satisfies Section 23 of the Kenyan Tax Procedures Act.

---

## 2. Prerequisites & Configuration Sequence

Company Setup is the **Stage 1 Foundation** of the entire QSell platform. It should be configured before adding products, creating users, or transacting.

```mermaid
graph TD
    P[1. Company Profile: Legal Name & KRA PIN] --> D[2. Document Layouts: Headers & Footers]
    D --> A[3. Appearance: Brand Colors & Density]
    A --> S[4. Support & Contacts: WhatsApp & FAQs]
    S --> B[5. Banners & Policies: Terms & Notices]
    B --> M[6. Module Renaming: Custom Labels]
```

- **Required Staff Permission**: Users must possess the `company:read` permission to view and `company:write` (or administrative role) to save changes.

---

## 3. Module & Sub-Module Architecture

Company settings are organized into seven distinct sub-modules under `/admin/company`:

```mermaid
graph LR
    subgraph CompanySetup["Company Setup Sub-Modules"]
        PROF["Profile\n(Identity, KRA PIN, Bank)"]
        DOCS["Document Layouts\n(Quote, Invoice, Receipt)"]
        APP["Appearance\n(Colors & Grid Density)"]
        MODS["Modules\n(Custom Sidebar Labels)"]
        SUPP["Support\n(Channels, FAQs, Guarantees)"]
        BAN["Banners\n(Top Notice Campaigns)"]
        POL["Policies\n(Privacy, Returns, Terms)"]
    end

    subgraph AppliedSurfaces["Where Settings Take Effect"]
        STORE["Web Storefront & Customer Portal"]
        PRINT["Printable PDFs & Fiscal Invoices"]
        SIDEBAR["Admin Navigation Sidebar"]
    end

    PROF --> STORE
    PROF --> PRINT
    DOCS --> PRINT
    APP --> STORE
    MODS --> SIDEBAR
    SUPP --> STORE
    BAN --> STORE
    POL --> STORE
```

---

## 4. Interface-by-Interface Walkthrough

### Sub-Module 1: Profile (`/admin/company/profile`)
Configures the core identity of the business. Divided into five sections:
1. **Brand & Logo**: Live visual brand card preview and high-resolution logo upload.
2. **Identity & Tax**: Legal entity name, public trading name, **company code** (up to 20 letters or digits; it is the company's code on the Company dimension, and a start is made for you from the trading name), KRA PIN, VAT number, and business registration certificate number.
3. **Address & Location**: Physical street address, city, county/state, postal code, country, and landmark location label.
4. **Contact**: Primary corporate email, mobile phone (M-Pesa enabled), landline telephone, and official website URL.
5. **Banking**: Primary bank name, branch name, account name, and bank account number for wire transfers.

### Sub-Module 2: Document Layouts (`/admin/company/documents`)
Controls the appearance and custom text printed on customer-facing paper and PDF documents:
- **Quotes**: Header text, footer notes (e.g. *"Valid for 30 days. Prices inclusive of 16% VAT"*) and where the header sits. On a quotation the footer note is printed in the strip at the foot of every page, to the left of the page number, in place of the business and document names that strip shows when no note is set. The page number stays. The note also replaces the standard closing line (*"This quotation is subject to the stated validity and terms…"*); both the names and the closing line come back only when the footer note is left empty. A very long note is cut after about three lines in the strip, so keep it short. The *Right after the totals* choice has no effect on quotations.
- **Invoices & Proforma Invoices**: Payment instructions, bank details placement, tax breakdown notes, and late interest warnings.
- **Receipts**: Counter receipt footers (e.g. *"Goods once sold cannot be returned without receipt"*), cashier signature line, and QR code placement.

### Sub-Module 3: Appearance (`/admin/company/appearance`)
Governs the visual design of the customer storefront:
- **Primary Color**: Interactive color picker setting buttons, links, and checkout action buttons.
- **Accent Color**: Color picker setting invoice brand marks, highlights, and promotional tags.
- **Product Listing Density**: Configures desktop product catalog grid columns (3, 4, or 5 products per row) with live responsive previews.

### Sub-Module 3a: Messages and loading (`/admin/company/messages`)
Decides how every result and every wait is shown to everyone who uses the shop and the console. A person needs *Company: manage* to change it; *Company: read* to open it.
- **Where messages appear**: top or bottom of the screen, left, centre or right. Default: bottom right.
- **Spacing**: *Comfortable* (default) or *Compact*, for a busy counter screen.
- **Seconds on screen**, one box each for *Done*, *Information*, *Warning* and *Error*. Defaults: 4, 5, 9 and 0. Entering 0 means the message stays until the person closes it, which is the default for errors. Any other value is kept between 1.5 and 60 seconds.
- **Messages at once** (default 4, from 1 to 6): the rest wait their turn.
- **Past notifications kept** (default 50, from 10 to 200): the list under the bell in the header, newest first, so nothing that went unread is lost.
- **Sound** and **vibration** for a warning or an error. Both off by default.
- **Samples**: five buttons show a sample of each kind using the *saved* settings, so a change is checked after saving.
- **Show a loader after** (default 200 milliseconds): work quicker than this shows nothing, so quick actions do not flash.
- **Keep it on screen at least** (default 400 milliseconds): so a loader never flickers.
- **Top bar** and **screen loader** can each be switched off. Both on by default.

A failure that stops the work always opens a dialog and stays until the person has read it; no setting changes that.

### Sub-Module 4: Modules (`/admin/company/modules`)
Allows businesses to rename standard admin navigation modules to match company terminology (e.g. renaming *"Sales Quotes"* to *"Estimates"*, or *"Vendor Management"* to *"Purchasing"*).

### Sub-Module 5: Support (`/admin/company/support`)
Configures the storefront customer helpdesk:
- **Contact Channels**: Interactive list of support options (WhatsApp Chat, Telephone, Email, Physical Office) with operational hours.
- **Customer Guarantees**: Trust badges shown across the web shop (e.g. *"Same-Day Nairobi Delivery"*, *"30-Day Money Back Guarantee"*, *"Official Authorized Distributor"*).
- **Frequently Asked Questions (FAQs)**: Accordion FAQ builder with drag-and-drop reordering, generating structured FAQ rich data for Google search.
- **How long each text may be**: Every text and every list has a limit, and the screen shows it beside the field as a count ("142 of 600"). Shipped limits: section name 80, subtitle 200, headings 80, channel heading 80, channel value 300, channel note 200, link 500, each guarantee 600, each question 300, each answer 5,000; up to 20 channels, 30 guarantees and 200 questions. A text over its limit turns red, says by how much, and holds the Save button; nothing is ever cut quietly. Guarantees and answers are in boxes that grow with the text. Under **How long each text may be** at the foot of the screen the company can raise or lower any limit (within a fixed ceiling per limit) or go back to the shipped ones. A limit set lower than text already saved makes the next save name that text.

### Sub-Module 6: Banners (`/admin/company/banners`)
Manages site-wide announcement banners displayed across the top of the storefront (e.g., *"Holiday Sale: 15% off all solar panels until Friday!"*). Supports start/end scheduling and call-to-action buttons.

**Look and attention options (per banner, up to five banners):**
- **Colours**: by default a banner has the shop's usual look. Tick *Use my own colours* to choose a background (five ready-made colours or any colour of your choice) and a text colour. A readability check shows the contrast; if the chosen text cannot be read on the background, the shop automatically uses white or dark text instead, so a banner can never show unreadable words. *Pick the text colour for me* returns to automatic.
- **Picture** (optional): upload a PNG, JPEG, WebP, GIF or AVIF picture; it appears beside the headline and can be removed.
- **Movement**: *Still* (default), *Scrolling marquee* (words move across; visitors can pause it, it pauses under the pointer, and it does not move for people whose device asks for less motion) or *Pulsing glow*. A marquee has a *Scrolling speed* of Slow, Normal or Fast.
- **Size**: *Normal*, or *Large* (bigger type and more room) for a sale or a closing date.
- A live preview under each banner shows how it will look in the shop.

### Sub-Module 7: Policies (`/admin/company/policies`)
Dedicated rich-text editors for mandatory legal and operational pages:
- **Privacy Policy**: Data protection compliance.
- **Delivery Policy**: Delivery zones, turnaround times, and customer obligations.
- **Return & Refund Policy**: Return windows, condition requirements, and refund methods.

---

## 5. Granular Field-by-Field Reference

### Company Profile Fields (`/admin/company/profile`)

| Field Label | Purpose | Type & Format | Required? | Validation Rules & Hints |
|---|---|---|---|---|
| **Logo** | Brand mark on shop & invoices. | Image Upload | Optional | Accepts PNG, JPEG, WebP, SVG up to 2MB. Square or landscape. |
| **Storefront Tagline** | Subtitle below brand name. | Text (Max 120 chars) | Optional | e.g., *"Solar PV & Electrical Supplies"*. |
| **App name** | The name the installed app (home-screen or desktop app) goes by: shown in the install box and on the opening screen. | Text (Max 45 chars) | Optional | Left empty, the trading name is used. |
| **Name under the icon** | The short name written under the icon on a phone's home screen. | Text (Max 12 chars) | Optional | Phones cut anything longer. Left empty, whole words of the app name that fit are used, and a name never ends on "&" or "and". |
| **Legal Name** | Official registered company name. | Text (Max 120 chars) | **Required** | Must match Certificate of Incorporation. |
| **Trading Name** | Public brand name seen by customers. | Text (Max 120 chars) | **Required** | Displayed in website header and titles. |
| **KRA PIN** | Corporate tax identification number. | Text (Monospace, 11 chars) | Optional | Can be left empty and added later. When given, it must match the pattern: Letter (`A` or `P`), 9 digits, ending in a letter (e.g. `P051234567Z`). |
| **VAT Number** | Value Added Tax registration number. | Text (Max 40 chars) | Optional | Displayed on tax invoices when populated. |
| **Registration Number** | Company registrar certificate number. | Text (Max 40 chars) | Optional | Displayed in legal footer notes. |
| **Street Address** | Physical office or warehouse location. | Text (Max 160 chars) | **Required** | e.g. *"Enterprise Road, Industrial Area, Godown #4"*. |
| **City** | Operating city. | Text (Max 80 chars) | **Required** | e.g. *"Nairobi"*. |
| **County / State** | County or administrative state. | Text (Max 80 chars) | **Required** | e.g. *"Nairobi County"*. |
| **Postal Code** | Postal delivery code. | Text (Max 20 chars) | **Required** | e.g. *"00100"*. |
| **Country** | Operating country. | Text (Max 80 chars) | **Required** | e.g. *"Kenya"*. |
| **Location Label** | Landmark description for customers. | Text (Max 120 chars) | Optional | e.g. *"Opposite City Cabanas"*. |
| **Email** | Official corporate email. | Email format (Max 160 chars) | **Required** | Valid email address. |
| **Phone (Mobile)** | Primary telephone for customer calls. | Telephone (Max 25 chars) | **Required** | Safaricom/Airtel format e.g. `+254 712 345 678`. |
| **Tel (Landline)** | Fixed line phone. | Telephone (Max 25 chars) | Optional | e.g. `+254 20 123 4567`. |
| **Website** | Web address. | URL format (Max 200 chars) | Optional | Must include `https://`. |
| **Bank Name** | Commercial bank holding primary account. | Text (Max 120 chars) | Optional | e.g. *"KCB Bank Kenya"*. |
| **Branch** | Bank branch name. | Text (Max 120 chars) | Optional | e.g. *"Industrial Area Branch"*. |
| **Account Name** | Exact name on bank account. | Text (Max 120 chars) | Optional | Must match wire transfer instructions. |
| **Account Number** | Bank account digits. | Text (Max 40 chars) | Optional | Account number printed on invoices. |

---

## 6. Step-by-Step User Actions (Down to the Last Click)

### Action 1: Uploading and Saving the Company Logo & Profile
1. Navigate to `/admin/company/profile`.
2. In the **Brand & logo** section, click **Upload logo** (or drag and drop an image file into the drop zone).
3. The uploaded logo previews immediately inside the **Brand preview** card.
4. Fill in the **Legal name**, **Trading name** and **Company code**. The name, legal name and code are copied to the company's value on the Company dimension every time you save. The **KRA PIN**, **VAT number** and **Registration number** can be left empty and added later; documents leave them out until they are entered.
5. In the **Installed app** section, set the **App name** and, if the app name is long, the **Name under the icon**. The preview beside the boxes shows the icon with its short name and the full name as the install box shows it. A company with a long trading name should choose a short name of its own, because phones that cut a name do so at the end. Customers who already installed the app see the new name after the phone next refreshes the app's details (iPhones keep the name given when it was added until the icon is added again).
6. In the **Address & location** section, enter the physical street address, city, and county.
7. In the **Banking** section, enter the bank name and account number where customer wire transfers should be directed.
8. Click the **Save profile** button in the top right header.
9. The button displays *"Saving…"*, then returns to *"Save profile"*.
10. A green confirmation banner displays: *"Company profile saved."*

### Action 2: Customizing Document Header and Footer Notes
1. Navigate to `/admin/company/documents`.
2. Scroll to the **Invoices and proforma invoices** card.
3. In the **Header text** box, enter any special notice (e.g. *"Tax Invoice — Original"*).
4. In the **Footer text** box, enter direct payment instructions:
   ```text
   Please pay via M-Pesa Paybill: 123456, Account: [Invoice Number]
   Or Wire to KCB Bank, Account: 1122334455, Industrial Area Branch.
   Goods remain property of the company until paid in full.
   ```
5. Click **Save document layouts** in the top header.
6. A success message confirms: *"Document layouts saved."* Every future invoice generated will include this footer.

### Action 3: Setting Up a Customer Service WhatsApp Channel
1. Navigate to `/admin/company/support`.
2. Locate the **Contact channels** section and click **Add channel**.
3. In the **Channel kind** dropdown, select **WhatsApp**.
4. In the **Label** field, enter *"Customer Care Desk"*.
5. In the **Value** field, enter the international WhatsApp phone number (e.g., `+254712345678`).
6. In the **Hours** field, enter *"Mon - Sat: 8:00 AM - 6:00 PM"*.
7. Click the **Save support settings** button.
8. The WhatsApp floating chat widget on the web shop immediately activates with this number.

---

## 7. Conditions, Business Rules & Edge Cases

### Invoice numbers are not set here

The company profile has no invoice prefix. Every document takes its number from its number series under Settings > Numbering, which starts with a standard series for each kind of document (tax invoices begin `INV-{branch}-{year}-`). Change the prefix, digits or yearly restart there, with a reason.

### KRA PIN Format Validation
- The system enforces strict regular expression validation on the `kraPin` field:
  - Must begin with letter `A` (individual/sole proprietor) or `P` (company/partnership).
  - Must contain exactly 9 numeric digits.
  - Must end with a single alphabetic letter.
- If an invalid PIN is entered (e.g. `12345678` or `P05123456`), the save action is rejected with the message: *"KRA PIN must be a letter (A or P), nine digits and a letter."*

### Document Sizing and Print Ratios
- Uploaded logos are automatically resized on invoices to maintain a maximum height of 60px and maximum width of 240px, preventing document pagination overflow.
- If no logo is uploaded, the document header gracefully falls back to displaying the `Trading Name` in bold 18pt typography.

---

## 8. Implementor Checklist & Go-Live Verification

| Step | Verification Task | Expected Result | Pass/Fail |
|---|---|---|---|
| 1 | Enter company profile and valid KRA PIN. | Green banner confirms profile saved without validation errors. | [ ] |
| 2 | Upload corporate logo (PNG format). | Logo renders cleanly in storefront header and document preview. | [ ] |
| 3 | Change Brand Primary Color to company brand color. | Storefront buttons and active admin highlights reflect new color. | [ ] |
| 4 | Print a sample Sales Quote PDF. | Header displays trading name, KRA PIN, address, and custom footer notes. | [ ] |
| 5 | Verify Storefront Footer Links. | Privacy, Delivery, and Return policies render cleanly when clicked. | [ ] |
| 6 | Open Messages and loading, press each sample button. | Each kind of message appears where chosen, with its own icon and word; the dialog sample holds the screen and closes with Escape. | [ ] |
| 7 | Click a menu link in the shop on a slow connection. | A thin bar crosses the top of the screen and the page opens on a grey outline of itself. | [ ] |
