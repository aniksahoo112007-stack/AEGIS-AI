import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { createQueryClient } from '../lib/query';
import { refreshAcademicData, refreshGovernanceData } from '../lib/academic-cache';

describe('Phase05.1 bounded academic synchronization', () => {
  it('invalidates only this user academic baselines and selectors, leaving AI executions and other users alone', async () => {
    const client = createQueryClient();
    const keys = [['institution', 'admin', 'reference', 'classrooms'], ['predictive', 'admin', 'student'], ['faculty', 'admin', 'roster'], ['intelligence', 'admin'], ['agent-workflows', 'admin'], ['institution', 'another', 'directory']];
    for (const key of keys) client.setQueryData(key, { saved: true });
    await refreshAcademicData(client, 'admin');
    expect(keys.map(key => client.getQueryState(key)?.isInvalidated)).toEqual([true, true, true, true, false, false]);
    client.clear();
  });
  it('revalidates academic evidence on normal navigation, without polling or recreating AI operations', async () => {
    const client = createQueryClient(), load = vi.fn(async () => 'Current authorized roster');
    function Page() { const query = useQuery({ queryKey: ['faculty', 'teacher', 'roster'], queryFn: load }); return <p>{query.data}</p>; }
    const first = render(<QueryClientProvider client={client}><Page/></QueryClientProvider>);
    await screen.findByText('Current authorized roster'); first.unmount();
    const second = render(<QueryClientProvider client={client}><Page/></QueryClientProvider>);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(client.getDefaultOptions().queries?.refetchInterval).toBeUndefined();
    second.unmount(); client.clear();
  });
});

describe('explicit institutional governance synchronization', () => {
  it('invalidates readiness and institution settings without recreating executions or refetching academic sliders', async () => {
    const client = createQueryClient(), keys = [['agent-configuration', 'student'], ['institution', 'admin', 'settings'], ['agent-run', 'student', 'saved'], ['predictive', 'student', 'baseline'], ['agent-practice', 'student', 'draft']];
    for (const key of keys) client.setQueryData(key, { saved: true });
    await refreshGovernanceData(client);
    expect(keys.map(key => client.getQueryState(key)?.isInvalidated)).toEqual([true, true, false, false, false]);
    client.clear();
  });
});
