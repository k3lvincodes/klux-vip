import { Routes, Route, Navigate } from 'react-router-dom';
import ErrorBoundary from './components/ui/ErrorBoundary';
import BookingAppPage from './pages/BookingAppPage';
import AuthPage from './pages/AuthPage';
import MyRidesPage from './pages/MyRidesPage';
import NotificationsPage from './pages/NotificationsPage';
import DriverHomePage from './pages/DriverHomePage';
import './styles/webapp.css';

function App() {
  return (
    <ErrorBoundary>
      <Routes>
        <Route path="/" element={<BookingAppPage />} />
        <Route path="/book" element={<BookingAppPage />} />
        <Route path="/auth" element={<AuthPage />} />
        <Route path="/rides" element={<MyRidesPage />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/driver" element={<DriverHomePage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </ErrorBoundary>
  );
}

export default App;
