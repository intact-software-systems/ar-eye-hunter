import { expect, it } from 'vitest';

import { createSignalingExperiment } from '../../../tests/playwright/rallar-black-box/create-signaling-experiment.ts';

it('holds every wave through the closing assertions, with immediate cleanup as the matched control', () => {
    const control = createSignalingExperiment({ schedule: 'waves', variant: 'immediate' });
    const held = createSignalingExperiment({ schedule: 'waves', variant: 'coordinated' });
    expect(held.replicaByWorker).toEqual(control.replicaByWorker);
    for (const [i, entry] of held.manifest.recipes.entries()) {
        expect(entry.recipe?.commands).toEqual([
            ...control.manifest.recipes[i].recipe?.commands ?? [],
            { kind: 'barrier', commandId: 'outcomes-collected', barrierId: 'outcomes-collected', timeoutMs: 30000, runOnFailure: true }
        ]);
    }
});

it.each(
    [
        ['skewed-a', [0, 1, 0, 2, 0]],
        ['skewed-b', [1, 2, 1, 0, 1]],
        ['skewed-c', [2, 0, 2, 1, 2]]
    ] as const
)('rotates %s identically for every wave without changing roles or deadlines', (variant, wave) => {
    const balanced = createSignalingExperiment({ schedule: 'waves', variant: 'coordinated' });
    const skewed = createSignalingExperiment({ schedule: 'waves', variant });
    expect(skewed.manifest).toEqual(balanced.manifest);
    expect(skewed.replicaByWorker).toEqual([wave, wave, wave, wave, wave].flat());
});

it('keeps the balanced control round-robin and rejects an unspecified skew target', () => {
    const balanced = createSignalingExperiment({ schedule: 'waves', variant: 'coordinated' });
    expect(balanced.replicaByWorker).toEqual(Array.from({ length: 25 }, (_, i) => i % 3));
    expect(() => createSignalingExperiment({ schedule: 'waves', variant: 'skewed' })).toThrow(/variant/);
    expect(() => createSignalingExperiment({ schedule: 'waves', variant: 'typo' })).toThrow(/variant/);
});

it('injects the same terminal failure after the real checks in both cleanup modes only when requested', () => {
    const control = createSignalingExperiment({ schedule: 'waves', variant: 'immediate' });
    for (const variant of ['immediate', 'coordinated']) {
        const probe = createSignalingExperiment({ schedule: 'waves', variant, injectClosingFailure: true });
        for (const [i, entry] of probe.manifest.recipes.entries()) {
            const original = control.manifest.recipes[i].recipe?.commands ?? [];
            expect(entry.recipe?.commands.slice(0, original.length)).toEqual(original);
            expect(entry.recipe?.commands[original.length]).toMatchObject({
                kind: 'assert',
                commandId: 'injected-closing-failure',
                operator: 'exists',
                source: 'resultCache.intentionally-absent'
            });
            expect(entry.recipe?.commands.at(-1)?.commandId).toBe(variant === 'immediate' ? 'injected-closing-failure' : 'outcomes-collected');
        }
    }
});

it('budgets the longest membership delay without repeating the membership barrier', () => {
    const concurrent = createSignalingExperiment({ schedule: 'concurrent', variant: 'coordinated' });
    const waves = createSignalingExperiment({ schedule: 'waves', variant: 'coordinated' });
    const immediate = createSignalingExperiment({ schedule: 'waves', variant: 'immediate' });
    const seconds = Number(concurrent.manifest.metadata.recommendedTerminalTimeoutSeconds);
    expect(waves.manifest.metadata.recommendedTerminalTimeoutSeconds).toBe(seconds + 49);
    expect(immediate.manifest.metadata.recommendedTerminalTimeoutSeconds).toBe(seconds + 49 - 30);
    for (const entry of immediate.manifest.recipes) {
        expect(entry.recipe?.commands.at(-1)?.commandId).toBe('same-peers');
    }
});

it.each([['aged-waves', 45], ['shifted-waves', 54]] as const)('changes only the observation interval for %s', (schedule, extraSeconds) => {
    const ordinary = createSignalingExperiment({ schedule: 'waves', variant: 'skewed-a' }).manifest;
    const aged = createSignalingExperiment({ schedule, variant: 'skewed-a' }).manifest;
    expect(aged.metadata.recommendedTerminalTimeoutSeconds).toBe(Number(ordinary.metadata.recommendedTerminalTimeoutSeconds) + extraSeconds);
    for (const [i, entry] of aged.recipes.entries()) {
        const commands = ordinary.recipes[i].recipe!.commands;
        expect(entry.recipe!.commands).toEqual(
            commands.map((command) => command.commandId === 'observe-send-failures' ? { ...command, timeoutMs: (30 + extraSeconds) * 1000 } : command)
        );
    }
});

it.each(['synchronized', 'concurrent', 'waves'])('uses one membership release and the selected login schedule for %s', (schedule) => {
    const { manifest } = createSignalingExperiment({ schedule, variant: 'coordinated' });
    const delays = manifest.recipes.map(({ recipe }) => {
        const commands = recipe?.commands ?? [];
        expect(commands.filter((command) => command.kind === 'barrier' && command.barrierId === 'members-ready')).toHaveLength(1);
        return commands.find((command) => command.commandId === 'before-login')?.timeoutMs;
    });
    expect(delays).toEqual(schedule === 'synchronized' ? [1000, 1000, 1000, 1000, 1000] : [1000, 13000, 25000, 37000, 49000]);
});

it('makes a smaller cohort of whole browsers in equal waves, with each API process serving one', () => {
    const small = createSignalingExperiment({ schedule: 'concurrent', variant: 'coordinated', agentCount: 9 });
    expect(small.replicaByWorker).toEqual([0, 1, 2]);
    const { targetPolicy, recipes, distributedRunId } = small.manifest;
    expect(targetPolicy).toMatchObject({ mode: 'role-map', expectedParticipantCount: 9 });
    expect(recipes).toHaveLength(3);
    expect(distributedRunId).toContain('9-agent');

    const medium = createSignalingExperiment({ schedule: 'concurrent', variant: 'coordinated', agentCount: 30 });
    expect(medium.replicaByWorker).toHaveLength(10);
    expect(medium.manifest.recipes).toHaveLength(5);
});

it.each([Number.NaN, 0, 3, 6, 10, 18, 90])('refuses a cohort of %s agents', (agentCount) => {
    expect(() => createSignalingExperiment({ schedule: 'concurrent', variant: 'coordinated', agentCount })).toThrow(/agents/);
});
