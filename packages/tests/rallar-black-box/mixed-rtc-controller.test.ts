import { expect, it } from 'vitest';

import { computeMixedRosterState } from '../../../scripts/hosted-rallar/mixed-rtc/run-hosted-recipe.ts';

it('admits only the exact connected pair from this run', () => {
    const identity = { applicationId: 'rallar-server', workspaceId: 'default', groupId: 'trial', provider: 'github-actions' };
    const github = { identity, agentId: 'github-01', connected: true, runId: 'trial' };
    const cloudflare = { ...github, agentId: 'cloudflare-02', identity: { ...identity, provider: 'cloudflare' } };
    const state = (agents: (typeof github)[]) => computeMixedRosterState('trial', { runId: 'trial', agents });
    expect(state([cloudflare, github])).toBe('ready');
    expect(state([github])).toBe('waiting');
    expect(state([github, { ...cloudflare, connected: false }])).toBe('waiting');
    expect(state([github, github])).toBe('invalid');
    expect(state([cloudflare, { ...github, runId: 'other' }])).toBe('invalid');
    expect(state([cloudflare, github, { ...github, agentId: 'other' }])).toBe('invalid');
    expect(state([github, { ...cloudflare, agentId: 'other' }])).toBe('invalid');
});
