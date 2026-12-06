import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowUpRight,
  BookOpen,
  Bot,
  Building2,
  ChevronDown,
  Cloud,
  Command,
  Fingerprint,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings2,
  ShieldCheck,
  Sun,
  Target,
  TrendingUp,
  UserRound,
  Users,
  Waypoints,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { Role } from '@aegis/shared';
import { useAuth } from '../providers/AuthProvider';
import { useTheme } from '../providers/ThemeProvider';
import { Brand } from '../components/Brand';

const navigation: Record<Role, { path: string; title: string; icon: LucideIcon; group: string }[]> = {
  student: [
    { path: '', title: 'Command center', icon: LayoutDashboard, group: 'MY WORKSPACE' },
    { path: '/twin', title: 'Academic Digital Twin', icon: Fingerprint, group: 'MY WORKSPACE' },
    { path: '/predictive', title: 'What-if Scenario Lab', icon: TrendingUp, group: 'INTELLIGENCE & SUPPORT' },
    { path: '/learning', title: 'Practice & Learning', icon: BookOpen, group: 'INTELLIGENCE & SUPPORT' },
    { path: '/copilot', title: 'AEGIS Copilot', icon: Bot, group: 'INTELLIGENCE & SUPPORT' },
    { path: '/subjects', title: 'Subject intelligence', icon: BookOpen, group: 'ACADEMIC EVIDENCE' },
    { path: '/attendance', title: 'Attendance & recovery', icon: Activity, group: 'ACADEMIC EVIDENCE' },
    { path: '/assessments', title: 'Assessments', icon: GraduationCap, group: 'ACADEMIC EVIDENCE' },
    { path: '/goals', title: 'Personal goals', icon: Target, group: 'ACADEMIC EVIDENCE' },
  ],
  faculty: [
    { path: '', title: 'Operations overview', icon: LayoutDashboard, group: 'ACADEMIC OPERATIONS' },
    { path: '/classrooms', title: 'Assigned classrooms', icon: Building2, group: 'ACADEMIC OPERATIONS' },
    { path: '/attendance', title: 'Attendance workspace', icon: Activity, group: 'ACADEMIC OPERATIONS' },
    { path: '/assessments', title: 'Assessments & grading', icon: GraduationCap, group: 'ACADEMIC OPERATIONS' },
    { path: '/early-warning', title: 'Early Warning Center', icon: TrendingUp, group: 'INTELLIGENCE & SUPPORT' },
    { path: '/intelligence', title: 'Student intelligence', icon: Fingerprint, group: 'INTELLIGENCE & SUPPORT' },
    { path: '/copilot', title: 'AI support workspace', icon: Bot, group: 'INTELLIGENCE & SUPPORT' },
    { path: '/support', title: 'Academic support', icon: ShieldCheck, group: 'INTELLIGENCE & SUPPORT' },
  ],
  administrator: [
    { path: '', title: 'Institution overview', icon: LayoutDashboard, group: 'INSTITUTION' },
    { path: '/intelligence', title: 'Evidence intelligence', icon: Fingerprint, group: 'INSTITUTION' },
    { path: '/departments', title: 'Departments', icon: Building2, group: 'DIRECTORIES & ACCESS' },
    { path: '/classrooms', title: 'Classrooms', icon: Waypoints, group: 'DIRECTORIES & ACCESS' },
    { path: '/subjects', title: 'Subjects', icon: BookOpen, group: 'DIRECTORIES & ACCESS' },
    { path: '/students', title: 'Students', icon: GraduationCap, group: 'DIRECTORIES & ACCESS' },
    { path: '/faculty', title: 'Faculty', icon: Users, group: 'DIRECTORIES & ACCESS' },
    { path: '/users', title: 'People & accounts', icon: Users, group: 'DIRECTORIES & ACCESS' },
    { path: '/enrollments', title: 'Enrollments', icon: GraduationCap, group: 'DIRECTORIES & ACCESS' },
    { path: '/policy', title: 'Support policy', icon: Settings2, group: 'GOVERNANCE' },
    { path: '/agents', title: 'Agent operations', icon: Bot, group: 'GOVERNANCE' },
    { path: '/providers', title: 'AI Providers', icon: Cloud, group: 'GOVERNANCE' },
    { path: '/audit', title: 'Activity & audit', icon: ShieldCheck, group: 'GOVERNANCE' },
    { path: '/system', title: 'System configuration', icon: Activity, group: 'GOVERNANCE' },
  ],
};

const compactQuery = '(max-width: 768px)';
function subscribeCompact(listener: () => void) {
  const media = window.matchMedia?.(compactQuery);
  media?.addEventListener('change', listener);
  return () => media?.removeEventListener('change', listener);
}
const compactSnapshot = () => window.matchMedia?.(compactQuery).matches ?? false;

