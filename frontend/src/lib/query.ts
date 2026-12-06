import { QueryClient } from '@tanstack/react-query';
import { shouldRetry, retryDelay } from './retry-policy';
import { isAcademicQuery } from './academic-cache';
export { shouldRetry, retryDelay } from './retry-policy';
export function createQueryClient() {
  return new QueryClient({ defaultOptions: {
    queries: { staleTime: 120000, gcTime: 300000, retry: shouldRetry, retryDelay, refetchOnWindowFocus: query => isAcademicQuery(query.queryKey) ? true : false, refetchOnReconnect: false, refetchOnMount: query => isAcademicQuery(query.queryKey) ? 'always' : false },
    mutations: { retry: false },
  } });
}
