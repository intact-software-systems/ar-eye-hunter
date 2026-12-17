import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import '../../../setup-browser-indexeddb.ts';
import { runSessionGapRuleCase, type SessionGapRuleCase } from './session-gap-rule-cases.ts';

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
    vi.useRealTimers();
});

// D1109's rule at a session, read from the stored rows after every step of random cases, and what it promises.
// GAP_RULE_SEEDS=<n> runs n seeds of every mode instead of the committed few.
const SEEDS = Number(process.env['GAP_RULE_SEEDS'] ?? 2);
const FIRST_SEED = Number(process.env['GAP_RULE_FIRST_SEED'] ?? 1);
const MODES: readonly Omit<SessionGapRuleCase, 'seed'>[] = [
    { storage: 'memory', receivers: 'one', forOthers: 0.15, withoutRepair: 0.3 },
    { storage: 'memory', receivers: 'lanes', forOthers: 0.35, withoutRepair: 0 },
    { storage: 'memory', receivers: 'lanes', forOthers: 0, withoutRepair: 1 },
    { storage: 'indexeddb', receivers: 'pages', forOthers: 0.15, withoutRepair: 0.3 }
];

it('keeps one runnable timer over every open sequence, and the conversation going, in random cases', async () => {
    const faults: Record<string, number[]> = {};
    for (const mode of MODES) {
        const count = mode.storage === 'indexeddb' ? Math.max(1, Math.ceil(SEEDS / 4)) : SEEDS;
        for (const seed of Array.from({ length: count }, (_, offset) => FIRST_SEED + offset)) {
            const outcome = await runSessionGapRuleCase({ ...mode, seed });
            for (const fault of outcome.faults) {
                (faults[`${mode.storage} ${mode.receivers} ${mode.forOthers} ${mode.withoutRepair} ${fault}`] ??= []).push(seed);
            }
        }
    }
    expect(faults).toEqual({});
}, 600_000);
