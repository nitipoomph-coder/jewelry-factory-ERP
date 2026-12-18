-- =========================================================================
-- View: dbo.VW_Web_SalesAllOrders
-- Database: dbGeneration (SQL Server 2012+)
-- Created by the owner in SSMS on 2026-12-18 (an agent never runs this script).
-- Same 42 columns as dbo.VW_Web_SalesDashboard. Legacy VB rule: orders without
-- a real PO number are counted. Never SUM SumOrdExchAmnt (repeats per line); SUM ItemAmnt.
-- =========================================================================
USE dbGeneration;
GO

CREATE VIEW dbo.VW_Web_SalesAllOrders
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
    OrdHD.PONo, OrdHD.EXNo AS PO2, OrdHD.CustMultiAddr AS ShipTo,
    OrdHD.OrdMaker, OrdHD.OrdStamp,
    OrdDT.OrdLineNo, OrdDT.ItemNo,
    LEFT(OrdDT.ItemNo, 8) AS [Item SKU],
    OrdDT.ItemCust AS [Cust Item],
    OrdHD.OrdType AS ProductType,
    OrdDT.ItemType, OrdDT.ItemMat, OrdDT.ItemSize, OrdDT.ItemStone,
    OrdDT.ItemDesc, OrdDT.ItemPlate, OrdDT.SetType,
    OrdHD.CurrCode AS Currency,
    ISNULL(OrdDT.ItemWeight, 0) AS ItemWeight,
    ISNULL(OrdDT.ItemQty, 0) AS ItemQty,
    ISNULL(OrdDT.ExportQty, 0) AS ExportQty,
    CASE WHEN ISNULL(OrdDT.ItemQty, 0) > ISNULL(OrdDT.ExportQty, 0)
         THEN ISNULL(OrdDT.ItemQty, 0) - ISNULL(OrdDT.ExportQty, 0)
         ELSE 0 END AS OpenQty,
    ISNULL(OrdDT.ItemPrice, 0) AS ItemPrice,
    ISNULL(OrdDT.ItemExchAmnt, OrdDT.ItemAmnt) AS ItemAmnt,
    ISNULL(OrdDT.ExportAmnt, 0) AS ExportAmnt,
    ISNULL(OrdHD.SumOrdExchAmnt, 0.0) AS SumOrdExchAmnt,
    ISNULL(OrdHD.OrdStatus, 'P') AS OrdStatus,
    ISNULL(OrdHD.CloseStatus, 'N') AS CloseStatus
FROM dbo.OrdHD WITH (NOLOCK)
INNER JOIN dbo.OrdDT WITH (NOLOCK)
    ON OrdHD.OrdID = OrdDT.OrdID AND OrdHD.OrdNo = OrdDT.OrdNo
LEFT OUTER JOIN dbo.GMCust WITH (NOLOCK)
    ON OrdHD.CustCode = GMCust.CustCode
LEFT OUTER JOIN dbo.GMEmp WITH (NOLOCK)
    ON ISNULL(GMCust.SalesName, OrdHD.SalesName) = GMEmp.SalesName
WHERE ISNULL(OrdHD.OrdStatus, N'') <> 'C'
  AND ISNULL(GMCust.CustStatus, N'Y') = 'Y'
  AND SUBSTRING(OrdHD.OrdNo, 1, 3) NOT IN ('BBP','BBK','BBS','BBL','BBT','BBD');
GO
