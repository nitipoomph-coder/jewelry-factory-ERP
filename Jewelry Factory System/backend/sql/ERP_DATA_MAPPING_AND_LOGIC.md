# Backend Data Mapping & Business Logic Reference (ERP)

This document details data lineage, field-level data entry origins from the back-office ERP (Order Entry), and business calculation rules reflected across the **Customer Dashboard**, **Matrix Report**, and **Top Item Gallery**.

---

## 1. Database Source Tables

All sales revenue and production piece counts are stored, aggregated, and processed from three primary ERP tables:

```
┌────────────────────────┐      ┌────────────────────────┐
│         OrdHD          │ 1  N │         OrdDT          │
│     (Order Header)     ├──────┤     (Order Detail)     │
│  Production Order Head │      │   Line Items per Order │
└───────────┬────────────┘      └────────────────────────┘
            │ N
            │
            │ 1
┌───────────┴────────────┐
│         GMCust         │
│   (Customer Master)    │
│  Customer Registry DB  │
└────────────────────────┘
```

---

## 2. ERP Data Entry Fields & Dashboard Mapping

### 2.1 Order Header Information (`dbo.OrdHD`)
Recorded when staff create a new production order (Order Entry):

| Database Column | ERP Field Label | Role & Application Layer Usage |
| :--- | :--- | :--- |
| **`OrdID`** | Internal Order Reference | Foreign Key join between `OrdHD` and `OrdDT` |
| **`OrdNo`** | **Production Order Number** (e.g. `BBC2600123`) | First 3 characters (Prefix) distinguish Finished Goods from internal work |
| **`OrdDate`** | **Order Entry Date** | Establishes reporting period **Year (`OrdYear`)** and **Month (`OrdMonth` 1–12)** |
| **`CustCode`** | **Customer Code** (e.g. `N008`, `N044`, `U319`) | Segmented into **7 Standard Customer Groups** |
| **`OrdStatus`** | **Order Status** (`P`=Pending, `F`=Finish, `C`=Cancel) | Filter condition: **excludes canceled orders (`C`) 100%** |
| **`CloseStatus`** | Order Close Flag (`N`=Open, `Y`=Closed) | Indicates whether an order is active or closed |
| **`PONo` / `EXNo`** | Customer PO Number & Secondary PO (PO2) | Displayed in order drill-down tables and search interfaces |
| **`DueDate` / `CustDueDate`** | Factory Due Date / Customer Due Date | Used in Delivery Outlook, risk stratification, and Overdue tracking |
| **`CustMultiAddr`** | Shipping Branch / Destination (`ShipTo`) | Designates customer shipping address destination |
| **`OrdMaker` / `OrdStamp`** | Order Creator / Hallmark Stamp | Identifies order creator and jewelry hallmark specifications |
| **`CurrCode` / `ExchRate`** | Currency (USD, EUR, etc.) & Exchange Rate | Transaction currency and exchange rate multiplier |

---

### 2.2 Order Line Items (`dbo.OrdDT`)
Recorded when line items are added to a production order:

| Database Column | ERP Field Label | Role & Application Layer Usage |
| :--- | :--- | :--- |
| **`OrdLineNo`** | Order Line Number (Line 1, 2, 3...) | Line item index within an order |
| **`ItemNo`** | **Item Number / SKU** (e.g. `BBS02853B`) | First 3 characters determine **Product Type** (`BBS`, `BES`, `BNS`, `BRS`, `Others`) and photo fetching |
| **`ItemCust`** | Customer Item Reference (`[Cust Item]`) | Customer catalog reference number |
| **`ItemQty`** | **Ordered Quantity (Pieces/PCS)** | Aggregated as **Total Quantity** on charts/matrices and ranks **Top Items** |
| **`ItemPrice`** | Unit Selling Price ($ USD) | Unit price displayed in order detail tables |
| **`ItemAmnt`** | Line Total Amount (`ItemQty × ItemPrice`) | Line total in original transaction currency |
| **`ItemExchAmnt`** | **Line Total Converted to USD** | **Primary metric for Total Sales ($ USD)** across all KPI cards and reports |
| **`ExportQty`** | Shipped / Exported Quantity (Pieces) | Analyzed for shipped versus remaining backlog (`OpenQty = ItemQty - ExportQty`) |
| **`ExportAmnt`** | Shipped Value ($ USD) | Total value of goods exported and delivered |
| **`ItemMat` / `ItemSize`** | Metal Specification / Ring or Chain Size | Bill-of-Materials specifications |
| **`ItemStone` / `ItemPlate`** | Gemstone Type / Plating Finish | Gemstone and surface treatment specifications |

