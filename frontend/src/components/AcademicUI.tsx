import { lazy, Suspense, useEffect, useId, useRef, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { ErrorState, Loading } from './States';
import { ApiError } from '../services/api-client';

const EvidenceBars = lazy(() => import('./EvidenceBars'));

export const isAccessDenied = (error: Error | null) =>
  error instanceof ApiError && (error.status === 401 || error.status === 403);

export function AcademicFrame({
  title,
  description,
  eyebrow = 'CONNECTED ACADEMIC RECORDS',
  actions,
  pending,
  error,
  hasData,
  refreshing,
  refresh,
  children,
}: {
  title: string;
  description: string;
  eyebrow?: string;
  actions?: ReactNode;
  pending: boolean;
  error: Error | null;
  hasData: boolean;
  refreshing: boolean;
  refresh(): void;
  children: ReactNode;
}) {
  return (
    <div className="academic-center">
      <header className="academic-heading">
        <div>
          <span className="eyebrow">{eyebrow}</span>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
        <div className="academic-heading-actions">
          {actions}
          <button className="button secondary small" disabled={refreshing} onClick={refresh}>
            <RefreshCw size={14} className={refreshing ? 'spin' : undefined} />{' '}
            {refreshing ? 'Refreshing' : 'Refresh records'}
          </button>
        </div>
      </header>
      {pending ? (
        <Loading text="Reading your authorized academic records." />
      ) : error && (!hasData || isAccessDenied(error)) ? (
        <ErrorState error={error} retry={refresh} />
      ) : (
        <>
          {error && (
            <p className="inline-error" role="alert">
              Refresh failed: {error.message} Previously loaded records are still displayed.
            </p>
          )}
          {children}
        </>
      )}
    </div>
  );
}

export function Metrics({ items }: { items: { title: string; value: string | number; detail: string }[] }) {
  return (
    <section className="academic-metrics" aria-label="Academic metrics">
      {items.map(item => (
        <article key={item.title}>
          <span>{item.title}</span>
          <strong>{item.value}</strong>
          <small>{item.detail}</small>
        </article>
      ))}
    </section>
  );
}

export function EvidenceChart({
  title,
  data,
  hypothetical = false,
}: {
  title: string;
  data: { name: string; percentage: number }[];
  hypothetical?: boolean;
}) {
  return (
    <article className="panel">
      <h2>{title}</h2>
      {data.length ? (
        <>
          <Suspense fallback={<p role="status">Loading evidence chart…</p>}>
            <EvidenceBars title={title} data={data} hypothetical={hypothetical} />
          </Suspense>
          <details>
            <summary>View chart data</summary>
            <RecordTable
              caption={title}
              columns={['Evidence', 'Percentage']}
              rows={data.map((row, i) => ({ key: String(i), cells: [row.name, `${row.percentage.toFixed(2)}%`] }))}
            />
          </details>
          <p className="muted">
            {hypothetical
              ? 'Recorded baseline compared with explicit hypothetical marks; these are not historical observations or official final grades.'
              : 'Calculated from recorded evidence. Missing values are excluded.'}
          </p>
        </>
      ) : (
        <p className="academic-empty">No recorded evidence is available for this chart.</p>
      )}
    </article>
  );
}

export function RecordTable({
  caption,
  columns,
  rows,
}: {
  caption: string;
  columns: string[];
  rows: { key: string; cells: ReactNode[] }[];
}) {
  return (
    <div className="academic-table-wrap">
      <table className="academic-table">
        <caption>{caption}</caption>
        <thead>
          <tr>
            {columns.map(column => (
              <th scope="col" key={column}>
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length ? (
            rows.map(row => (
              <tr key={row.key}>
                {row.cells.map((cell, index) => (
                  <td key={index}>{cell}</td>
                ))}
              </tr>
            ))
          ) : (
            <tr>
              <td className="academic-table-empty" colSpan={columns.length}>
                No matching records in this view.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function PageControls({
  canBack,
  next,
  pending,
  back,
  forward,
}: {
  canBack: boolean;
  next: string | null;
  pending: boolean;
  back(): void;
  forward(): void;
}) {
  return (
    <div className="academic-toolbar">
      <button type="button" className="button secondary small" disabled={!canBack || pending} onClick={back}>
        Previous page
      </button>
      <button type="button" className="button secondary small" disabled={!next || pending} onClick={forward}>
        Next page
      </button>
    </div>
  );
}

export function ConfirmDialog({
  title,
  children,
  confirm,
  cancel,
  pending,
  tone = 'default',
}: {
  title: string;
  children: ReactNode;
  confirm(): void;
  cancel(): void;
  pending: boolean;
  tone?: 'default' | 'destructive';
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      className={`academic-dialog${tone === 'destructive' ? ' destructive-dialog' : ''}`}
      ref={ref}
      aria-labelledby={titleId}
      onCancel={event => {
        event.preventDefault();
        if (!pending) cancel();
      }}
    >
      <h2 id={titleId}>{title}</h2>
      {children}
      <div className="dialog-actions">
        <button type="button" className="button secondary" disabled={pending} onClick={cancel}>
          Cancel
        </button>
        <button
          type="button"
          className={`button${tone === 'destructive' ? ' danger' : ''}`}
          disabled={pending}
          onClick={confirm}
        >
          {pending ? 'Saving…' : 'Confirm submission'}
        </button>
      </div>
    </dialog>
  );
}

export const percent = (value: number | null) => (value === null ? 'No records' : `${value.toFixed(1)}%`);
