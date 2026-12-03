import { QueryClient } from '@tanstack/react-query';
import { shouldRetry, retryDelay } from './retry-policy';
export { shouldRetry, retryDelay } from './retry-policy';
export function createQueryClient() {
  return new QueryClient({ defaultOptions: {
    queries: { staleTime: 120000, gcTime: 300000, retry: shouldRetry, retryDelay, refetchOnWindowFocus: false, refetchOnReconnect: false, refetchOnMount: false },
    mutations: { retry: false },
  } });
}
