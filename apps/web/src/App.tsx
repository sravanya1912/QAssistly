import { lazy, Suspense } from 'react';
import { Route, Routes, Link, Navigate } from 'react-router-dom';
import { Activity, Headset, LayoutDashboard, LogOut, MessageCircle, ShieldCheck } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { RegisterPage } from './pages/RegisterPage';
import { DashboardPage } from './pages/DashboardPage';
import { AgentPage } from './pages/AgentPage';

const AdminPage = lazy(() => import('./pages/AdminPage').then(({ AdminPage: page }) => ({ default: page })));

export default function App() {
  return <AuthProvider><Application /></AuthProvider>;
}

function Application() {
  const { user, loading, signOut } = useAuth();
  const dashboardPath = user?.role === 'ADMIN' ? '/admin' : user?.role === 'AGENT' ? '/agent' : '/dashboard';

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <header className="sticky top-0 z-20 border-b border-line bg-canvas/95 backdrop-blur-sm">
        <nav className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-5 py-3 lg:px-8">
          <Link to="/" className="flex items-center gap-3 text-lg font-semibold tracking-tight text-ink">
            <span className="flex h-9 w-9 items-center justify-center rounded-md bg-accent text-white"><MessageCircle size={18} /></span>
            QAssistly
          </Link>
          <div className="flex items-center gap-1 text-sm sm:gap-2">
            {user ? <>
              <span className="hidden text-muted sm:block">{user.name} · {user.role.toLowerCase()}</span>
              <Link className="ghost-button" to={dashboardPath}>
                {user.role === 'ADMIN' ? <ShieldCheck size={16} /> : user.role === 'AGENT' ? <Headset size={16} /> : <LayoutDashboard size={16} />}
                Workspace
              </Link>
              <button onClick={signOut} className="secondary-button !px-3 !py-2"><LogOut size={16} /><span className="hidden sm:inline">Sign out</span></button>
            </> : <>
              <Link className="ghost-button" to="/login">Sign in</Link>
              <Link className="primary-button !px-4 !py-2" to="/register">Create account</Link>
            </>}
          </div>
        </nav>
      </header>

      <main className="mx-auto max-w-7xl px-5 py-8 lg:px-8 lg:py-10">
        {loading ? <div className="flex min-h-[45vh] items-center justify-center text-muted"><Activity className="mr-3 animate-pulse" size={18} /> Restoring your secure session...</div> :
          <Suspense fallback={<div role="status" className="flex min-h-[45vh] items-center justify-center text-muted"><Activity className="mr-3 animate-pulse" size={18} /> Loading workspace...</div>}>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/login" element={user ? <Navigate to={dashboardPath} replace /> : <LoginPage />} />
              <Route path="/register" element={user ? <Navigate to={dashboardPath} replace /> : <RegisterPage />} />
              <Route path="/dashboard" element={user?.role === 'CUSTOMER' ? <DashboardPage /> : <Navigate to={user ? dashboardPath : '/login'} replace />} />
              <Route path="/agent" element={user?.role === 'AGENT' ? <AgentPage /> : <Navigate to={user ? dashboardPath : '/login'} replace />} />
              <Route path="/admin" element={user?.role === 'ADMIN' ? <AdminPage /> : <Navigate to={user ? dashboardPath : '/login'} replace />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>}
      </main>
      <footer className="mx-auto flex max-w-7xl flex-wrap justify-between gap-2 px-5 pb-8 text-xs text-muted lg:px-8">
        <span>QAssistly · Customer support demo</span>
        <span>Answers use the demo knowledge base. No phone, order, or payment systems are connected.</span>
      </footer>
    </div>
  );
}
