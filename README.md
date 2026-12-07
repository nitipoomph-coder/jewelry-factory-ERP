<div align="center">

# 💎 Jewelry Factory ERP & Production Intelligence Platform

**A full-stack, enterprise-grade manufacturing execution system (MES) and real-time operations dashboard built for high-throughput jewelry production facilities.**

[![React](https://img.shields.io/badge/React-19.x-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.x-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-Express-339933?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![SQL Server](https://img.shields.io/badge/Database-SQL_Server_2012+-CC292B?style=flat-square&logo=microsoftsqlserver&logoColor=white)](https://www.microsoft.com/en-us/sql-server)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-38B2AC?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![License](https://img.shields.io/badge/License-Proprietary-gray?style=flat-square)](#)

[Features](#-key-capabilities) • [System Architecture](#-system-architecture) • [Tech Stack](#-technology-stack) • [Design System](#-design-system--ui-principles) • [Getting Started](#-getting-started)

---

</div>

## 📖 Executive Summary

The **Jewelry Factory ERP** is a modern web transformation of a legacy enterprise software suite (originally Windows Forms / Crystal Reports). Engineered to bridge the gap between business planning and factory-floor execution, it processes high-volume production orders across sterling silver and brass jewelry manufacturing lifecycles.

It serves as a **Single Source of Truth (SSOT)** for executive management, production controllers, QA inspectors, and sales account managers—providing low-latency visibility into multi-department bottlenecks, delivery forecasts, and order trends.

---

## ✨ Key Capabilities

### 1. 📊 Executive Operations & Production Forecast
- **Real-Time Bottleneck Analysis**: Tracks work-in-progress (WIP) across 17 distinct production stages (Wax Injection, Casting, Grinding, Setting, Polishing, Plating, QC, and Packing).
- **Stage Delta & Cumulative Backlog**: Mathematical stage difference tracking calculating departmental deficit in real-time.
- **Factory Output Trend**: Time-series analytics comparing historical output volumes by department and product categories (Rings, Earrings, Necklaces, Bracelets).

### 2. 📦 Production Order (PO) Tracker & Line Details
- **Multi-Axis Grouping**: Consolidates orders across 6 dimensions (`Customer`, `PO Number`, `Order Kind`, `Material`, `Address`, and `Customer Due Date`).
- **Packaging Checklist Matrix**: Tracking for barcodes, UPC tags, boxes, pouches, security tags, and scan verifications.
- **Micro-Level Photo Inspection**: Network-bridged product imagery with fallback protocols for CAD renders and real cost-sheet photography.

### 3. 📈 Customer Sales & Matrix Analytics
- **Customer Segmentation**: Automatic classification into major customer groups (`N008`, `N044`, `N051`, `N098`, `MLT`, `General`).
- **Dense Matrix Reporting**: 12-month calendar year-over-year comparison matrices supporting multi-metric toggles ($ USD Sales vs. Total Quantity in pieces).
- **Top Item Gallery**: Ranked visual showcase of top-performing jewelry designs by customer and year.

### 4. 🛡️ Enterprise Security & Admin Suite
- **Role-Based Access Control (RBAC)**: Fine-grained permission system differentiating Executive/Admin and Sales capabilities.
- **Stateless Session Management**: Real-time session monitoring with remote kill-switch mechanisms for security compliance.
- **Security Radar & Audit Trail**: Comprehensive logging for document locks, IP bans, and administrative modifications.

---

## 🏗️ System Architecture

```mermaid
flowchart TD
    subgraph Client["🖥️ Frontend Application (React 19 + TypeScript + Vite)"]
        UI["Modern Responsive UI\n(Tailwind CSS v4 + 60-30-10 Token Palette)"]
        State["State Hooks & Contexts\n(Theme, Auth, PeriodSetup)"]
        DataViz["Interactive Analytics\n(Recharts + Dense Virtualized Tables)"]
        UI --> State
        State --> DataViz
    end

    subgraph API["⚙️ API Gateway & Middleware (Node.js + Express)"]
        AuthMid["JWT Auth & Session Revocation Guard"]
        PhotoBridge["Photo Bridge Router\n(File Server UNC Resolver)"]
        ServiceLayer["Domain Services\n(Production, Analytics, PO Tracker)"]
        AuthMid --> ServiceLayer
    end

    subgraph Storage["🗄️ Database & Storage Layer"]
        MSSQL[("Microsoft SQL Server\n(dbGeneration & dbInventory)")]
        Views["Optimized Analytical Views\n(VW_Web_SalesDashboard)"]
        Indexes["22 Covering Indexes\n(Heap Scan Mitigation)"]
        PhotoServer["Photo Server\n(High-Resolution Real / CAD Images)"]
        MSSQL --- Views
        MSSQL --- Indexes
    end

    Client <===>|REST API + JWT Bearer| API
    ServiceLayer <--->|In-Memory Transform & Stored Procs| MSSQL
    PhotoBridge <--->|Stream Images via UNC Path| PhotoServer
```

---

## 🛠️ Technology Stack

| Layer | Technologies | Key Highlights |
| :--- | :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS v4 | Inversion of Control (IoC) Document Shell, Responsive Grid (100dvh fit), Zero-Layout Shift Skeletons |
| **Data Viz** | Recharts, Lucide Icons, ExcelJS | Customized Bar/Composed charts with square edges, dense Excel-like matrix reports |
| **Backend** | Node.js, Express, `mssql` pool driver | Robust connection pooling, In-memory stage delta calculation, Zero-DB-mutation guardrail |
| **Database** | Microsoft SQL Server (Enterprise) | 22 Covering non-clustered indexes, optimized view abstraction, legacy VB.NET SP backward compatibility |
| **Security** | JWT (JSON Web Tokens), bcrypt, Role Guards | Session tracking, brute-force locking, document concurrency lock management |

---

## 🎨 Design System & UI Principles

The system follows an operational **"Precision Control Room"** philosophy tailored for intense enterprise usage:

- **60-30-10 Color Hierarchy**:
  - `60% Canvas`: Subdued neutral workspace canvas (`--color-ui-canvas`).
  - `30% Surface`: High-contrast tables and container panels (`--color-ui-surface`).
  - `10% Accent`: Brand interaction focus (`--color-ui-interactive`).
- **Semantic Data States**: Distinct color usage reserved purely for meaningful metrics—Red for *Overdue/Late*, Green for *Shipped/Done*, Amber for *In-Progress*.
- **Tri-Theme Engine**: Full support for **Modern Dark** (default), **Dark Gold**, and **Royal White** with immediate theme switching.

---

## 🚀 Getting Started

### Prerequisites
- Node.js **20.19+ or 22.12+** (required by Vite 8; older versions fail on `npm ci` or `npm run dev`)
- npm (the repo ships `package-lock.json` files, so use `npm ci`)
- Network access to the MS SQL Server instance and to the photo network shares
- A SQL login with **read access** to `dbGeneration`, `dbInventory` and `CostDB` (the app only reads these databases; it never changes the schema)

### 1. Clone the repository
```bash
git clone https://github.com/nitipoomph-coder/jewelry-factory-ERP.git
cd jewelry-factory-ERP
```

### 2. Configure Backend Environment
```bash
cd "Jewelry Factory System/backend"
cp .env.example .env
```
`.env` is never committed, so every machine needs its own copy. Edit it with your actual database and network share values:
```env
DB_HOST=your-sql-server-host
DB_PORT=1433
DB_NAME=dbGeneration
DB_USER=your-read-only-login
DB_PASS="YourSecurePassword"
PORT=3001

# Photo Bridge network folders (semicolon-separated)
PHOTO_PS_DIRS=\\file-server\share\ps;\\file-server\share\ps2
PHOTO_CAD_DIRS=\\file-server\share\cad

# Auth
JWT_SECRET="a-long-random-string"
APP_ADMIN_PASSWORD="admin-confirmation-password"
```

| Variable | Required | Notes |
| :--- | :--- | :--- |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASS` | Yes | `DB_NAME` is the main database (`dbGeneration`). The app reaches `dbInventory` and `CostDB` through the same login |
| `PORT` | No | API port, default `3001` (`API_PORT` overrides it). The frontend dev server proxies `/api` to it |
| `PHOTO_PS_DIRS`, `PHOTO_CAD_DIRS` | No | Product photos. If a folder cannot be reached, photos show as missing and the rest of the app keeps working |
| `JWT_SECRET` | Yes | The API refuses to issue login tokens without it |
| `APP_ADMIN_PASSWORD` | Yes for admin actions | Used by the admin password confirmation |
| `CORS_ORIGINS` | No | Defaults to `http://localhost:3000` |

### 3. Install Dependencies & Run Development
Use `npm ci` (installs exactly what the lockfile says). Open two terminal windows:

**Terminal 1: Backend**
```bash
cd "Jewelry Factory System/backend"
npm ci
npm run dev
```

**Terminal 2: Frontend**
```bash
cd "Jewelry Factory System/frontend"
npm ci
npm run dev
```

The web application will be accessible at `http://localhost:3000`. Other computers on the intranet can open it at `http://<this-machine-ip>:3000` (the dev server listens on all interfaces).

### 4. Verify the setup
```bash
curl http://localhost:3001/api/health
```
Expect `{"ok":true,...}`. If it returns `Database connection failed`, check the `DB_*` values and that this machine can reach the SQL Server.

### Troubleshooting
| Symptom | Likely cause |
| :--- | :--- |
| `npm ci` or `npm run dev` fails with an engine/syntax error | Node.js is older than 20.19 |
| Login returns a server error | `JWT_SECRET` is missing in `backend/.env` |
| Pages load but photos are blank | The photo network shares are unreachable from this machine or the `PHOTO_*_DIRS` paths are wrong |
| Material Readiness opens but part photos are blank | The SQL login cannot read `CostDB` (the rest of the page still works) |
| Data pages show a "database is busy" message | The shared database is under load (deadlock); wait a moment and retry |

---

## 📄 License & Confidentiality

This project is developed as a proprietary industrial system. All technical specifications, business logic formulas, and database abstraction layers have been sanitized for public demonstration and portfolio display.
