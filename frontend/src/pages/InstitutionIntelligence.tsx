import { useQuery } from '@tanstack/react-query';
import { institutionalIntelligenceSchema } from '@aegis/shared';
import { api } from '../services/api';
import { useAuth } from '../providers/AuthProvider';
import { AcademicFrame, RecordTable } from '../components/AcademicUI';
export default function InstitutionIntelligence() {
  const { user } = useAuth();
  const query = useQuery({ queryKey: ['institution-intelligence', user?.uid], queryFn: ({ signal }) => api('/admin/intelligence', institutionalIntelligenceSchema, { signal }) });
  const data = query.data;
  return <AcademicFrame title="Institution evidence intelligence" description="Saved academic evidence coverage and privacy-preserving support distribution." pending={query.isPending} error={query.error} hasData={!!data} refreshing={query.isFetching} refresh={() => { void query.refetch(); }}>
    {data && <><section className="student-hero"><div><span className="eyebrow">SAVED EVIDENCE COVERAGE</span><h2>{data.eligibleSnapshots} eligible student snapshots</h2><p>{data.savedSnapshots} saved snapshots inspected. Eligibility requires an active student, active enrollment and current engine/policy version. This is a saved-evidence sample, not a live institutional risk census.</p><p>Latest saved checkpoint: {data.latestSavedAt ? new Date(data.latestSavedAt).toLocaleString() : 'No snapshots saved'}.</p></div></section><article className="panel"><h2>Support observation distribution</h2><RecordTable caption={`Saved category counts; groups below ${data.minimumGroupSize} suppressed`} columns={['Saved category', 'Students in eligible saved sample']} rows={data.categories.map(c => ({ key: c.category, cells: [c.category.replaceAll('_', ' '), c.count ?? `Suppressed (<${data.minimumGroupSize})`] }))}/><p className="muted">Policy version {data.currentPolicyVersion}. Measured {new Date(data.measuredAt).toLocaleString()}.{data.limited && ' Bounded to 100 saved snapshots; this is not an institution total.'}</p></article><article className="panel"><h2>Interpretation limits</h2><ul>{data.limitations.map(l => <li key={l}>{l}</li>)}</ul></article></>}
  </AcademicFrame>;
}
