import type { QueryClient, QueryKey } from '@tanstack/react-query';
const roots = new Set(['institution', 'academics', 'faculty', 'intelligence', 'predictive', 'institution-intelligence', 'admin-academics']);
export const isAcademicQuery = (key: QueryKey) => typeof key[0] === 'string' && roots.has(key[0]);
/** Explicit academic mutations/refreshes never invalidate AI execution queries. */
export function refreshAcademicData(client: QueryClient, uid: string | undefined) {
  return client.invalidateQueries({ predicate: query => isAcademicQuery(query.queryKey) && query.queryKey[1] === uid });
}

/** Explicit governance refresh does not restart or invalidate saved AI executions. */
export function refreshGovernanceData(client: QueryClient) {
  return client.invalidateQueries({ predicate: query => query.queryKey[0] === 'agent-configuration' || query.queryKey[0] === 'institution' && query.queryKey[2] === 'settings' });
}