export default function IntelligenceShell() {
  const { me, logout } = useAuth();
  const { theme, toggle, restoreSavedTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobile, setMobile] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [palette, setPalette] = useState(false);
  const [error, setError] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const compact = useSyncExternalStore(subscribeCompact, compactSnapshot);
  const sidebar = useRef<HTMLElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  const profile = me!.profile;
  const role = profile.role;
  const links = navigation[role];
  const active = links.find(item => location.pathname === `/app/${role}${item.path}`)?.title ?? 'My profile';

  useEffect(() => {
    restoreSavedTheme?.(profile.theme);
  }, [profile.theme, restoreSavedTheme]);

  useEffect(() => {
    if (!profileOpen) return;
    const onDown = (event: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(event.target as Node)) setProfileOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [profileOpen]);

  useEffect(() => {
    if (!compact || !mobile) return;
    const previous = document.activeElement;
    sidebar.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => {
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, [compact, mobile]);

  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPalette(value => !value);
      }
      if (event.key === 'Escape') {
        setMobile(false);
        setProfileOpen(false);
      }
      if (event.key === 'Tab' && compact && mobile && !palette) {
        const controls = [...(sidebar.current?.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)') ?? [])];
        const first = controls[0];
        const last = controls.at(-1);
        if (!sidebar.current?.contains(document.activeElement) || (!event.shiftKey && document.activeElement === last)) {
          event.preventDefault();
          first?.focus();
        } else if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        }
      }
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, [compact, mobile, palette]);

  async function leave() {
    if (signingOut) return;
    setSigningOut(true);
    setError('');
    try {
      await logout();
      setProfileOpen(false);
      navigate('/login', { replace: true });
    } catch {
      setError('Sign out failed. Please try again.');
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className={`dashboard-layout intelligence-layout ${collapsed ? 'navigation-collapsed' : ''}`}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      {mobile && (
        <button
          className="sidebar-scrim"
          aria-label="Close navigation overlay"
          onClick={() => setMobile(false)}
        />
      )}

      <aside
        ref={sidebar}
        inert={compact && !mobile}
        aria-hidden={compact && !mobile ? true : undefined}
        role={compact && mobile ? 'dialog' : undefined}
        aria-modal={compact && mobile ? true : undefined}
        className={`sidebar ${mobile ? 'sidebar-open' : ''}`}
        aria-label={`${role} workspace`}
      >
        <div className="sidebar-brand">
          <Brand />
          <button
            className="icon-button mobile-only"
            aria-label="Close navigation"
            onClick={() => setMobile(false)}
          >
            <X size={18} />
          </button>
        </div>

        <div className="sidebar-role-chip">
          <span className="sidebar-role-icon" aria-hidden="true">
            <ShieldCheck size={16} />
          </span>
          <div>
            <strong>{role} portal</strong>
            <small>Institution scoped</small>
          </div>
        </div>

        <button
          aria-label="Navigate workspace"
          title="Navigate workspace"
          className="command-trigger"
          onClick={() => setPalette(true)}
          aria-haspopup="dialog"
        >
          <Search size={15} />
          <span>Quick jump…</span>
          <kbd>⌘K</kbd>
        </button>

        <nav aria-label="Workspace navigation" tabIndex={0} aria-describedby="navigation-scroll-help">
          <span id="navigation-scroll-help" className="sr-only">
            Scroll for more pages. Use Tab to reach every navigation link.
          </span>
          {links.map((item, i) => (
            <div key={item.path}>
              {links[i - 1]?.group !== item.group && <span className="nav-label">{item.group}</span>}
              <NavLink
                end
                aria-label={item.title}
                title={item.title}
                to={`/app/${role}${item.path}`}
                onClick={() => setMobile(false)}
              >
                <item.icon size={17} />
                <span>{item.title}</span>
              </NavLink>
            </div>
          ))}
          <span className="nav-label">ACCOUNT</span>
          <NavLink
            aria-label="My profile"
            title="My profile"
            to="/app/profile"
            onClick={() => setMobile(false)}
          >
            <UserRound size={17} />
            <span>My profile</span>
          </NavLink>
        </nav>

        <div className="sidebar-bottom">
          <button
            type="button"
            className="collapse-toggle"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
            onClick={() => setCollapsed(value => !value)}
          >
            {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            <span>{collapsed ? 'Expand' : 'Collapse sidebar'}</span>
          </button>
          <Link to="/" aria-label="About AEGIS" title="About AEGIS">
            <ArrowUpRight size={16} />
            <span>About AEGIS</span>
          </Link>
          <button
            type="button"
            aria-label="Sign out"
            title="Sign out"
            onClick={() => {
              void leave();
            }}
          >
            <LogOut size={16} />
            <span>Sign out</span>
          </button>
          <span className="sidebar-credit">TEAM ZERO RECOIL</span>
        </div>
      </aside>

      <div className="workspace-body" inert={compact && mobile}>
        <header className="topbar">
          <div className="topbar-breadcrumb">
            <button
              className="icon-button mobile-only"
              aria-label="Open navigation"
              onClick={() => setMobile(true)}
            >
              <Menu size={18} />
            </button>
            <span className="topbar-role-pill">{role}</span>
            <span className="slash">/</span>
            <strong>{active}</strong>
          </div>

          <div className="topbar-actions">
            <button
              className="icon-button"
              aria-label="Open command palette"
              title="Quick jump (Ctrl+K)"
              onClick={() => setPalette(true)}
            >
              <Command size={17} />
            </button>
            <button
              className="icon-button"
              onClick={toggle}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            >
              {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            <div className="popover-anchor" ref={profileRef}>
              <button
                className="profile-button"
                aria-label="Open profile menu"
                aria-expanded={profileOpen}
                onClick={() => setProfileOpen(value => !value)}
              >
                <span className="avatar">{profile.displayName.slice(0, 2).toUpperCase()}</span>
                <span className="topbar-name">{profile.displayName.split(' ')[0]}</span>
                <ChevronDown size={14} />
              </button>
              {profileOpen && (
                <div className="popover profile-popover">
                  <strong>{profile.displayName}</strong>
                  <small>{role}</small>
                  <Link to="/app/profile" onClick={() => setProfileOpen(false)}>
                    Manage profile
                  </Link>
                  <button
                    type="button"
                    disabled={signingOut}
                    onClick={() => {
                      void leave();
                    }}
                  >
                    {signingOut ? 'Signing out…' : 'Sign out'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {me!.mode === 'emulator' && (
          <div className="demo-banner">
            <span className="demo-label">LOCAL DEMO</span>
            <span>Synthetic academic records · Firebase emulators · advisory heuristics</span>
          </div>
        )}
        {error && (
          <p role="alert" className="inline-error" style={{ margin: '12px 28px 0' }}>
            {error}
          </p>
        )}

        <main id="main" className="workspace-main">
          <div key={location.pathname} className="route-entry">
            <Outlet />
          </div>
        </main>

        <footer className="workspace-footer">
          <span>AEGIS AI · Predict. Prevent. Recover.</span>
          <span>Evidence first. Human decisions.</span>
        </footer>
      </div>

      {palette && (
        <CommandPalette
          entries={[
            ...links.map(l => ({ path: `/app/${role}${l.path}`, title: l.title, icon: l.icon })),
            { path: '/app/profile', title: 'My profile', icon: UserRound },
          ]}
          close={() => setPalette(false)}
          choose={path => {
            navigate(path);
            setMobile(false);
            setPalette(false);
          }}
        />
      )}
    </div>
  );
}

function CommandPalette({
  entries,
  choose,
  close,
}: {
  entries: { path: string; title: string; icon: LucideIcon }[];
  choose(path: string): void;
  close(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState('');
  useEffect(() => {
    const current = dialog.current;
    current?.showModal();
    return () => current?.close();
  }, []);
  const results = entries.filter(e => e.title.toLowerCase().includes(search.toLowerCase()));
  return (
    <dialog
      ref={dialog}
      className="command-dialog"
      aria-label="Authorized workspace navigation"
      onCancel={event => {
        event.preventDefault();
        close();
      }}
      onKeyDown={event => {
        if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
        const controls = [...(dialog.current?.querySelectorAll<HTMLButtonElement>('button[data-command]') ?? [])];
        const current = controls.findIndex(element => element === document.activeElement);
        const index =
          event.key === 'ArrowDown'
            ? (current + 1) % controls.length
            : (current - 1 + controls.length) % controls.length;
        if (controls[index]) {
          event.preventDefault();
          controls[index].focus();
        }
      }}
    >
      <div className="command-search">
        <Search size={18} style={{ color: 'var(--ink-faint)' }} />
        <input
          aria-label="Search authorized pages"
          placeholder="Where would you like to go?"
          value={search}
          onChange={event => setSearch(event.target.value)}
        />
        <button className="icon-button" onClick={close} aria-label="Close command palette">
          <X size={16} />
        </button>
      </div>
      <p className="command-hint">Workspace navigation · ↑ ↓ to move · Enter to open · Esc to close</p>
      <div className="command-results">
        {results.map(entry => (
          <button data-command key={entry.path} onClick={() => choose(entry.path)}>
            <entry.icon size={17} style={{ color: 'var(--accent)' }} />
            <span>{entry.title}</span>
            <ArrowUpRight size={14} style={{ color: 'var(--ink-faint)' }} />
          </button>
        ))}
        {!results.length && <p style={{ padding: '14px 12px', fontSize: 13 }}>No authorized page matches this search.</p>}
      </div>
    </dialog>
  );
}
