import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, Users } from 'lucide-react';
import {
  classroomWriteSchema,
  configurationPageSchema,
  departmentWriteSchema,
  enrollmentPageSchema,
  enrollmentWriteSchema,
  subjectWriteSchema,
  writeResultSchema,
} from '@aegis/shared';
import type { z } from 'zod';
import { api } from '../services/api';
import { useAuth } from '../providers/AuthProvider';
import { AcademicFrame, PageControls, RecordTable, isAccessDenied } from '../components/AcademicUI';
import { Loading } from '../components/States';
import { refreshAcademicData } from '../lib/academic-cache';
import AdminDelete from '../components/AdminDelete';
import SubjectOffering from '../components/SubjectOffering';
import AdminClassroomRoster from '../components/AdminClassroomRoster';
import { SideDrawer } from '../components/ui/SideDrawer';
import { StatusBadge } from '../components/ui/StatusBadge';
import { CompactPicker, type CompactPickerProps } from '../components/ui/CompactPicker';

type Kind = 'departments' | 'classrooms' | 'subjects';
type ConfigRow = z.infer<typeof configurationPageSchema>['items'][number];
type Command =
  | { kind: 'departments'; id: string; body: z.infer<typeof departmentWriteSchema> }
  | { kind: 'classrooms'; id: string; body: z.infer<typeof classroomWriteSchema> }
  | { kind: 'subjects'; id: string; body: z.infer<typeof subjectWriteSchema> };

const singularLabel: Record<Kind, string> = {
  departments: 'department',
  classrooms: 'classroom',
  subjects: 'subject',
};

export function ReferencePicker(props: CompactPickerProps) {
  return <CompactPicker {...props} />;
}

