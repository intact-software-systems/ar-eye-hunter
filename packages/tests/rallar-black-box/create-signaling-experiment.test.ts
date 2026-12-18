import { expect, it } from 'vitest';

import { createSignalingExperiment } from '../../../tests/playwright/rallar-black-box/create-signaling-experiment.ts';

it('holds every wave through the closing assertions, with immediate cleanup as the matched control', () => {
    const control = createSignalingExperiment('waves', 'immediate');
    const held = createSignalingExperiment('waves', 'coordinated');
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
    const balanced = createSignalingExperiment('waves', 'coordinated');
    const skewed = createSignalingExperiment('waves', variant);
    expect(skewed.manifest).toEqual(balanced.manifest);
    expect(skewed.replicaByWorker).toEqual([wave, wave, wave, wave, wave].flat());
});

it('keeps the balanced control round-robin and rejects an unspecified skew target', () => {
    const balanced = createSignalingExperiment('waves', 'coordinated');
    expect(balanced.replicaByWorker).toEqual(Array.from({ length: 25 }, (_, i) => i % 3));
    expect(() => createSignalingExperiment('waves', 'skewed')).toThrow(/variant/);
    expect(() => createSignalingExperiment('waves', 'typo')).toThrow(/variant/);
});

it('injects the same terminal failure after the real checks in both cleanup modes only when requested', () => {
    const control = createSignalingExperiment('waves', 'immediate');
    for (const variant of ['immediate', 'coordinated']) {
        const probe = createSignalingExperiment('waves', variant, true);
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

it('keeps one authored hold and budgets the membership release and longest wave', () => {
    const authored = createSignalingExperiment('authored', 'coordinated');
    const waves = createSignalingExperiment('waves', 'coordinated');
    const immediate = createSignalingExperiment('waves', 'immediate');
    const seconds = Number(authored.manifest.metadata.recommendedTerminalTimeoutSeconds);
    expect(waves.manifest.metadata.recommendedTerminalTimeoutSeconds).toBe(seconds + 120 + 49);
    expect(immediate.manifest.metadata.recommendedTerminalTimeoutSeconds).toBe(seconds + 120 + 49 - 30);
    for (const entry of immediate.manifest.recipes) {
        expect(entry.recipe?.commands.at(-1)?.commandId).toBe('same-peers');
    }
});

it.each([['aged-waves', 45], ['shifted-waves', 54]] as const)('changes only the observation interval for %s', (schedule, extraSeconds) => {
    const ordinary = createSignalingExperiment('waves', 'skewed-a').manifest;
    const aged = createSignalingExperiment(schedule, 'skewed-a').manifest;
    expect(aged.metadata.recommendedTerminalTimeoutSeconds).toBe(Number(ordinary.metadata.recommendedTerminalTimeoutSeconds) + extraSeconds);
    for (const [i, entry] of aged.recipes.entries()) {
        const commands = ordinary.recipes[i].recipe!.commands;
        expect(entry.recipe!.commands).toEqual(
            commands.map((command) => command.commandId === 'observe-send-failures' ? { ...command, timeoutMs: (30 + extraSeconds) * 1000 } : command)
        );
    }
});
