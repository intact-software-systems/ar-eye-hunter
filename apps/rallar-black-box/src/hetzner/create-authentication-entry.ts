import type { RallarBlackBoxTestRecipe } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

import { createBudgetedManifestEntry, type HetznerDistributedManifestEntry } from './hetzner-manifest-entry.ts';
import { toAgentIdsByRecipeId, toRoleMapEntry } from './role-map-entry.ts';

export function createAuthenticationEntry(schedule: 'synchronized' | 'staggered'): HetznerDistributedManifestEntry {
    const name = 'auth-' + schedule + '-75-agent';
    const intervalMs = schedule === 'synchronized' ? 0 : 12_000;
    const waves = Array.from({ length: 5 }, (_, index) => ({
        recipe: createLoginRecipe(index + 1, 1_000 + index * intervalMs),
        agentCount: 15
    }));
    const roles = toAgentIdsByRecipeId(waves);
    const targetAgentIds = Object.values(roles).flat();
    const entry = createBudgetedManifestEntry({
        filePath: 'apps/rallar-black-box/manifests/hetzner/diagnostic/' + name + '.json',
        title: 'Authentication ' + schedule + ' 75 agents',
        description: 'Start five groups of 15 browsers ' + intervalMs +
            ' ms apart and wait for all 75 to authenticate.',
        distributedRunId: 'hetzner-diagnostic-' + name,
        recipes: waves.map((wave) => wave.recipe),
        agentCount: targetAgentIds.length,
        profiles: ['authentication', 'diagnostic'],
        live: true,
        targetAgentIds,
        targetPolicyMode: 'role-map',
        rolePattern: 'all-agents',
        mainline: false,
        diagnostic: true,
        expectedFailure: false,
        stress: false,
        barrier: true,
        groupAssertions: [],
        metadata: { family: 'authentication', schedule, intervalMs }
    });
    return toRoleMapEntry(entry, roles);
}

function createLoginRecipe(wave: number, delayMs: number): RallarBlackBoxTestRecipe {
    return {
        schemaVersion: 1,
        recipeId: 'login-wave-' + wave,
        name: 'Login wave ' + wave,
        continueOnFailure: false,
        commands: [
            {
                kind: 'wait',
                commandId: 'before-login',
                absent: true,
                timeoutMs: delayMs,
                match: { kind: 'diagnostic', topic: 'rallar.browser.auth.login_started' }
            },
            // A relative path requests a Rallar session before the browser fetches the public config.
            {
                kind: 'http.request',
                commandId: 'login',
                timeoutMs: 35_000,
                request: { method: 'GET', path: '/api/config' },
                response: { body: 'none', acceptedStatusCodes: [200] }
            },
            { kind: 'barrier', commandId: 'authenticated', barrierId: 'authenticated', timeoutMs: 120_000 }
        ]
    };
}