---

### 2.3 Customer Master (`dbo.GMCust`)
Core customer profiles registered in the system:

| Database Column | ERP Field Label | Role & Application Layer Usage |
| :--- | :--- | :--- |
| **`CustCode`** | Customer Code | Primary Key joining with `OrdHD.CustCode` |
| **`CustName`** | Company / Trade Name | Displayed on customer summary cards and matrix reports |
| **`CustStatus`** | **Customer Status** (`Y`=Active, `N`=Inactive) | Filter condition: **Active customers (`Y`) only** |
| **`SalesName`** | Account Sales Representative | Sales representative assigned to customer accounts |

---

## 3. Business Filtering Rules

Centralized views **`dbo.VW_Web_SalesDashboard`** (web rule; no page reads it since 2026-12-18, the Top Item Gallery uses `VW_Web_SalesAllOrders`), **`dbo.VW_Web_SalesAllOrders`** (legacy VB rule, one row per order line) and **`dbo.VW_Web_SalesAllOrdersHD`** (legacy VB rule, one row per order) extract data adhering strictly to factory Stored Procedure standards (`dbo.PC_Show_OrdTrack_Sum_OrdDate`):

```sql
WHERE 
    -- 1. Exclude canceled orders 100%
    (ISNULL(HD.OrdStatus, '') <> 'C') 
    
    -- 2. Include active customers only
    AND (ISNULL(CUST.CustStatus, 'Y') = 'Y') 
    
    -- 3. Order prefix filter (same in both views)
    AND SUBSTRING(HD.OrdNo, 1, 3) NOT IN ('BBP', 'BBK', 'BBS', 'BBL', 'BBT', 'BBD')
    
    -- 4. VW_Web_SalesDashboard ONLY: exclude orders without a real PO number
    --    (TOP, Test, Testing, Stock, blank PO). VW_Web_SalesAllOrders has no PO filter.
    AND (LTRIM(RTRIM(ISNULL(HD.PONo, ''))) NOT IN ('', 'TOP', 'Test', 'Testing', 'Stock', 'STOCK'));
```

> **Note:** The PO rule (4) is the only filter that differs between `VW_Web_SalesDashboard` and `VW_Web_SalesAllOrders` (same 42 columns). Files: `sql/views/VW_Web_SalesDashboard.sql`, `sql/views/VW_Web_SalesAllOrders.sql`.
>
> **The legacy yearly sales rule (`FrmSalesYear_SumCust`) is different from both line views, and the Sales pages use it since 2026-12-18:** the amount is the header total `OrdHD.SumOrdExchAmnt` once per order; only the prefix rule (2, 3) and active customers apply; there is **no PO filter and cancelled orders are counted** (rule 1 is not applied). View: `VW_Web_SalesAllOrdersHD`, one row per order (`sql/views/VW_Web_SalesAllOrdersHD.sql`). Verified against the legacy screen on 2026-12-17: 2026 total 33,561,289.55 USD over 22,443 orders; customers N055 1,060,568.90, N066 5,780,535.42, N051 3,125,505.33.
>
> **Why the line views do not match the legacy report:** in 2026, 79 of 21,796 orders have a header total different from the sum of their lines (net about -34,169 USD: USD -33,290.88, EUR -878.50), and a cancelled order such as BBC2601303 still has a header amount that the legacy report counts. An earlier note here said the line view equals the header total; that was true only for 1 to 18 Dec 2026 and is not true for a whole year. Never SUM the `SumOrdExchAmnt` column of a line view (it repeats on every line).
>
> Quantity and Top Item still come from the lines (`VW_Web_SalesAllOrders`, cancelled orders not counted).

