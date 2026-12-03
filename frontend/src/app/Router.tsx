import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import type { Role } from '@aegis/shared';
import { useAuth } from '../providers/AuthProvider';
import { ErrorState, Loading, StatusPage } from '../components/States';
const Landing = lazy(() => import('../pages/Landing'));
const AuthPage = lazy(() => import('../pages/AuthPage'));
const DashboardShell = lazy(() => import('../layouts/DashboardShell'));
const Dashboard = lazy(() => import('../pages/Dashboard'));
const Profile = lazy(() => import('../pages/Profile'));
export function ProtectedRoute({ role }: { role?: Role }) {
  const { user, me, loading, error, refresh, logout } = useAuth(); const location = useLocation();
  if (loading) return <Loading/>;
  if (!user) return <Navigate to="/login" state={{ from: location.pathname }} replace/>;
  if (error && !me) return <><ErrorState error={error} retry={refresh}/><div className="center"><button className="text-link" onClick={() => { void logout(); }}>Sign out and return to login</button></div></>;
  if (!me) return <Loading/>;
  if (role && me.profile.role !== role) return <Navigate to="/unauthorized" replace/>;
  return <Outlet/>;
}
function HomeRedirect() { const { me } = useAuth(); return <Navigate to={`/app/${me!.profile.role}`} replace/>; }
export default function Router() {
  return <BrowserRouter><Suspense fallback={<Loading/>}><Routes><Route path="/" element={<Landing/>}/><Route path="/login" element={<AuthPage mode="login"/>}/><Route path="/register" element={<AuthPage key="register" mode="register"/>}/><Route path="/reset-password" element={<AuthPage key="reset" mode="reset"/>}/><Route element={<ProtectedRoute/>}><Route path="/app" element={<DashboardShell/>}><Route index element={<HomeRedirect/>}/>{(['student', 'faculty', 'administrator'] as const).map(role => <Route key={role} element={<ProtectedRoute role={role}/>}><Route path={role} element={<Dashboard/>}/></Route>)}<Route path="profile" element={<Profile/>}/></Route></Route><Route path="/unauthorized" element={<StatusPage forbidden/>}/><Route path="*" element={<StatusPage/>}/></Routes></Suspense></BrowserRouter>;
}
