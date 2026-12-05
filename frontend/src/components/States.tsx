import { Component, type ReactNode } from 'react';
import { AlertCircle, LoaderCircle, ArrowRight, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
export function Loading({ text = 'Preparing your workspace…' }: { text?: string }) { return <div className="state" role="status" aria-busy="true"><LoaderCircle className="spin" size={25}/><p>{text}</p><div className="skeleton-layout" aria-hidden="true"><span/><span/></div></div>; }
export function ErrorState({ error, retry }: { error: Error; retry?: () => void }) { return <div className="state error-state" role="alert"><AlertCircle size={27}/><h2>We couldn’t load this</h2><p>{error.message}</p>{retry && <button className="button secondary" onClick={retry}>Try again</button>}</div>; }
export function StatusPage({ forbidden = false }: { forbidden?: boolean }) { return <main className="status-page"><ShieldAlert size={44}/><span className="eyebrow">{forbidden ? '403 · ACCESS RESTRICTED' : '404 · OFF THE MAP'}</span><h1>{forbidden ? 'This area needs a different role.' : 'A little outside the syllabus.'}</h1><p>{forbidden ? 'Your account does not have permission to view this workspace.' : 'The page you’re looking for doesn’t exist.'}</p><Link className="button" to="/app">Go to my workspace <ArrowRight size={16}/></Link></main>; }
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <main className="status-page"><h1>The workspace hit a problem.</h1><p>Reload the page to restore your session.</p><button className="button" onClick={() => location.reload()}>Reload workspace</button></main> : this.props.children; }
}
