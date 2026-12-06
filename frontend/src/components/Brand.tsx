import { Link } from 'react-router-dom';

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link to="/" className="brand" aria-label="AEGIS AI home">
      <span className="brand-mark" aria-hidden="true">
        <img src="/aegis.svg" alt="" width="22" height="22" />
      </span>
      <span className="brand-text">
        <span>
          AEGIS<span className="brand-ai"> AI</span>
        </span>
        {!compact && <small>ACADEMIC INTELLIGENCE</small>}
      </span>
    </Link>
  );
}
