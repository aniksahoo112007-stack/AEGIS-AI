import { Link } from 'react-router-dom';
export function Brand({ compact = false }: { compact?: boolean }) {
  return <Link to="/" className="brand" aria-label="AEGIS AI home"><img src="/aegis.svg" alt="" width="38" height="38"/><span>AEGIS<span className="brand-ai"> AI</span>{!compact && <small>ACADEMIC INTELLIGENCE</small>}</span></Link>;
}
