-- =========================================================================
-- View: dbo.VW_Web_SalesAllOrdersHD
-- Database: dbGeneration (SQL Server 2012+)
-- Created by the owner in SSMS on 2026-12-18 (an agent never runs this script).
-- One row per order (no OrdDT), the legacy VB rule (FrmSalesYear_SumCust):
--   - OrderAmnt = header total SumOrdExchAmnt, once per order (USD amount)
--   - not a BBP / BBK / BBS / BBL / BBT / BBD order, active customers only
--   - no PO filter, cancelled orders are INCLUDED (the legacy report counts them)
-- 2026 total on 2026-12-17 = 33,561,289.55 USD over 22,443 orders = the legacy report.
-- Quantity and Top Item need the lines: use dbo.VW_Web_SalesAllOrders for those.
-- =========================================================================
USE dbGeneration;
GO

CREATE VIEW dbo.VW_Web_SalesAllOrdersHD
AS
SELECT
    OrdHD.OrdID, OrdHD.OrdNo, OrdHD.OrdDate,
    YEAR(OrdHD.OrdDate) AS OrdYear,
    MONTH(OrdHD.OrdDate) AS OrdMonth,
    DATEPART(isowk, OrdHD.OrdDate) AS OrdWeek,
    OrdHD.DueDate,
    ISNULL(OrdHD.CustDueDate, OrdHD.DueDate) AS CustDueDate,
    OrdHD.CustCode, GMCust.CustName, GMCust.CustStatus,
    ISNULL(GMCust.SalesName, OrdHD.SalesName) AS SalesName,
    GMEmp.EmpType, GMEmp.SalesLV,
    OrdHD.PONo,
    OrdHD.CurrCode AS Currency,
    OrdHD.OrdType AS ProductType,
    ISNULL(OrdHD.SumOrdExchAmnt, 0.0) AS OrderAmnt,
    ISNULL(OrdHD.OrdStatus, 'P') AS OrdStatus,
    ISNULL(OrdHD.CloseStatus, 'N') AS CloseStatus
FROM dbo.OrdHD WITH (NOLOCK)
LEFT OUTER JOIN dbo.GMCust WITH (NOLOCK)
    ON OrdHD.CustCode = GMCust.CustCode
LEFT OUTER JOIN dbo.GMEmp WITH (NOLOCK)
    ON ISNULL(GMCust.SalesName, OrdHD.SalesName) = GMEmp.SalesName
WHERE ISNULL(GMCust.CustStatus, N'Y') = 'Y'
  AND SUBSTRING(OrdHD.OrdNo, 1, 3) NOT IN ('BBP','BBK','BBS','BBL','BBT','BBD');
GO
