import { Routes, Route, Navigate } from 'react-router-dom';
import ErrorBoundary from './components/ui/ErrorBoundary';
import AdminLogin from './pages/AdminLogin';
import AdminLayout from './pages/admin/AdminLayout';
import Overview from './pages/admin/Overview';
import UsersPage from './pages/admin/UsersPage';
import DriversPage from './pages/admin/DriversPage';
import RidesPage from './pages/admin/RidesPage';
import FleetPage from './pages/admin/FleetPage';
import SupportPage from './pages/admin/SupportPage';
import TransactionsPage from './pages/admin/TransactionsPage';
import DocumentsPage from './pages/admin/DocumentsPage';
import PricingPage from './pages/admin/PricingPage';
import UserDetail from './pages/admin/UserDetail';
import { ProtectedRoute } from './components/layout/ProtectedRoute';

function App() {
  return (
    <ErrorBoundary>
      <Routes>
        <Route path="/" element={<Navigate to="/admin" replace />} />
        <Route path="/admin/login" element={<AdminLogin />} />

        <Route path="/admin" element={<ProtectedRoute />}>
          <Route element={<AdminLayout />}>
            <Route index element={<Overview />} />
            <Route path="users" element={<UsersPage />} />
            <Route path="users/:id" element={<UserDetail />} />
            <Route path="drivers" element={<DriversPage />} />
            <Route path="rides" element={<RidesPage />} />
            <Route path="fleet" element={<FleetPage />} />
            <Route path="support" element={<SupportPage />} />
            <Route path="transactions" element={<TransactionsPage />} />
            <Route path="documents" element={<DocumentsPage />} />
            <Route path="pricing" element={<PricingPage />} />
          </Route>
        </Route>

        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Routes>
    </ErrorBoundary>
  );
}

export default App;
