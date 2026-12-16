import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { ToastProvider } from './contexts/ToastContext';
import AppLayout from './components/layout/AppLayout';
import Dashboard from './pages/Dashboard';
import DashboardDetail from './pages/DashboardDetail';
import CustomerDashboard from './pages/CustomerDashboard';
import CustomerDashboardLayout from './pages/CustomerDashboardLayout';
import CustomerReportPage from './pages/CustomerReportPage';
import LoginPage from './pages/login/LoginPage';
import OrderDetailPage from './pages/OrderDetailPage';
import PlaceholderPage from './pages/PlaceholderPage';
import POTrackerAdvanced from './pages/POTrackerAdvanced';
import SalesCustomerGroupDetail from './pages/SalesCustomerGroupDetail';
import TopOrdersAnalyticsPage from './pages/TopOrdersAnalyticsPage';
import TopOrdersGalleryPage from './pages/TopOrdersGalleryPage';
import ProductionSummaryPage from './pages/ProductionSummaryPage';
import ProductionForecastPage from './pages/ProductionForecastPage';
import MaterialReadinessPage from './pages/MaterialReadinessPage';
import MaterialSearchPage from './pages/MaterialSearchPage';
import FBEOrderTrackPage from './pages/FBEOrderTrackPage';
import ProcurementDocPage from './pages/document/ProcurementDocPage';
import RequisitionDocPage from './pages/document/RequisitionDocPage';
import SampleDocPage from './pages/document/SampleDocPage';
import VendorPerformanceDashboardPage from './pages/subcontract/VendorPerformanceDashboardPage';
import AgingReportPage from './pages/subcontract/AgingReportPage';
import SecurityRadarPage from './pages/admin/SecurityRadarPage';
import AuditLogsPage from './pages/admin/AuditLogsPage';
import ActiveSessionsPage from './pages/admin/ActiveSessionsPage';
import UserManagementPage from './pages/admin/UserManagementPage';
import AutoJobsPage from './pages/admin/AutoJobsPage';
import CCTVAuditPage from './pages/audit/CCTVAuditPage';
import NoAccessPage from './pages/NoAccessPage';
import {
  buildLoginPath,
  canAccessRoute,
  getLandingPath,
  getStoredAllowedMenus,
  resolvePostLoginPath,
  RETURN_TO_PARAM,
  FACTORY_OVERVIEW_PATH,
  NO_ACCESS_PATH,
} from './utils/authRedirect';

function getStoredAuth() {
  return {
    token: localStorage.getItem('auth_token'),
    role: (localStorage.getItem('auth_role') || '').toLowerCase(),
    allowedMenus: getStoredAllowedMenus(),
  };
}

function ProtectedRoute() {
  const { token, role, allowedMenus } = getStoredAuth();
  const location = useLocation();

  if (!token || !role) {
    // Remember the requested page so login can return the user to it
    return <Navigate to={buildLoginPath(location.pathname + location.search + location.hash)} replace />;
  }

  // Role AND per-user menu permissions (blocks typing a URL for a hidden menu)
  if (!canAccessRoute(location.pathname, role, allowedMenus)) {
    return <Navigate to={getLandingPath(role, allowedMenus)} replace />;
  }

  return <Outlet />;
}

/** "/" has no page of its own: it forwards to the user's landing page (role home, else first permitted menu). */
function RoleHomeRedirect() {
  const { role, allowedMenus } = getStoredAuth();
  return <Navigate to={getLandingPath(role, allowedMenus)} replace />;
}

/** Shown only when the user has no permitted page; users who do have one are sent there instead. */
function NoAccessRoute() {
  const { role, allowedMenus } = getStoredAuth();
  const landing = getLandingPath(role, allowedMenus);
  return landing === NO_ACCESS_PATH ? <NoAccessPage /> : <Navigate to={landing} replace />;
}

/** Already-authenticated users skip the login form. */
function LoginRoute() {
  const { token, role, allowedMenus } = getStoredAuth();
  const location = useLocation();

  if (token && role) {
    const returnTo = new URLSearchParams(location.search).get(RETURN_TO_PARAM);
    return <Navigate to={resolvePostLoginPath(role, allowedMenus, returnTo)} replace />;
  }

  return <LoginPage />;
}

