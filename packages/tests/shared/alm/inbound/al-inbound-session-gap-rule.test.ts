import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import '../../../setup-browser-indexeddb.ts';
import { runSessionGapRuleCase } from './session-gap-rule-cases.ts';
import type { SessionGapRuleCase } from './session-gap-rule-staging.ts';

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
    vi.useRealTimers();
});

// The promises of an ordered conversation at a session, judged from what its app and its stored position show, over
// random cases. On #1185's product (114e38fc14) the committed seeds of each mode fail only as told-twice, its stated
// re-telling after a reload, and under each of four of its deliberate breaks (no-skip-told, times-0.7, never-hands-over,
// refused-retries) also as that break's own kind. GAP_RULE_SEEDS=<n> runs n seeds of every mode from
// GAP_RULE_FIRST_SEED instead, a quarter of them on IndexedDB.
const SEEDS = process.env['GAP_RULE_SEEDS'] === undefined ? undefined : Number(process.env['GAP_RULE_SEEDS']);
const FIRST_SEED = Number(process.env['GAP_RULE_FIRST_SEED'] ?? 1);
const MODES: readonly (Omit<SessionGapRuleCase, 'seed'> & { readonly seeds: readonly number[]; })[] = [
    { storage: 'memory', receivers: 'one', forOthers: 0.15, withoutRepair: 0.3, seeds: [1, 2] },
    { storage: 'memory', receivers: 'lanes', forOthers: 0.35, withoutRepair: 0, seeds: [1, 4] },
    { storage: 'memory', receivers: 'lanes', forOthers: 0, withoutRepair: 1, seeds: [1, 4] },
    { storage: 'indexeddb', receivers: 'pages', forOthers: 0.15, withoutRepair: 0.3, seeds: [1, 2] }
];

function toSeeds(mode: (typeof MODES)[number]): readonly number[] {
    if (SEEDS === undefined) {
        return mode.seeds;
    }
    const count = mode.storage === 'indexeddb' ? Math.max(1, Math.ceil(SEEDS / 4)) : SEEDS;
    return Array.from({ length: count }, (_, offset) => FIRST_SEED + offset);
}

it('fills or tells every gap within 10.5 s of a running, listening page, in order, once, in random cases', async () => {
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