export default function InstitutionManagement({ kind }: { kind: Kind }) {
  const { user } = useAuth();
  const cache = useQueryClient();
  const [cursors, setCursors] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [draftSearch, setDraftSearch] = useState('');
  const [filterDepartment, setFilterDepartment] = useState('');
  const [filterClassroom, setFilterClassroom] = useState('');
  const [deleteNotice, setDeleteNotice] = useState('');
  const [lastSaved, setLastSaved] = useState<{ id: string; name: string } | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [editing, setEditing] = useState<ConfigRow | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [status, setStatus] = useState<'active' | 'archived'>('active');
  const [departmentId, setDepartment] = useState('');
  const [classroomId, setClassroom] = useState('');
  const [facultyIds, setFaculty] = useState<string[]>([]);
  const [academicYear, setYear] = useState('');
  const [semester, setSemester] = useState('');
  const [section, setSection] = useState('');
  const [validation, setValidation] = useState('');

  const after = cursors.at(-1) ?? '';
  const query = useQuery({
    queryKey: ['institution', user?.uid, 'directory', kind, after, search, filterDepartment, filterClassroom],
    queryFn: ({ signal }) =>
      api(
        `/admin/directory/${kind}?limit=20&search=${encodeURIComponent(search)}${filterDepartment ? `&departmentId=${encodeURIComponent(filterDepartment)}` : ''}${filterClassroom ? `&classroomId=${encodeURIComponent(filterClassroom)}` : ''}${after ? `&after=${after}` : ''}`,
        configurationPageSchema,
        { signal },
      ),
  });

  const room = useQuery({
    queryKey: ['institution', user?.uid, 'record', 'classrooms', classroomId],
    queryFn: ({ signal }) =>
      api(
        `/admin/directory/classrooms/${encodeURIComponent(classroomId)}`,
        configurationPageSchema.shape.items.element,
        { signal },
      ),
    enabled: kind === 'subjects' && !!classroomId,
    retry: false,
  });

  function resetForm() {
    setValidation('');
    setEditing(null);
    setName('');
    setCode('');
    setStatus('active');
    setDepartment('');
    setClassroom('');
    setFaculty([]);
    setYear('');
    setSemester('');
    setSection('');
  }

  function openCreate() {
    resetForm();
    mutation.reset();
    setDrawerOpen(true);
  }

  function closeDrawer() {
    setDrawerOpen(false);
    resetForm();
    mutation.reset();
  }

  const mutation = useMutation({
    mutationFn: (command: Command) =>
      api(`/admin/${command.kind}/${command.id}`, writeResultSchema, { patch: command.body }),
    onSuccess: async (result, command) => {
      setLastSaved({ id: result.id, name: command.body.value.name });
      setDrawerOpen(false);
      resetForm();
      await refreshAcademicData(cache, user?.uid);
    },
  });

  function edit(row: ConfigRow) {
    mutation.reset();
    setValidation('');
    setEditing(row);
    setName(row.name);
    setCode(row.code ?? '');
    setStatus(row.status);
    setDepartment(row.departmentId ?? '');
    setClassroom(row.classroomId ?? '');
    setFaculty(row.facultyIds ?? []);
    setYear(row.academicYear ?? '');
    setSemester(row.semester ?? '');
    setSection(row.section ?? '');
    setDrawerOpen(true);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const id = editing?.id ?? crypto.randomUUID();
    const context = { operationId: crypto.randomUUID(), expectedRevision: editing?.revision };
    if (kind === 'departments') {
      const parsed = departmentWriteSchema.safeParse({ ...context, value: { name, code, status } });
      if (parsed.success) {
        setValidation('');
        mutation.mutate({ kind, id, body: parsed.data });
      } else {
        setValidation(parsed.error.issues.map(issue => issue.message).join('. '));
      }
    } else if (kind === 'classrooms') {
      const parsed = classroomWriteSchema.safeParse({
        ...context,
        value: { name, departmentId, academicYear, semester, section, facultyIds, status },
      });
      if (parsed.success) {
        setValidation('');
        mutation.mutate({ kind, id, body: parsed.data });
      } else {
        setValidation(parsed.error.issues.map(issue => issue.message).join('. '));
      }
    } else {
      const parsed = subjectWriteSchema.safeParse({
        ...context,
        value: {
          name,
          code,
          classroomId,
          departmentId: room.data?.departmentId ?? departmentId,
          facultyIds,
          status,
        },
      });
      if (parsed.success) {
        setValidation('');
        mutation.mutate({ kind, id, body: parsed.data });
      } else {
        setValidation(parsed.error.issues.map(issue => issue.message).join('. '));
      }
    }
  }

  const disabled = mutation.isPending || mutation.isError;
  const subjectBlocked =
    kind === 'subjects' &&
    (!room.data ||
      room.data.id !== classroomId ||
      room.data.departmentId !== departmentId ||
      room.isPending ||
      isAccessDenied(room.error));

  const isUnfilteredEmpty =
    !!query.data && query.data.items.length === 0 && !search && !filterDepartment && !filterClassroom && !after;

  const formContent = (
    <>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <fieldset disabled={disabled} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="academic-form-grid">
            <label>
              Name
              <input
                required
                minLength={2}
                maxLength={100}
                value={name}
                onChange={event => setName(event.target.value)}
              />
            </label>
            {kind !== 'classrooms' && (
              <label>
                Institutional code
                <input
                  required
                  maxLength={30}
                  pattern="[a-zA-Z0-9_-]+"
                  value={code}
                  disabled={!!editing?.code}
                  onChange={event => setCode(event.target.value)}
                />
              </label>
            )}
            <label>
              Status
              <select
                value={status}
                onChange={event => {
                  const value = event.target.value;
                  if (value === 'active' || value === 'archived') setStatus(value);
                }}
              >
                <option value="active">Active</option>
                <option value="archived">Archive (safe reference checks apply)</option>
              </select>
            </label>
            {kind === 'classrooms' && (
              <>
                <label>
                  Academic year
                  <input
                    required
                    maxLength={20}
                    placeholder="2026–27"
                    value={academicYear}
                    onChange={event => setYear(event.target.value)}
                  />
                </label>
                <label>
                  Semester
                  <input maxLength={30} value={semester} onChange={event => setSemester(event.target.value)} />
                </label>
                <label>
                  Section
                  <input
                    required
                    maxLength={30}
                    value={section}
                    onChange={event => setSection(event.target.value)}
                  />
                </label>
              </>
            )}
          </div>

          {kind === 'classrooms' && (
            <ReferencePicker
              label="Department association"
              kind="departments"
              value={departmentId ? [departmentId] : []}
              change={values => setDepartment(values[0] ?? '')}
            />
          )}

          {kind === 'subjects' && (
            <>
              <ReferencePicker
                label="Department association"
                kind="departments"
                disabled={!!editing}
                value={departmentId ? [departmentId] : []}
                change={ids => {
                  setDepartment(ids[0] ?? '');
                  setClassroom('');
                  setFaculty([]);
                }}
              />
              <ReferencePicker
                key={departmentId}
                departmentId={departmentId || undefined}
                label="Classroom association"
                kind="classrooms"
                disabled={!!editing || !departmentId}
                value={classroomId ? [classroomId] : []}
                change={values => {
                  setClassroom(values[0] ?? '');
                  setFaculty([]);
                }}
              />
              <p className="muted">
                Department is inherited from the selected classroom:{' '}
                <strong>{room.data?.departmentName ?? 'Choose a classroom first'}</strong>.{' '}
                {room.error && (
                  <span role="alert" style={{ color: 'var(--crimson)' }}>
                    Classroom could not be verified.{' '}
                    <button
                      type="button"
                      className="text-link"
                      disabled={room.isFetching}
                      onClick={() => {
                        void room.refetch();
                      }}
                    >
                      Refresh selected classroom
                    </button>
                  </span>
                )}
              </p>
            </>
          )}

          {kind !== 'departments' && (
            <ReferencePicker
              label="Assigned faculty (optional)"
              kind="faculty"
              multiple
              allowedIds={kind === 'subjects' ? (room.data?.facultyIds ?? []) : undefined}
              value={facultyIds}
              change={setFaculty}
            />
          )}

          <p className="muted">
            Archival retains historical records and removes the item from active selectors. Active child relationships
            must be resolved first.
          </p>

          <div className="dialog-actions">
            <button className="button secondary" type="button" onClick={closeDrawer}>
              Cancel
            </button>
            <button className="button" disabled={subjectBlocked}>
              {mutation.isPending ? 'Saving…' : 'Save institutional record'}
            </button>
          </div>
        </fieldset>
      </form>

      {validation && (
        <p role="alert" className="inline-error">
          {validation}
        </p>
      )}
      {mutation.isError && (
        <div role="alert" className="inline-error">
          {mutation.error.message}
          <div className="academic-toolbar">
            <button
              className="button small"
              onClick={() => {
                if (mutation.variables) mutation.mutate(mutation.variables);
              }}
            >
              Retry same operation
            </button>
            <button
              className="button secondary small"
              onClick={() => {
                mutation.reset();
                void query.refetch();
              }}
            >
              Refresh before editing
            </button>
          </div>
        </div>
      )}
    </>
  );

  return (
    <AcademicFrame
      eyebrow="INSTITUTION DIRECTORY"
      title={`Manage ${kind}`}
      description="Institution-scoped associations, explicit assignments and audited changes."
      actions={
        <button type="button" className="button small" onClick={openCreate}>
          <Plus size={15} /> Create {singularLabel[kind]}
        </button>
      }
      pending={query.isPending}
      refreshing={query.isFetching}
      hasData={!!query.data}
      error={query.error}
      refresh={() => {
        void query.refetch();
      }}
    >
      {deleteNotice && (
        <p role="status" className="inline-success">
          {deleteNotice}
        </p>
      )}
      {(mutation.isSuccess || lastSaved) && (
        <p role="status" className="inline-success">
          Institutional record saved{lastSaved ? ` (${lastSaved.name})` : ''}. Related selectors have been refreshed.
        </p>
      )}

      <article className="panel directory-panel">
        <div className="directory-bar">
          <div className="directory-bar-filters">
            <form
              className="search-pill-form"
              onSubmit={event => {
                event.preventDefault();
                setSearch(draftSearch);
                setCursors([]);
              }}
            >
              <div className="search-input-wrap">
                <Search size={15} aria-hidden="true" />
                <input
                  type="search"
                  aria-label="Search institution records"
                  placeholder={`Search ${kind}…`}
                  maxLength={80}
                  value={draftSearch}
                  onChange={event => setDraftSearch(event.target.value)}
                />
              </div>
              <button className="button secondary small">Search</button>
            </form>

            {kind !== 'departments' && (
              <ReferencePicker
                variant="popover"
                label="Department"
                kind="departments"
                value={filterDepartment ? [filterDepartment] : []}
                change={ids => {
                  setFilterDepartment(ids[0] ?? '');
                  setFilterClassroom('');
                  setCursors([]);
                }}
              />
            )}

            {kind === 'subjects' && (
              <ReferencePicker
                key={filterDepartment}
                variant="popover"
                label="Classroom"
                kind="classrooms"
                departmentId={filterDepartment || undefined}
                value={filterClassroom ? [filterClassroom] : []}
                change={ids => {
                  setFilterClassroom(ids[0] ?? '');
                  setCursors([]);
                }}
              />
            )}
          </div>
        </div>

        <RecordTable
          caption={`${kind} ordered by record identifier; search scans up to 200 scoped records per request`}
          columns={[
            'Name',
            kind === 'departments' ? 'Code' : 'Department',
            kind === 'subjects'
              ? 'Classroom & faculty'
              : kind === 'classrooms'
                ? 'Term & section'
                : 'Scope',
            'Status',
            'Actions',
          ]}
          rows={
            query.data?.items.map(row => ({
              key: row.id,
              cells: [
                <div className="cell-primary">
                  <strong>{row.name}</strong>
                  {row.code && kind === 'subjects' && <small className="mono">{row.code}</small>}
                  {row.definitionId && <small>Shared subject definition · independent classroom offering</small>}
                </div>,
                kind === 'departments' ? (
                  <span className="code-chip">{row.code ?? '—'}</span>
                ) : (
                  row.departmentName ?? 'Not recorded'
                ),
                kind === 'subjects' ? (
                  <div className="cell-primary">
                    <strong>{row.classroomName ?? 'Unavailable classroom'}</strong>
                    <small>{row.teacherNames?.join(', ') || 'Unassigned faculty'}</small>
                  </div>
                ) : kind === 'classrooms' ? (
                  <div className="cell-primary">
                    <strong>{row.academicYear ?? 'Year not recorded'}</strong>
                    <small>
                      {[row.semester || 'No semester', row.section ? `Sec ${row.section}` : 'No section'].join(' · ')}
                    </small>
                  </div>
                ) : (
                  'Institution-scoped'
                ),
                <StatusBadge value={row.status} />,
                <div className="row-actions">
                  <button type="button" disabled={disabled} className="text-link" onClick={() => edit(row)}>
                    Edit
                  </button>
                  {kind === 'classrooms' && (
                    <Link
                      className="text-link"
                      to={`/app/administrator/enrollments?classroom=${encodeURIComponent(row.id)}`}
                    >
                      Roster
                    </Link>
                  )}
                  {kind === 'subjects' && <SubjectOffering id={row.id} name={row.name} revision={row.revision} />}
                  <AdminDelete
                    onDeleted={setDeleteNotice}
                    kind={kind}
                    id={row.id}
                    name={row.name}
                    revision={row.revision}
                  />
                </div>,
              ],
            })) ?? []
          }
        />

        <div className="directory-footer">
          <span>{query.data?.items.length ?? 0} records on this page</span>
          <PageControls
            canBack={cursors.length > 0}
            next={query.data?.nextCursor ?? null}
            pending={query.isFetching}
            back={() => setCursors(values => values.slice(0, -1))}
            forward={() => {
              if (query.data?.nextCursor) setCursors(values => [...values, query.data.nextCursor!]);
            }}
          />
        </div>
      </article>

      {isUnfilteredEmpty && !drawerOpen && (
        <article className="panel">
          <div className="panel-header">
            <div>
              <span className="eyebrow">GET STARTED</span>
              <h2>Create your first {singularLabel[kind]}</h2>
            </div>
          </div>
          {formContent}
        </article>
      )}

      <SideDrawer
        open={drawerOpen}
        eyebrow="INSTITUTION CONFIGURATION"
        title={editing ? `Edit ${editing.name}` : `Create ${singularLabel[kind]}`}
        description="Referenced records must be active in this institution. Existing institutional codes cannot be reassigned."
        disabled={mutation.isPending}
        onClose={closeDrawer}
      >
        {formContent}
      </SideDrawer>
    </AcademicFrame>
  );
}

