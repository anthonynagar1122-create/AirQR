import { Navigate, Route, Routes } from 'react-router-dom';
import Landing from './pages/Landing';
import Login from './pages/Login';
import Register from './pages/Register';
import InvitePage from './pages/Invite';
import AppLayout from './pages/app/Layout';
import Dashboard from './pages/app/Dashboard';
import Tables from './pages/app/Tables';
import Kitchen from './pages/app/Kitchen';
import Guests from './pages/app/Guests';
import Menu from './pages/app/Menu';
import Loyalty from './pages/app/Loyalty';
import Campaigns from './pages/app/Campaigns';
import Reports from './pages/app/Reports';
import Staff from './pages/app/Staff';
import Settings from './pages/app/Settings';
import TablePage from './pages/customer/TablePage';
import NotFound from './pages/NotFound';

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/invite/:token" element={<InvitePage />} />
      <Route path="/r/:slug/t/:table" element={<TablePage />} />
      <Route path="/app" element={<AppLayout />}>
        <Route index element={<Navigate to="dashboard" replace />} />
        <Route path="dashboard" element={<Dashboard />} />
        <Route path="tables" element={<Tables />} />
        <Route path="kitchen" element={<Kitchen />} />
        <Route path="guests" element={<Guests />} />
        <Route path="menu" element={<Menu />} />
        <Route path="loyalty" element={<Loyalty />} />
        <Route path="campaigns" element={<Campaigns />} />
        <Route path="reports" element={<Reports />} />
        <Route path="staff" element={<Staff />} />
        <Route path="settings" element={<Settings />} />
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
