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
// GAP_RULE_SEEDS=<n> runs n seeds of every mode instead of the committed few. Each mode's pinned seeds also run: a seed
// that failed once, kept with what it needs (45 and 8: a live timer read that takes RETRY rows only before RESERVED ones
// misses a row another lane moves between the two reads, and two timers then cover one run).
const SEEDS = Number(process.env['GAP_RULE_SEEDS'] ?? 2);
const FIRST_SEED = Number(process.env['GAP_RULE_FIRST_SEED'] ?? 1);
const MODES: readonly (Omit<SessionGapRuleCase, 'seed'> & Readonly<{ pinned: readonly number[]; }>)[] = [
    { storage: 'memory', receivers: 'one', forOthers: 0.15, withoutRepair: 0.3, pinned: [] },
    { storage: 'memory', receivers: 'lanes', forOthers: 0.35, withoutRepair: 0, pinned: [45] },
    { storage: 'memory', receivers: 'lanes', forOthers: 0, withoutRepair: 1, pinned: [] },
    { storage: 'indexeddb', receivers: 'pages', forOthers: 0.15, withoutRepair: 0.3, pinned: [8] }
];

it('keeps one runnable timer per missing run, and the conversation going, in random cases', async () => {
    const faults: Record<string, number[]> = {};
    for (const { pinned, ...mode } of MODES) {
        const count = mode.storage === 'indexeddb' ? Math.max(1, Math.ceil(SEEDS / 4)) : SEEDS;
        const random = Array.from({ length: count }, (_, offset) => FIRST_SEED + offset);
        for (const seed of [...new Set([...random, ...pinned])]) {
            const outcome = await runSessionGapRuleCase({ ...mode, seed });
            for (const fault of outcome.faults) {
                (faults[`${mode.storage} ${mode.receivers} ${mode.forOthers} ${mode.withoutRepair} ${fault}`] ??= []).push(seed);
            }
        }
    }
    expect(faults).toEqual({});
}, 600_000);
