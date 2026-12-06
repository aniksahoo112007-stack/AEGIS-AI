import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Filter, RefreshCw, Search, X } from 'lucide-react';
import { configurationPageSchema, userDirectorySchema } from '@aegis/shared';
import { api } from '../../services/api';
import { useAuth } from '../../providers/AuthProvider';
import { isAccessDenied } from '../AcademicUI';

export interface ReferenceOption {
  id: string;
  name: string;
  departmentId?: string;
  classroomId?: string;
  facultyIds?: string[];
  section?: string;
  academicYear?: string;
  departmentName?: string;
  classroomName?: string;
}

export interface CompactPickerProps {
  label: string;
  kind: 'departments' | 'classrooms' | 'subjects' | 'faculty' | 'students';
  value: string[];
  multiple?: boolean;
  change(ids: string[]): void;
  allowedIds?: readonly string[];
  departmentId?: string;
  classroomIds?: readonly string[];
  disabled?: boolean;
  variant?: 'inline' | 'popover';
}

export function CompactPicker(props: CompactPickerProps) {
  return (
    <ScopedCompactPicker
      key={[
        props.kind,
        props.departmentId ?? '',
        props.classroomIds?.join(',') ?? '',
        props.allowedIds?.join(',') ?? '',
        props.variant ?? 'inline',
      ].join('|')}
      {...props}
    />
  );
}