export function EnrollmentManagement() {
  const { user } = useAuth();
  const cache = useQueryClient();
  const [params] = useSearchParams();
  const [departmentId, setDepartment] = useState('');
  const [classroomId, setClassroom] = useState(params.get('classroom') ?? '');
  const [studentId, setStudent] = useState('');
  const [status, setStatus] = useState<'active' | 'completed' | 'withdrawn'>('active');
  const [revision, setRevision] = useState<number | undefined>();
  const [cursors, setCursors] = useState<string[]>([]);
  const [showRoster, setShowRoster] = useState(false);
  const [deleteNotice, setDeleteNotice] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);

  const after = cursors.at(-1) ?? '';
  const query = useQuery({
    queryKey: ['institution', user?.uid, 'enrollments', classroomId, after],
    queryFn: ({ signal }) =>
      api(`/admin/classrooms/${classroomId}/enrollments?limit=20${after ? `&after=${after}` : ''}`, enrollmentPageSchema, {
        signal,
      }),
    enabled: !!classroomId,
  });

  const mutation = useMutation({
    mutationFn: (input: z.infer<typeof enrollmentWriteSchema>) =>
      api('/admin/enrollments', writeResultSchema, { patch: input }),
    onSuccess: async () => {
      setRevision(undefined);
      setStudent('');
      setDrawerOpen(false);
      await refreshAcademicData(cache, user?.uid);
    },
  });

  function openNewEnrollment() {
    mutation.reset();
    setRevision(undefined);
    setStudent('');
    setStatus('active');
    setDrawerOpen(true);
  }

  return (
    <AcademicFrame
      eyebrow="CLASSROOM MEMBERSHIP"
      title="Student enrollment management"
      description="Select a classroom to inspect its enrollments, or enroll an existing institutional student."
      actions={
        <button type="button" className="button small" onClick={openNewEnrollment}>
          <Plus size={15} /> Enroll student
        </button>
      }
      pending={false}
      refreshing={query.isFetching}
      hasData={!!query.data || !classroomId}
      error={query.error}
      refresh={() => {
        if (classroomId) void query.refetch();
      }}
    >
      {deleteNotice && (
        <p role="status" className="inline-success">
          {deleteNotice}
        </p>
      )}
      {mutation.isSuccess && (
        <p role="status" className="inline-success">
          Enrollment saved.
        </p>
      )}

      <article className="panel directory-panel">
        <div className="directory-bar">
          <div className="directory-bar-filters">
            <ReferencePicker
              variant="popover"
              label="Department"
              kind="departments"
              value={departmentId ? [departmentId] : []}
              change={ids => {
                setDepartment(ids[0] ?? '');
                setClassroom('');
                setCursors([]);
                setShowRoster(false);
              }}
            />
            <ReferencePicker
              key={departmentId}
              variant="popover"
              label="Classroom"
              kind="classrooms"
              departmentId={departmentId || undefined}
              value={classroomId ? [classroomId] : []}
              change={values => {
                setClassroom(values[0] ?? '');
                setCursors([]);
                setShowRoster(false);
              }}
            />
          </div>
          {classroomId && (
            <button
              type="button"
              className="button secondary small"
              aria-expanded={showRoster}
              onClick={() => setShowRoster(value => !value)}
            >
              <Users size={14} /> {showRoster ? 'Hide named classroom roster' : 'Inspect named classroom roster'}
            </button>
          )}
        </div>

        {!classroomId ? (
          <div className="academic-empty">
            <Users size={28} style={{ color: 'var(--accent)' }} />
            <h3>Choose a classroom to inspect enrollments</h3>
            <p className="muted">
              Select a classroom filter above, or click <strong>Enroll student</strong> to create a new membership.
            </p>
          </div>
        ) : query.isPending ? (
          <div style={{ padding: 20 }}>
            <Loading text="Reading classroom enrollments…" />
          </div>
        ) : (
          <>
            {showRoster && (
              <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border)' }}>
                <AdminClassroomRoster key={classroomId} classroomId={classroomId} />
              </div>
            )}
            <RecordTable
              caption="Enrollments for the selected classroom"
              columns={['Student', 'Status', 'Actions']}
              rows={
                query.data?.items.map(row => ({
                  key: row.id,
                  cells: [
                    <strong>{row.studentName ?? 'Unavailable student'}</strong>,
                    <StatusBadge value={row.status} />,
                    <div className="row-actions">
                      <button
                        type="button"
                        className="text-link"
                        disabled={mutation.isPending || mutation.isError}
                        onClick={() => {
                          mutation.reset();
                          setStudent(row.studentId);
                          setStatus(row.status);
                          setRevision(row.revision);
                          setDrawerOpen(true);
                        }}
                      >
                        Edit enrollment
                      </button>
                      <AdminDelete
                        onDeleted={setDeleteNotice}
                        kind="enrollments"
                        id={row.id}
                        name={`enrollment for ${row.studentName ?? 'student'}`}
                        confirmation="DELETE"
                        revision={row.revision}
                      />
                    </div>,
                  ],
                })) ?? []
              }
            />
            <div className="directory-footer">
              <span>{query.data?.items.length ?? 0} enrollments on this page</span>
              <PageControls
                canBack={cursors.length > 0}
                next={query.data?.nextCursor ?? null}
                pending={query.isFetching}
                back={() => setCursors(values => values.slice(0, -1))}
                forward={() => {
                  if (query.data?.nextCursor) setCursors(values => [...values, query.data.nextCursor!]);
                }}
              />
            </div>
          </>
        )}
      </article>

      <SideDrawer
        open={drawerOpen}
        eyebrow="CLASSROOM ENROLLMENT"
        title={revision === undefined ? 'Enroll student' : 'Edit student enrollment'}
        description="Connect an active institutional student account to a classroom."
        disabled={mutation.isPending}
        onClose={() => {
          setDrawerOpen(false);
          setRevision(undefined);
          mutation.reset();
        }}
      >
        <form
          style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
          onSubmit={event => {
            event.preventDefault();
            mutation.mutate({
              operationId: crypto.randomUUID(),
              classroomId,
              studentId,
              status,
              expectedRevision: revision,
            });
          }}
        >
          <fieldset
            disabled={mutation.isPending || mutation.isError}
            style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
          >
            <ReferencePicker
              label="Enrollment department"
              kind="departments"
              value={departmentId ? [departmentId] : []}
              change={ids => {
                setDepartment(ids[0] ?? '');
                setClassroom('');
                setStudent('');
                setRevision(undefined);
                setCursors([]);
              }}
            />
            <ReferencePicker
              key={departmentId}
              label="Classroom"
              kind="classrooms"
              departmentId={departmentId || undefined}
              value={classroomId ? [classroomId] : []}
              change={values => {
                setClassroom(values[0] ?? '');
                setCursors([]);
                setRevision(undefined);
                setShowRoster(false);
              }}
            />
            <ReferencePicker
              key={departmentId + classroomId}
              label="Institutional Student"
              kind="students"
              departmentId={departmentId || undefined}
              value={studentId ? [studentId] : []}
              change={values => {
                setStudent(values[0] ?? '');
                setRevision(undefined);
              }}
            />
            <label>
              Enrollment status
              <select
                value={status}
                onChange={event => {
                  const value = event.target.value;
                  if (value === 'active' || value === 'completed' || value === 'withdrawn') setStatus(value);
                }}
              >
                <option value="active">Active</option>
                <option value="completed">Completed</option>
                <option value="withdrawn">Withdrawn</option>
              </select>
            </label>
            <p className="muted">
              {revision === undefined
                ? 'Creating a new unique enrollment. To modify an existing membership, select Edit enrollment from the directory.'
                : 'Editing the selected enrollment.'}
            </p>
            <div className="dialog-actions">
              <button
                type="button"
                className="button secondary"
                onClick={() => {
                  setDrawerOpen(false);
                  setStudent('');
                  setRevision(undefined);
                  mutation.reset();
                }}
              >
                Cancel
              </button>
              <button className="button" disabled={!classroomId || !studentId}>
                Save enrollment
              </button>
            </div>
          </fieldset>
        </form>

        {mutation.isError && (
          <div className="inline-error" role="alert">
            {mutation.error.message}
            <div className="academic-toolbar">
              <button
                className="button small"
                onClick={() => {
                  if (mutation.variables) mutation.mutate(mutation.variables);
                }}
              >
                Retry same enrollment operation
              </button>
              <button
                className="button secondary small"
                onClick={() => {
                  mutation.reset();
                  if (classroomId) void query.refetch();
                }}
              >
                Refresh before editing
              </button>
            </div>
          </div>
        )}
      </SideDrawer>
    </AcademicFrame>
  );
}