### 💡 Why `ISNULL(DT.ItemExchAmnt, DT.ItemAmnt)`?
For overseas clients invoiced in foreign currencies (e.g. EUR, GBP), `ItemExchAmnt` holds the converted **USD** amount based on transaction-date exchange rates. This normalizes all customer revenue into a single standardized currency ($ USD), aligning 100% with corporate financial statements.

---

## 4. Product Type Classification

Jewelry categories are categorized using the first 3 characters of the item SKU (`ItemNo`):

| Type Code | Product Category | Example Item SKUs |
| :---: | :--- | :--- |
| **`BBS`** | **Bracelet / Bangle** | `BBS02853B`, `BBS03322A` |
| **`BES`** | **Earring** | `BES36684A`, `BES36342A` |
| **`BNS`** | **Necklace / Pendant** | `BNS18339A`, `BNS19027A` |
| **`BRS`** | **Ring** | `BRS04512A` |
| **`Others`** | **Other Categories (Brooches, charms, components, etc.)** | SKUs not matching the 4 primary prefixes |

---

## 5. Customer Group Mapping

Customers are classified into **7 Standard Customer Groups** based on `CustCode` prefixes:

| Customer Group (Group ID) | Included Customer Code Prefixes | Default Visibility State |
| :--- | :--- | :---: |
| **`N008 Group`** | `N008, N048, N065, N066, N067, N068, N069, N070, N071, N072, N073, N074, N075` | Active (Selected) |
| **`N044 Group`** | `N044` | Active (Selected) |
| **`N098 Group`** | `N098` | Active (Selected) |
| **`N051 Group`** | `N051` | Active (Selected) |
| **`N083 Group`** | `N083, N086, N087, N088, N089` | Inactive (Historical) |
| **`MLT Group`** | `U411, U412, U413, U414, U415, U416, U417, U418, U419, U420, U421, U422, U423, U424, U425, U426` | Optional Active |
| **`General`** | All other registered customer accounts | Optional Active |

---

## 6. Summary of Metrics by Application Screen

1. **Customer Dashboard (`/dashboard/customer`):**
   - **Sales ($):** `SUM(OrderAmnt)` from `VW_Web_SalesAllOrdersHD` (header total once per order, the legacy rule)
   - **Qty (PCS):** `SUM(ItemQty)` from `VW_Web_SalesAllOrders` (order lines)
   - **YoY Growth (%):** `((Current Year Value - Prior Year Value) ÷ Prior Year Value) × 100`

2. **Customer Matrix Report (`/dashboard/customer/matrix`):**
   - 12-month calendar matrix and annual totals broken down by individual accounts and customer groups.


3. **Top Item Gallery (`/dashboard/top-orders`):**
   - Identifies items with the highest **`SUM(ItemQty)`** for each customer account in the selected year, streaming imagery dynamically from the Photo Server bridge (`/api/photos/ps/:itemNo`).

---

## 7. Database View Schema: `dbo.VW_Web_SalesAllOrders` and `dbo.VW_Web_SalesAllOrdersHD`

`dbo.VW_Web_SalesAllOrdersHD` (one row per order, 20 columns: OrdID, OrdNo, OrdDate, OrdYear, OrdMonth, OrdWeek, DueDate, CustDueDate, CustCode, CustName, CustStatus, SalesName, EmpType, SalesLV, PONo, Currency, ProductType, OrderAmnt, OrdStatus, CloseStatus) was created by the owner the same day. Rule: see the note in section 3 (cancelled orders included, header total).

Created by the owner in SSMS on 2026-12-18 (an agent never runs DDL). `dbo.VW_Web_SalesAllOrders` carries the same columns as `dbo.VW_Web_SalesDashboard` (section 6 pages read that one). Difference: the PO filter is missing, so orders without a real PO number are counted, as in the legacy VB.NET yearly sales form (`FrmSalesYear_SumCust`). Still excluded: cancelled orders, inactive customers, prefixes BBP/BBK/BBS/BBL/BBT/BBD.

`dbo.VW_Web_OrderTrends` was dropped by the owner on 2026-12-18 (no page had read it since 2026-11-19). The `VW_Web_OrderTrends` entry in `docs/debug-history.md` is history only.