function ScopedCompactPicker({
  label,
  kind,
  value,
  multiple = false,
  change,
  allowedIds,
  departmentId,
  classroomIds,
  disabled = false,
  variant = 'inline',
}: CompactPickerProps) {
  const { user } = useAuth();
  const [cursors, setCursors] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [open, setOpen] = useState(false);
  const [selectedLabels, setSelectedLabels] = useState<Record<string, string>>({});
  const anchorRef = useRef<HTMLDivElement>(null);
  const after = cursors.at(-1) ?? '';

  useEffect(() => {
    if (variant !== 'popover' || !open) return;
    const onDown = (event: MouseEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [variant, open]);

  const query = useQuery<{ items: ReferenceOption[]; nextCursor: string | null }>({
    queryKey: [
      'institution',
      user?.uid,
      'reference',
      kind,
      after,
      search,
      departmentId,
      classroomIds?.join(','),
      allowedIds?.join(','),
    ],
    enabled: !disabled && (variant === 'inline' || open || value.length > 0),
    queryFn: async ({ signal }) => {
      const tail = `limit=20&search=${encodeURIComponent(search)}${departmentId ? `&departmentId=${encodeURIComponent(departmentId)}` : ''}${classroomIds?.length === 1 ? `&classroomId=${encodeURIComponent(classroomIds[0] ?? '')}` : ''}${after ? `&after=${encodeURIComponent(after)}` : ''}`;
      if (kind === 'faculty' || kind === 'students') {
        const page = await api(
          `/admin/users?${tail}&role=${kind === 'faculty' ? 'faculty' : 'student'}&status=active`,
          userDirectorySchema,
          { signal },
        );
        return {
          items: page.items.map(row => ({
            id: row.id,
            name: row.displayName,
            departmentId: row.departmentId,
            departmentName: row.departmentName,
          })),
          nextCursor: page.nextCursor,
        };
      }
      return api(`/admin/directory/${kind}?${tail}&status=active`, configurationPageSchema, { signal }).then(page => ({
        items: page.items.filter(row => row.status === 'active'),
        nextCursor: page.nextCursor,
      }));
    },
  });

  const options =
    query.data?.items.filter(
      row =>
        (!allowedIds || allowedIds.includes(row.id)) &&
        (!departmentId || row.departmentId === departmentId) &&
        (!classroomIds || (!!row.classroomId && classroomIds.includes(row.classroomId))),
    ) ?? [];

  function toggleOption(row: ReferenceOption, checked: boolean) {
    if (checked) {
      setSelectedLabels(prev => ({ ...prev, [row.id]: row.name }));
    }
    if (multiple) {
      change(checked ? [...new Set([...value, row.id])] : value.filter(id => id !== row.id));
    } else {
      change(checked ? [row.id] : []);
      if (variant === 'popover' && checked) setOpen(false);
    }
  }

  const resolvedNames = value.map(id => options.find(o => o.id === id)?.name ?? selectedLabels[id]).filter(Boolean);
  const triggerSummary =
    value.length === 0
      ? `${label}: All`
      : value.length === 1
        ? `${label}: ${resolvedNames[0] ?? '1 selected'}`
        : `${label}: ${value.length} selected`;

  const listBody = (
    <fieldset className="picker-inline" disabled={disabled}>
      <legend className="picker-inline-legend">
        <span>{label}</span>
        {value.length > 0 && <span className="picker-count-pill">{value.length} selected</span>}
      </legend>

      <div className="picker-search-bar">
        <label>
          <span className="sr-only">Search {label.toLowerCase()}</span>
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            placeholder={`Search ${label.toLowerCase()}…`}
            value={draft}
            maxLength={80}
            onChange={e => setDraft(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                e.preventDefault();
                setSearch(draft);
                setCursors([]);
              }
            }}
          />
        </label>
        <button
          type="button"
          className="text-link"
          onClick={() => {
            setSearch(draft);
            setCursors([]);
          }}
        >
          Find
        </button>
        <button
          type="button"
          className="icon-button"
          style={{ width: 28, height: 28 }}
          aria-label={`Refresh ${label.toLowerCase()} options`}
          disabled={query.isFetching}
          onClick={() => {
            void query.refetch();
          }}
        >
          <RefreshCw size={13} className={query.isFetching ? 'spin' : undefined} />
        </button>
      </div>

      {disabled ? (
        <div className="picker-list">
          <p className="muted" style={{ padding: '10px 8px', fontSize: 12.5 }}>
            Select the required parent association first.
          </p>
        </div>
      ) : query.isPending ? (
        <div className="picker-list">
          <p className="muted" style={{ padding: '10px 8px' }}>
            Reading authorized associations…
          </p>
        </div>
      ) : query.error && (!query.data || isAccessDenied(query.error)) ? (
        <div className="picker-list">
          <p role="alert" style={{ padding: '8px', fontSize: 12.5, color: 'var(--crimson)' }}>
            {query.error.message}{' '}
            <button
              type="button"
              className="text-link"
              onClick={() => {
                void query.refetch();
              }}
            >
              Retry
            </button>
          </p>
        </div>
      ) : (
        <>
          {query.error && (
            <p role="alert" style={{ padding: '6px 10px', fontSize: 12, color: 'var(--amber)' }}>
              Refresh failed; previous authorized options retained.
            </p>
          )}
          <div className="picker-list">
            {options.map(row => {
              const checked = value.includes(row.id);
              const meta = [row.departmentName, row.classroomName, row.academicYear, row.section]
                .filter(item => Boolean(item) && item !== row.name)
                .join(' · ');
              return (
                <label key={row.id} className={`picker-option ${checked ? 'selected' : ''}`}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={event => toggleOption(row, event.target.checked)}
                  />
                  <span>{row.name}</span>
                  {meta && <small className="picker-option-meta">{meta}</small>}
                </label>
              );
            })}
            {!options.length && (
              <p className="muted" style={{ padding: '10px 8px', fontSize: 12.5 }}>
                No matching active options on this page.
              </p>
            )}
          </div>
          <div className="picker-inline-footer">
            <button type="button" className="text-link" disabled={!value.length} onClick={() => change([])}>
              Clear
            </button>
            <div className="academic-toolbar" style={{ gap: 4 }}>
              <button
                type="button"
                className="button secondary small"
                disabled={!cursors.length || query.isFetching}
                onClick={() => setCursors(values => values.slice(0, -1))}
              >
                Prev
              </button>
              <button
                type="button"
                className="button secondary small"
                disabled={!query.data?.nextCursor || query.isFetching}
                onClick={() => {
                  const next = query.data?.nextCursor;
                  if (next) setCursors(values => [...values, next]);
                }}
              >
                Next
              </button>
            </div>
          </div>
        </>
      )}
    </fieldset>
  );

  if (variant === 'popover') {
    return (
      <div className="picker-popover-anchor" ref={anchorRef}>
        <button
          type="button"
          className={`picker-trigger-btn ${value.length > 0 ? 'has-value' : ''}`}
          aria-expanded={open}
          disabled={disabled}
          onClick={() => setOpen(v => !v)}
        >
          <Filter size={13} />
          <span>{triggerSummary}</span>
          {value.length > 0 ? (
            <span
              role="button"
              tabIndex={0}
              aria-label={`Clear ${label}`}
              onClick={e => {
                e.stopPropagation();
                change([]);
              }}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  change([]);
                }
              }}
              style={{ display: 'inline-flex', alignItems: 'center' }}
            >
              <X size={13} />
            </span>
          ) : (
            <ChevronDown size={14} />
          )}
        </button>
        {open && <div className="picker-popover-panel">{listBody}</div>}
      </div>
    );
  }

  return listBody;
}
