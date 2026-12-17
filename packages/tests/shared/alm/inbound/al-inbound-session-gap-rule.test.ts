import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import '../../../setup-browser-indexeddb.ts';
import { runSessionGapRuleCase, type SessionGapRuleCase } from './session-gap-rule-cases.ts';

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
    vi.useRealTimers();
});

// D1109's rule at a session, read from the stored rows after every step of random cases, and what it promises. The
// committed seeds of each mode are the two that together catch the most deliberate breaks of the product (D1109 round
// 8). GAP_RULE_SEEDS=<n> runs n seeds of every mode from GAP_RULE_FIRST_SEED instead, a quarter of them on IndexedDB.
const SEEDS = process.env['GAP_RULE_SEEDS'] === undefined ? undefined : Number(process.env['GAP_RULE_SEEDS']);
const FIRST_SEED = Number(process.env['GAP_RULE_FIRST_SEED'] ?? 1);
const MODES: readonly (Omit<SessionGapRuleCase, 'seed'> & { readonly seeds: readonly number[]; })[] = [
    { storage: 'memory', receivers: 'one', forOthers: 0.15, withoutRepair: 0.3, seeds: [1, 2] },
    { storage: 'memory', receivers: 'lanes', forOthers: 0.35, withoutRepair: 0, seeds: [1, 3] },
    { storage: 'memory', receivers: 'lanes', forOthers: 0, withoutRepair: 1, seeds: [1, 6] },
    { storage: 'indexeddb', receivers: 'pages', forOthers: 0.15, withoutRepair: 0.3, seeds: [1, 2] }
];

function toSeeds(mode: (typeof MODES)[number]): readonly number[] {
    if (SEEDS === undefined) {
        return mode.seeds;
    }
    const count = mode.storage === 'indexeddb' ? Math.max(1, Math.ceil(SEEDS / 4)) : SEEDS;
    return Array.from({ length: count }, (_, offset) => FIRST_SEED + offset);
}

it('keeps one runnable timer over every open sequence, and the conversation going, in random cases', async () => {
    const faults: Record<string, number[]> = {};
    for (const { seeds, ...mode } of MODES) {
        for (const seed of toSeeds({ ...mode, seeds })) {
            const outcome = await runSessionGapRuleCase({ ...mode, seed });
            for (const fault of outcome.faults) {
                (faults[`${mode.storage} ${mode.receivers} ${mode.forOthers} ${mode.withoutRepair} ${fault}`] ??= []).push(seed);
            }
        }
    }
    expect(faults).toEqual({});
}, 600_000);
