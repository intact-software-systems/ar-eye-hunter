import { expect, it } from 'vitest';
import { readSignalingExperiment } from '../../../tests/playwright/rallar-black-box/read-signaling-experiment.ts';

it('holds every wave through the closing assertions, with immediate cleanup as the matched control', async () => {
    const control = await readSignalingExperiment('waves', 'immediate');
    const held = await readSignalingExperiment('waves', 'coordinated');
    expect(held.replicaByWorker).toEqual(control.replicaByWorker);
    for (const [i, entry] of held.manifest.recipes.entries()) {
        expect(entry.recipe?.commands).toEqual([
            ...control.manifest.recipes[i].recipe?.commands ?? [],
            { kind: 'barrier', commandId: 'outcomes-collected', barrierId: 'outcomes-collected', timeoutMs: 30000, runOnFailure: true }
        ]);
    }
});

it('varies only replica assignment for the skewed cohort and keeps all three replicas active', async () => {
    const balanced = await readSignalingExperiment('waves', 'coordinated');
    const skewed = await readSignalingExperiment('waves', 'skewed');
    expect(skewed.manifest).toEqual(balanced.manifest);
    function counts(indices: readonly number[]) {
        return [0, 1, 2].map((replica) => indices.filter((index) => index === replica).length);
    }
    expect(counts(balanced.replicaByWorker)).toEqual([9, 8, 8]);
    expect(counts(skewed.replicaByWorker)).toEqual([15, 5, 5]);
    await expect(readSignalingExperiment('waves', 'typo')).rejects.toThrow(/variant/);
});

it('injects the same terminal failure after the real checks in both cleanup modes only when requested', async () => {
    const control = await readSignalingExperiment('waves', 'immediate');
    for (const variant of ['immediate', 'coordinated']) {
        const probe = await readSignalingExperiment('waves', variant, true);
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

it('keeps one authored hold and budgets the membership release and longest wave', async () => {
    const authored = await readSignalingExperiment('authored', 'coordinated');
    const waves = await readSignalingExperiment('waves', 'coordinated');
    const immediate = await readSignalingExperiment('waves', 'immediate');
    const seconds = Number(authored.manifest.metadata.recommendedTerminalTimeoutSeconds);
    expect(waves.manifest.metadata.recommendedTerminalTimeoutSeconds).toBe(seconds + 120 + 49);
    expect(immediate.manifest.metadata.recommendedTerminalTimeoutSeconds).toBe(seconds + 120 + 49 - 30);
    for (const entry of immediate.manifest.recipes) {
        expect(entry.recipe?.commands.at(-1)?.commandId).toBe('same-peers');
    }
});
