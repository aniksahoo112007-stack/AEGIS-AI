import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Search, UserPlus } from 'lucide-react';
import { userDirectorySchema } from '@aegis/shared';
import { api } from '../services/api';
import { useAuth } from '../providers/AuthProvider';
import { AcademicFrame, PageControls, RecordTable } from '../components/AcademicUI';
import { StatusBadge } from '../components/ui/StatusBadge';
import { ReferencePicker } from './InstitutionManagement';
import AdminDelete from '../components/AdminDelete';
import TeachingAssignment from '../components/TeachingAssignment';
import AccountProvisioning from '../components/AccountProvisioning';
import AccountAccessControl from '../components/AccountAccessControl';

export default function UserDirectory({ initialRole = '' }: { initialRole?: '' | 'student' | 'faculty' }) {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [cursors, setCursors] = useState<string[]>([]);
  const [role, setRole] = useState<string>(initialRole);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [departmentId, setDepartment] = useState('');
  const [classroomId, setClassroom] = useState('');
  const [creating, setCreating] = useState<'student' | 'faculty' | null>(null);
  const [resumeId, setResumeId] = useState('');
  const [deleteNotice, setDeleteNotice] = useState('');

  const after = cursors.at(-1) ?? '';
  const operationId = params.get('accountOperation') ?? '';

  function operation(id: string) {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      if (id) next.set('accountOperation', id);
      else next.delete('accountOperation');
      return next;
    });
  }

  const query = useQuery({
    queryKey: ['institution', user?.uid, 'users', after, role, status, search, departmentId, classroomId],
    queryFn: ({ signal }) =>
      api(
        `/admin/users?limit=20&search=${encodeURIComponent(search)}${departmentId ? `&departmentId=${encodeURIComponent(departmentId)}` : ''}${classroomId ? `&classroomId=${encodeURIComponent(classroomId)}` : ''}${role ? `&role=${role}` : ''}${status ? `&status=${status}` : ''}${after ? `&after=${after}` : ''}`,
        userDirectorySchema,
        { signal },
      ),
  });

  return (
    <AcademicFrame
      eyebrow="PEOPLE & ACCESS"
      title={
        initialRole === 'student'
          ? 'Student management'
          : initialRole === 'faculty'
            ? 'Faculty management'
            : 'People & accounts'
      }
      description="Create trusted accounts, connect academic assignments and follow onboarding without changing your own session."
      actions={
        <>
          <button
            type="button"
            className="button small"
            onClick={() => {
              operation('');
              setCreating('student');
            }}
          >
            <UserPlus size={14} /> Add Student
          </button>
          <button
            type="button"
            className="button secondary small"
            onClick={() => {
              operation('');
              setCreating('faculty');
            }}
          >
            <UserPlus size={14} /> Add Faculty
          </button>
        </>
      }
      pending={query.isPending}
      refreshing={query.isFetching}
      error={query.error}
      hasData={!!query.data}
      refresh={() => {
        void query.refetch();
      }}
    >
      {deleteNotice && (
        <p role="status" className="inline-success">
          {deleteNotice}
        </p>
      )}

      <article className="panel directory-panel">
        <div className="directory-bar">
          <div className="directory-bar-filters">
            <form
              className="search-pill-form"
              onSubmit={event => {
                event.preventDefault();
                setSearch(draft);
                setCursors([]);
              }}
            >
              <div className="search-input-wrap">
                <Search size={15} aria-hidden="true" />
                <input
                  type="search"
                  aria-label="Search names, email or institutional identifier"
                  placeholder="Search name, email or ID…"
                  maxLength={80}
                  value={draft}
                  onChange={event => setDraft(event.target.value)}
                />
              </div>
              <button className="button secondary small">Search</button>
            </form>

            <select
              aria-label="Role filter"
              className="filter-select-inline"
              value={role}
              onChange={event => {
                setRole(event.target.value);
                setClassroom('');
                setCursors([]);
              }}
            >
              <option value="">All roles</option>
              <option value="student">Student</option>
              <option value="faculty">Faculty</option>
              <option value="administrator">Administrator</option>
            </select>

            <select
              aria-label="Account status filter"
              className="filter-select-inline"
              value={status}
              onChange={event => {
                setStatus(event.target.value);
                setCursors([]);
              }}
            >
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
            </select>

            <ReferencePicker
              variant="popover"
              label="Department"
              kind="departments"
              value={departmentId ? [departmentId] : []}
              change={ids => {
                setDepartment(ids[0] ?? '');
                setClassroom('');
                setCursors([]);
              }}
            />

            {role === 'student' && (
              <ReferencePicker
                key={departmentId}
                variant="popover"
                label="Classroom"
                kind="classrooms"
                departmentId={departmentId || undefined}
                value={classroomId ? [classroomId] : []}
                change={ids => {
                  setClassroom(ids[0] ?? '');
                  setCursors([]);
                }}
              />
            )}
          </div>
        </div>

        <RecordTable
          caption="Institution profiles; search scans up to 200 scoped records per request"
          columns={[
            'Person',
            'Identifier',
            'Department',
            'Classroom / teaching',
            'Role',
            'Status',
            'Onboarding',
            'Actions',
          ]}
          rows={
            query.data?.items.map(row => ({
              key: row.id,
              cells: [
                <div className="cell-person">
                  <span className="avatar" aria-hidden="true">
                    {row.displayName.slice(0, 2).toUpperCase()}
                  </span>
                  <div className="cell-primary">
                    <strong>{row.displayName}</strong>
                    <small className="directory-email">{row.email ?? ''}</small>
                  </div>
                </div>,
                <span className="code-chip">{row.institutionIdentifier ?? 'Not recorded'}</span>,
                row.departmentName ?? 'Not recorded',
                <div className="cell-primary">
                  <span>
                    {(row.role === 'faculty' ? row.teachingAssignments : row.classroomNames)?.join('; ') || 'Unassigned'}
                  </span>
                  {row.relationshipsLimited && <small>First 100 relationships shown</small>}
                </div>,
                <StatusBadge value={row.role} />,
                <StatusBadge value={row.status} />,
                <StatusBadge
                  value={row.passwordChangeRequired ? 'setup_required' : (row.onboarding ?? 'existing')}
                  label={
                    row.passwordChangeRequired
                      ? 'Password required'
                      : row.onboarding === 'setup_required'
                        ? 'Verification required'
                        : row.onboarding === 'ready'
                          ? 'Verified'
                          : 'Existing profile'
                  }
                />,
                row.role === 'administrator' ? (
                  <span className="muted">Trusted CLI only</span>
                ) : (
                  <div className="row-actions">
                    {row.role === 'faculty' && (
                      <TeachingAssignment facultyId={row.id} departmentId={row.departmentId} name={row.displayName} />
                    )}
                    <AccountAccessControl uid={row.id} name={row.displayName} status={row.status} />
                    <AdminDelete
                      onDeleted={setDeleteNotice}
                      kind="users"
                      id={row.id}
                      name={row.displayName}
                      confirmation={row.email ?? row.displayName}
                    />
                  </div>
                ),
              ],
            })) ?? []
          }
        />

        <div className="directory-footer">
          <span>
            Administrator-role grants remain in the trusted IAM provisioning process. New setup never alters academic
            history.
          </span>
          <PageControls
            canBack={cursors.length > 0}
            next={query.data?.nextCursor ?? null}
            pending={query.isFetching}
            back={() => setCursors(values => values.slice(0, -1))}
            forward={() => {
              const next = query.data?.nextCursor;
              if (next) setCursors(values => [...values, next]);
            }}
          />
        </div>
      </article>

      <details>
        <summary>Resume an interrupted account setup</summary>
        <div className="academic-toolbar" style={{ marginTop: 8 }}>
          <label style={{ flex: 1, minWidth: 260 }}>
            Saved operation reference
            <input
              placeholder="UUID operation reference"
              value={resumeId}
              maxLength={36}
              onChange={e => setResumeId(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="button secondary small"
            style={{ alignSelf: 'flex-end' }}
            disabled={!/^[0-9a-f-]{36}$/i.test(resumeId)}
            onClick={() => {
              setCreating(null);
              operation(resumeId);
            }}
          >
            Open saved account setup
          </button>
        </div>
        <p className="muted" style={{ marginTop: 8 }}>
          Operations are visible only to the same authorized administrator in the same institution. Existing identities
          are never silently reassigned.
        </p>
      </details>

      {(creating || operationId) && (
        <AccountProvisioning
          initialRole={creating ?? 'student'}
          operationId={operationId}
          onOperation={operation}
          close={() => {
            setCreating(null);
            operation('');
          }}
        />
      )}
    </AcademicFrame>
  );
}
