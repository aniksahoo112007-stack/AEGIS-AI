import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import type { Role } from '@aegis/shared';
import { useAuth } from '../providers/AuthProvider';
import { ErrorState, Loading, StatusPage } from '../components/States';
const Landing = lazy(() => import('../pages/Landing'));
const AuthPage = lazy(() => import('../pages/AuthPage'));
const DashboardShell = lazy(() => import('../layouts/DashboardShell'));
const StudentCenter = lazy(() => import('../pages/StudentCenter').then(module => ({ default: module.StudentCenter })));
const IntelligenceTwin = lazy(() => import('../pages/IntelligenceTwin'));
const PracticeLearningHub = lazy(() => import('../pages/PracticeLearningHub'));
const AgentCopilot = lazy(() => import('../pages/AgentCopilot'));
const ProviderOperations = lazy(() => import('../pages/ProviderOperations'));
const AgentOperations = lazy(() => import('../pages/AgentOperations'));
const FacultyIntelligence = lazy(() => import('../pages/FacultyIntelligence'));
const IntelligencePolicy = lazy(() => import('../pages/IntelligencePolicy'));
const InstitutionIntelligence = lazy(() => import('../pages/InstitutionIntelligence'));
const AdministratorCenter = lazy(() => import('../pages/AdministratorCenter'));
const InstitutionManagement = lazy(() => import('../pages/InstitutionManagement'));
const EnrollmentManagement = lazy(() => import('../pages/InstitutionManagement').then(module => ({ default: module.EnrollmentManagement })));
const UserDirectory = lazy(() => import('../pages/UserDirectory'));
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
  return <BrowserRouter><Suspense fallback={<Loading/>}><Routes><Route path="/" element={<Landing/>}/><Route path="/login" element={<AuthPage mode="login"/>}/><Route path="/register" element={<AuthPage key="register" mode="register"/>}/><Route path="/reset-password" element={<AuthPage key="reset" mode="reset"/>}/><Route element={<ProtectedRoute/>}><Route path="/app" element={<DashboardShell/>}><Route index element={<HomeRedirect/>}/>
    <Route element={<ProtectedRoute role="student"/>}><Route path="student" element={<StudentCenter/>}/>{(['subjects', 'attendance', 'assessments', 'goals'] as const).map(view => <Route key={view} path={`student/${view}`} element={<StudentCenter view={view}/>}/>)}<Route path="student/twin" element={<IntelligenceTwin/>}/></Route>
    <Route element={<ProtectedRoute role="faculty"/>}><Route path="faculty" element={<FacultyIntelligence/>}/>{(['classrooms', 'attendance', 'assessments', 'intelligence', 'support'] as const).map(view => <Route key={view} path={`faculty/${view}`} element={<FacultyIntelligence key={view} view={view}/>}/>)}</Route>
    <Route element={<ProtectedRoute role="administrator"/>}><Route path="administrator" element={<AdministratorCenter/>}/>{(['departments', 'classrooms', 'subjects'] as const).map(kind => <Route key={kind} path={`administrator/${kind}`} element={<InstitutionManagement key={kind} kind={kind}/>}/>)}<Route path="administrator/users" element={<UserDirectory/>}/><Route path="administrator/enrollments" element={<EnrollmentManagement/>}/><Route path="administrator/system" element={<AdministratorCenter view="system"/>}/><Route path="administrator/audit" element={<AdministratorCenter view="audit"/>}/></Route>
    <Route element={<ProtectedRoute role="student"/>}><Route path="student/copilot" element={<AgentCopilot/>}/><Route path="student/learning" element={<PracticeLearningHub/>}/></Route>
    <Route element={<ProtectedRoute role="faculty"/>}><Route path="faculty/copilot" element={<AgentCopilot/>}/></Route>
    <Route element={<ProtectedRoute role="administrator"/>}><Route path="administrator/intelligence" element={<InstitutionIntelligence/>}/><Route path="administrator/policy" element={<IntelligencePolicy/>}/><Route path="administrator/agents" element={<AgentOperations/>}/><Route path="administrator/providers" element={<ProviderOperations/>}/></Route>
    <Route path="profile" element={<Profile/>}/></Route></Route><Route path="/unauthorized" element={<StatusPage forbidden/>}/><Route path="*" element={<StatusPage/>}/></Routes></Suspense></BrowserRouter>;
}
