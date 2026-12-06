import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { facultyClassIntelligenceSchema } from '@aegis/shared';
import { api } from '../services/api';
import { useAuth } from '../providers/AuthProvider';
import { ErrorState, Loading } from './States';
import { isAccessDenied, RecordTable, percent } from './AcademicUI';
import { StatusBadge } from './ui/StatusBadge';
import FacultyRecoveryInspector from './FacultyRecoveryInspector';

export default function FacultyEarlyWarning({ classroomId }: { classroomId: string }) {
  const { user } = useAuth();
  const [subjectId, setSubjectId] = useState('');
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [selectedStudent, setSelectedStudent] = useState<{ id: string; name: string; subjectId: string } | null>(null);

  const query = useQuery({
    queryKey: ['faculty', user?.uid, 'intelligence', classroomId],
    queryFn: ({ signal }) =>
      api(`/faculty/classrooms/${encodeURIComponent(classroomId)}/intelligence`, facultyClassIntelligenceSchema, {
        signal,
      }),
    retry: false,
  });

  if (!query.data || isAccessDenied(query.error)) {
    return query.isPending ? (
      <Loading />
    ) : (
      <ErrorState
        error={query.error ?? new Error('Assigned classroom evidence unavailable')}
        retry={() => {
          void query.refetch();
        }}
      />
    );
  }

  const data = query.data;
  const rows = data.students.flatMap(student =>
    (student.forecast ?? [])
      .filter(risk => !subjectId || risk.subjectId === subjectId)
      .map(risk => ({ student, risk })),
  );
  const filtered = rows.filter(
    ({ student, risk }) =>
      (!category || risk.classification === category) &&
      student.displayName.toLowerCase().includes(search.toLowerCase()),
  );
  const pageCount = Math.max(1, Math.ceil(filtered.length / 20));
  const currentPage = Math.min(page, pageCount - 1);

  return (
    <>
      {query.error && (
        <p role="alert" className="inline-error">
          Refresh failed. Previously loaded authorized data is retained.
        </p>
      )}

      <article className="panel">
        <div className="panel-header">
          <div>
            <span className="eyebrow">PREVENTIVE ACADEMIC SUPPORT</span>
            <h2>Early Warning Center</h2>
            <p>
              Advisory signals within current assignments. No penalties, messages or interventions are triggered.
              Evaluated {new Date(data.measuredAt).toLocaleString()}.
            </p>
          </div>
          <span className="code-chip">{filtered.length} rows</span>
        </div>

        {data.limited && (
          <p className="inline-error">
            The evidence window is incomplete; classifications are insufficient-data views.
          </p>
        )}

        <div className="academic-form-grid">
          <label>
            Assigned subject
            <select
              value={subjectId}
              onChange={e => {
                setSubjectId(e.target.value);
                setPage(0);
              }}
            >
              <option value="">All assigned subjects</option>
              {data.subjects.map(s => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Support indicator
            <select
              value={category}
              onChange={e => {
                setCategory(e.target.value);
                setPage(0);
              }}
            >
              <option value="">All evidence states</option>
              {['attention', 'multiple_factors', 'insufficient_data', 'no_observation'].map(c => (
                <option key={c} value={c}>
                  {c.replaceAll('_', ' ')}
                </option>
              ))}
            </select>
          </label>
          <label>
            Student name
            <input
              type="search"
              placeholder="Filter by student…"
              value={search}
              onChange={e => {
                setSearch(e.target.value);
                setPage(0);
              }}
            />
          </label>
        </div>

        {!rows.length && (
          <p className="muted">
            No subject-level forecast evidence was returned. No empty result is treated as an absence of support needs.
          </p>
        )}

        <RecordTable
          caption="Subject distribution within this loaded assigned-classroom sample"
          columns={['Subject', 'Attention', 'Multiple factors', 'Insufficient evidence', 'No current observation']}
          rows={data.subjects
            .filter(s => !subjectId || s.id === subjectId)
            .map(s => ({
              key: s.id,
              cells: [
                <strong>{s.name}</strong>,
                ...['attention', 'multiple_factors', 'insufficient_data', 'no_observation'].map(
                  c => rows.filter(row => row.risk.subjectId === s.id && row.risk.classification === c).length,
                ),
              ],
            }))}
        />

        <RecordTable
          caption={`${filtered.length} student-subject rows; page ${currentPage + 1} of ${pageCount}`}
          columns={['Student / subject', 'Support evidence', 'Attendance / recovery', 'Inspection']}
          rows={filtered.slice(currentPage * 20, currentPage * 20 + 20).map(({ student, risk }) => ({
            key: `${student.id}-${risk.subjectId}`,
            cells: [
              <div className="cell-primary">
                <strong>{student.displayName}</strong>
                <small>{risk.name}</small>
              </div>,
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <StatusBadge value={risk.classification} />
                <details>
                  <summary>
                    {risk.classification.replaceAll('_', ' ')} · {risk.factors.length} observations
                  </summary>
                  {risk.factors.map((factor, i) => (
                    <div key={i} style={{ marginTop: 8 }}>
                      <strong>{factor.title}</strong>
                      <p className="muted">{factor.explanation}</p>
                      <p className="muted">
                        Observed {factor.observed.toFixed(2)}, threshold {factor.threshold.toFixed(2)}.{' '}
                        {factor.nextAction}
                      </p>
                      <p className="mono" style={{ fontSize: 11 }}>
                        Evidence: {factor.evidenceIds.join(', ')}
                      </p>
                    </div>
                  ))}
                  <ul>
                    {risk.missing.map(item => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                  <p className="muted">
                    Latest scope source: {risk.sourceFreshness ? new Date(risk.sourceFreshness).toLocaleString() : 'unavailable'}.
                  </p>
                </details>
              </div>,
              <div className="cell-primary">
                <strong>{percent(risk.attendance)}</strong>
                <small>
                  {risk.target === null
                    ? 'No institutional target configured'
                    : risk.consecutiveLimit === 'outside_exact_integer_range'
                      ? 'Exact consecutive-class count unavailable'
                      : risk.requiredConsecutive === null
                        ? 'No finite recovery to the configured target'
                        : `${risk.requiredConsecutive} consecutive classes to ${risk.target}%`}
                </small>
                <small>Remaining schedule unknown</small>
              </div>,
              <button
                type="button"
                className="text-link"
                onClick={() => setSelectedStudent({ id: student.id, name: student.displayName, subjectId: risk.subjectId })}
              >
                View student recovery options
              </button>,
            ],
          }))}
        />

        <div className="directory-footer" style={{ paddingInline: 0 }}>
          <div className="academic-toolbar">
            <Link className="text-link" to="/app/faculty/intelligence">
              Existing student intelligence
            </Link>
            <Link className="text-link" to="/app/faculty/support">
              Existing academic support notes
            </Link>
            <Link className="text-link" to="/app/faculty/copilot">
              Existing authorized support proposal workflow
            </Link>
          </div>
          <div className="academic-toolbar">
            <button
              type="button"
              className="button secondary small"
              disabled={currentPage === 0}
              onClick={() => setPage(currentPage - 1)}
            >
              Previous warning page
            </button>
            <button
              type="button"
              className="button secondary small"
              disabled={currentPage + 1 >= pageCount}
              onClick={() => setPage(currentPage + 1)}
            >
              Next warning page
            </button>
          </div>
        </div>
      </article>

      {selectedStudent && (
        <FacultyRecoveryInspector
          key={`${selectedStudent.id}:${selectedStudent.subjectId}`}
          classroomId={classroomId}
          student={selectedStudent}
          close={() => setSelectedStudent(null)}
        />
      )}
    </>
  );
}