export default function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <Routes>
        <Route path="/login" element={<LoginRoute />} />

        <Route element={<ProtectedRoute />}>
          <Route element={<AppLayout />}>
            <Route path="/" element={<RoleHomeRedirect />} />
            <Route path={NO_ACCESS_PATH} element={<NoAccessRoute />} />
            <Route path={FACTORY_OVERVIEW_PATH} element={<Dashboard />} />
            <Route path="/dashboard/detail" element={<DashboardDetail />} />
            <Route path="/dashboard/customer" element={<CustomerDashboardLayout />}>
              <Route index element={<CustomerDashboard metric="amount" />} />
              <Route path="matrix" element={<CustomerReportPage />} />
              {/* Order Trends was removed — old links land on Sales Summary */}
              <Route path="trends" element={<Navigate to="/dashboard/customer" replace />} />
            </Route>
            <Route path="/dashboard/sales" element={<Navigate to="/dashboard/customer" replace />} />
            <Route path="/dashboard/qty" element={<Navigate to="/dashboard/customer?metric=qty" replace />} />
            <Route path="/dashboard/customer-report" element={<Navigate to="/dashboard/customer/matrix" replace />} />
            <Route path="/dashboard/customer-trends" element={<Navigate to="/dashboard/customer" replace />} />
            <Route path="/dashboard/top-orders" element={<TopOrdersGalleryPage />} />
            <Route path="/dashboard/top-orders/analytics" element={<TopOrdersAnalyticsPage />} />
            <Route path="/dashboard/top-Orders" element={<Navigate to="/dashboard/top-orders" replace />} />
            <Route path="/dashboard/top-order-lines" element={<Navigate to="/dashboard/top-orders" replace />} />
            <Route path="/dashboard/Top-Order Lines" element={<Navigate to="/dashboard/top-orders" replace />} />
            <Route path="/dashboard/sales-customer-groups" element={<Navigate to="/dashboard/customer" replace />} />
            <Route path="/dashboard/sales-customer-detail" element={<SalesCustomerGroupDetail />} />
            <Route path="/dashboard/production-summary" element={<ProductionSummaryPage />} />
            <Route path="/dashboard/production-forecast" element={<ProductionForecastPage />} />
            <Route path="/dashboard/material-readiness" element={<MaterialReadinessPage />} />
            <Route path="/dashboard/material-search" element={<MaterialSearchPage />} />
            <Route path="/dashboard/fbe-order-track" element={<FBEOrderTrackPage />} />
            <Route path="/procurement/purchase" element={<ProcurementDocPage />} />
            <Route path="/procurement/receive" element={<ProcurementDocPage />} />
            <Route path="/procurement/receive-b" element={<ProcurementDocPage />} />
            <Route path="/procurement/return" element={<ProcurementDocPage />} />

            <Route path="/orders/create" element={<RequisitionDocPage />} />
            <Route path="/orders/issue" element={<RequisitionDocPage />} />
            <Route path="/orders/issue-b" element={<RequisitionDocPage />} />
            <Route path="/orders/repair" element={<RequisitionDocPage />} />
            <Route path="/orders/dispatch-order" element={<RequisitionDocPage />} />

            <Route path="/sample/order" element={<SampleDocPage />} />
            <Route path="/sample/dispatch" element={<SampleDocPage />} />

            <Route path="/inventory/check-dispatch" element={<PlaceholderPage />} />
            <Route path="/inventory/check-sample" element={<PlaceholderPage />} />
            <Route path="/inventory/check-purchase" element={<PlaceholderPage />} />
            <Route path="/inventory/audit" element={<PlaceholderPage />} />
            <Route path="/inventory/check-stock" element={<PlaceholderPage />} />
            <Route path="/inventory/check-status" element={<PlaceholderPage />} />

            <Route path="/spare-parts/order" element={<PlaceholderPage />} />
            <Route path="/spare-parts/issue" element={<PlaceholderPage />} />
            <Route path="/spare-parts/receive" element={<PlaceholderPage />} />
            <Route path="/spare-parts/purchase-request" element={<PlaceholderPage />} />
            <Route path="/spare-parts/purchase-order" element={<PlaceholderPage />} />
            <Route path="/spare-parts/check-order" element={<PlaceholderPage />} />
            <Route path="/spare-parts/check-stock" element={<PlaceholderPage />} />
            <Route path="/spare-parts/summary-stock" element={<PlaceholderPage />} />
            <Route path="/spare-parts/check-item" element={<PlaceholderPage />} />
            <Route path="/spare-parts/check-status" element={<PlaceholderPage />} />

            <Route path="/subcontract/vendor-performance" element={<VendorPerformanceDashboardPage />} />
            <Route path="/subcontract/vendor-price-history" element={<PlaceholderPage />} />
            <Route path="/subcontract/aging-report" element={<AgingReportPage />} />

            <Route path="/po-tracker" element={<POTrackerAdvanced />} />
            <Route path="/po-tracker/group/:cust/:addr/:kind/:mat/:duedate" element={<OrderDetailPage />} />
            <Route path="/po-tracker/po/:poNo" element={<OrderDetailPage />} />
            <Route path="/po-tracker/ord/:ordNo" element={<OrderDetailPage />} />
            <Route path="/po-tracker/:ordNo" element={<OrderDetailPage />} />
            {/* Item Detail (unfinished placeholder) was removed — old links land on the user's home page */}
            <Route path="/item-detail/:id" element={<Navigate to="/" replace />} />

            {/* Audit Module (Admin Only) */}
            <Route path="/audit" element={<Navigate to="/audit/cctv-report" replace />} />
            <Route path="/audit/cctv-report" element={<CCTVAuditPage />} />

            {/* Administration & Security (Zero-DB) */}
            <Route path="/admin/security-radar" element={<SecurityRadarPage />} />
            <Route path="/admin/users" element={<UserManagementPage />} />
            <Route path="/admin/audit-logs" element={<AuditLogsPage />} />
            <Route path="/admin/sessions" element={<ActiveSessionsPage />} />
            <Route path="/admin/auto-jobs" element={<AutoJobsPage />} />
            <Route path="/admin/cctv-report" element={<Navigate to="/audit/cctv-report" replace />} />

            <Route path="*" element={<PlaceholderPage />} />
          </Route>
        </Route>
      </Routes>
    </BrowserRouter>
    </ToastProvider>
  );
}
