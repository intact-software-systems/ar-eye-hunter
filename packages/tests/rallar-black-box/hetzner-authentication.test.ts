import { assert, expect, it, onTestFinished, vi } from 'vitest';

import { toControlAgentCapabilities } from '@shared-test/rallar-bb-test/distributed/control-agent-capabilities.ts';
import {
    resolveDistributedRunTargets,
    toDistributedAgentRecipeSelections
} from '@shared-test/rallar-bb-test/distributed/resolve-distributed-run-targets.ts';
import type { RallarBlackBoxTestCommand, RallarBlackBoxTestRecipe } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { createDefaultRallarBlackBoxTestRuntime } from '@shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts';

import { createHetznerDistributedManifestCatalog } from '../../../apps/rallar-black-box/src/create-hetzner-distributed-manifest-catalog.ts';

interface ProbeObservation {
    readonly atMs: number;
    readonly command: RallarBlackBoxTestCommand;
}

const agents = Array.from({ length: 75 }, (_, index) => {
    const agentId = 'controller-' + String(index + 1).padStart(2, '0');
    return {
        agentId,
        connected: true,
        lastHeartbeatAtEpochMs: 100_000,
        identity: {
            principalId: agentId,
            clientId: agentId,
            username: agentId,
            sessionId: agentId + '-session',
            sessionLabel: 'agent-session',
            applicationId: 'rallar-server',
            workspaceId: 'default',
            groupId: 'hetzner-headless-room',
            updatedAtEpochMs: 100_000,
            capabilities: toControlAgentCapabilities({ config: undefined, providerMode: 'browser-rallar', apiBaseUrl: undefined })
        }
    };
});

async function runProbe(recipe: RallarBlackBoxTestRecipe) {
    const started = Date.now();
    const observations: ProbeObservation[] = [];
    const runtime = createDefaultRallarBlackBoxTestRuntime({
        commandRunner(command) {
            if (command.kind === 'wait') {
                return undefined;
            }
            observations.push({ atMs: Date.now() - started, command });
            return { status: 'ok' };
        }
    });
    const result = await runtime.run({ kind: 'recipe.run', recipe });
    return { ok: result.ok, observations };
}

function resolveAgentRecipes(name: string) {
    const entry = createHetznerDistributedManifestCatalog().find((candidate) => candidate.filePath.endsWith('/diagnostic/' + name + '-75-agent.json'));
    assert(entry);
    const manifest = entry.manifest;
    const targets = resolveDistributedRunTargets({ manifest, agents, nowEpochMs: 100_000, staleAfterMs: 1_000 });
    expect(targets.summary).toMatchObject({ expectedParticipantCount: 75, selected: 75 });
    const recipes = agents.map(({ agentId }) => {
        const selections = toDistributedAgentRecipeSelections(manifest, targets.roleAssignments, agentId);
        expect(selections).toHaveLength(1);
        const recipe = selections[0].recipe;
        assert(recipe);
        return recipe;
    });
    return { recipes, roleCounts: targets.summary.roleCounts };
}

it.each(['synchronized', 'staggered'])('%s login gives all 75 agents a full budget before the same readiness barrier', async (schedule) => {
    const { recipes, roleCounts } = resolveAgentRecipes('auth-' + schedule);
    expect(Object.values(roleCounts)).toEqual([15, 15, 15, 15, 15]);
    vi.useFakeTimers({ now: 100_000 });
    onTestFinished(() => {
        vi.useRealTimers();
    });

    const probes = recipes.map(runProbe);
    await vi.runAllTimersAsync();
    const results = await Promise.all(probes);
    const delays = results.map(({ ok, observations }) => {
        expect(ok).toBe(true);
        expect(observations).toMatchObject([
            { command: { kind: 'http.request', request: { method: 'GET', path: '/api/config' }, timeoutMs: 35_000 } },
            { command: { kind: 'barrier', barrierId: 'authenticated', timeoutMs: 120_000 } }
        ]);
        expect(observations[1].command).not.toHaveProperty('participants');
        return observations[0].atMs;
    });
    expect(delays.sort((left, right) => left - right)).toEqual(
        Array.from({ length: 75 }, (_, index) => schedule === 'synchronized' ? 1_000 : 1_000 + Math.floor(index / 15) * 12_000)
    );
});

it.each([
    ['synchronized', 'rtc-convergence'],
    ['staggered', 'rtc-convergence-staggered']
])('gates %s RTC on explicit authentication and the whole cohort’s membership', (schedule, name) => {
    const login = resolveAgentRecipes('auth-' + schedule);
    const convergence = resolveAgentRecipes(name);
    for (const [index, recipe] of convergence.recipes.entries()) {
        expect(recipe.continueOnFailure).toBe(false);
        const authentication = login.recipes[index].commands;
        expect(recipe.commands.slice(0, authentication.length)).toEqual(authentication);
        const setup = recipe.commands.slice(authentication.length, authentication.length + 4);
        expect(setup).toMatchObject([
            { kind: 'http.request', commandId: 'convergence-ensure-group' },
            { kind: 'http.request', commandId: 'convergence-ensure-member' },
            { kind: 'barrier', barrierId: 'members-ready' },
            { kind: 'rtc.connect' }
        ]);
        expect(setup[2]).not.toHaveProperty('participants');
    }
});
