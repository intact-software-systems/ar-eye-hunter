import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestRecipe
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

import { createRtcConvergenceCommands } from './create-rtc-convergence-entry.ts';
import { createBudgetedManifestEntry, type HetznerDistributedManifestEntry } from './hetzner-manifest-entry.ts';
import { toAgentIdsByRecipeId, toRoleMapEntry } from './role-map-entry.ts';

export function createAuthenticationEntry(
    experiment: 'synchronized' | 'staggered' | 'staggered-convergence'
): HetznerDistributedManifestEntry {
    const convergence = experiment === 'staggered-convergence';
    const schedule = convergence ? 'staggered' : experiment;
    const name = convergence ? 'rtc-convergence-staggered-75-agent' : 'auth-' + schedule + '-75-agent';
    const intervalMs = schedule === 'synchronized' ? 0 : 12_000;
    const afterLogin = convergence ? createRtcConvergenceCommands() : [];
    const waves = Array.from({ length: 5 }, (_, index) => ({
        recipe: createLoginRecipe(index + 1, 1_000 + index * intervalMs, afterLogin),
        agentCount: 15
    }));
    const roles = toAgentIdsByRecipeId(waves);
    const targetAgentIds = Object.values(roles).flat();
    const entry = createBudgetedManifestEntry({
        filePath: 'apps/rallar-black-box/manifests/hetzner/diagnostic/' + name + '.json',
        title: convergence
            ? 'RTC convergence after staggered login 75 agents'
            : 'Authentication ' + schedule + ' 75 agents',
        description: convergence
            ? 'Authenticate five waves of 15 agents 12 seconds apart before the common RTC convergence test.'
            : 'Start five groups of 15 browsers ' + intervalMs +
                ' ms apart and wait for all 75 to authenticate.',
        distributedRunId: 'hetzner-diagnostic-' + name,
        recipes: waves.map((wave) => wave.recipe),
        agentCount: targetAgentIds.length,
        profiles: convergence ? ['rtc', 'convergence', 'diagnostic'] : ['authentication', 'diagnostic'],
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
        metadata: convergence
            ? { participantCount: 75, transport: 'realtime', schedule, intervalMs }
            : { family: 'authentication', schedule, intervalMs }
    });
    return toRoleMapEntry(entry, roles);
}

function createLoginRecipe(
    wave: number,
    delayMs: number,
    afterLogin: readonly RallarBlackBoxTestCommand[]
): RallarBlackBoxTestRecipe {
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
            { kind: 'barrier', commandId: 'authenticated', barrierId: 'authenticated', timeoutMs: 120_000 },
            ...afterLogin
        ]
    };
}
