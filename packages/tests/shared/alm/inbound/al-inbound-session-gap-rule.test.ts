import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import '../../../setup-browser-indexeddb.ts';
import { runSessionGapRuleCase } from './session-gap-rule-cases.ts';
import { drawStages, type SessionGapRuleCase } from './session-gap-rule-staging.ts';

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
    vi.useRealTimers();
});

type Mode = Omit<SessionGapRuleCase, 'seed' | 'stages'>;

const ONE: Mode = { storage: 'memory', receivers: 'one', forOthers: 0.15, withoutRepair: 0.3 };
const LANES_FOR_OTHERS: Mode = { storage: 'memory', receivers: 'lanes', forOthers: 0.35, withoutRepair: 0 };
const LANES_WITHOUT_REPAIR: Mode = { storage: 'memory', receivers: 'lanes', forOthers: 0, withoutRepair: 1 };
const PAGES: Mode = { storage: 'indexeddb', receivers: 'pages', forOthers: 0.15, withoutRepair: 0.3 };

/**
 * The committed cases: every stage on memory, and those a database outlives a page for on IndexedDB too. One seed 6 and
 * lanes for others seed 2 are swept seeds kept for what only they met: a track start whose held copies all expired, and
 * a first arrival whose record names a prior above a missing start. Lanes without repair seed 1, lanes for others seed
 * 21 and pages seed 5 are swept seeds with their drawn stages, kept because they fail when telling ignores another
 * lane's claim (without repair 1, pages 5) or a stored copy below a notice (for others 21, pages 5), as no other does.
 * One seed 7 and pages seed 6 stage `retention-ends` alone: copies whose rows end before their lifetime, which no other
 * case's copies do, and which only a look tells while nothing arrives. One seed 20 is a swept seed with its drawn stages,
 * kept because a copy it handed to the app had every completion write refused, so its delivery ended told
 * `delivery-unfinished`, as no other case's copy does. Pages seed 15 is a swept seed with its drawn stages, kept because
 * a tab whose every write on a track was refused for its telling claim's length lost the claim and another tab told the
 * skip again, the stated limit the rule excuses, as no other case does.
 */
const CASES: readonly SessionGapRuleCase[] = [
    { ...ONE, seed: 1, stages: ['quiet', 'refuses-commits', 'wake-ups-removed-while-closed', 'away-throttled', 'replaced'] },
    { ...ONE, seed: 2, stages: ['reload-fresh', 'wake-ups-expired-while-asleep', 'away-sender', 'reload-during-away', 'refused-at-delivery'] },
    { ...ONE, seed: 3, stages: ['reload-kept', 'away-listener', 'two-conversations'] },
    { ...ONE, seed: 4, stages: ['late-join', 'delivery-ends', 'held-past-lifetime'] },
    { ...ONE, seed: 6, stages: ['away-sender', 'reload-during-away'] },
    { ...ONE, seed: 7, stages: ['retention-ends'] },
    { ...ONE, seed: 20, stages: ['refuses-commits', 'away-listener', 'reload-during-away'] },
    { ...LANES_FOR_OTHERS, seed: 1, stages: ['sleep', 'wake-ups-removed-while-asleep', 'refuses-commits', 'away-failing'] },
    { ...LANES_FOR_OTHERS, seed: 2, stages: ['away-listener'] },
    { ...LANES_FOR_OTHERS, seed: 21, stages: ['quiet', 'refuses-commits', 'away-listener', 'two-conversations'] },
    { ...LANES_FOR_OTHERS, seed: 4, stages: ['reload-kept', 'wake-ups-expired-while-closed', 'away-throttled', 'two-conversations', 'held-past-lifetime'] },
    { ...LANES_WITHOUT_REPAIR, seed: 1, stages: ['quiet', 'away-listener', 'reload-during-away', 'replaced'] },
    { ...LANES_WITHOUT_REPAIR, seed: 4, stages: ['reload-fresh', 'away-sender', 'refused-at-delivery'] },
    { ...LANES_WITHOUT_REPAIR, seed: 1, stages: ['quiet', 'refuses-commits', 'away-listener', 'reload-during-away', 'two-conversations'] },
    { ...PAGES, seed: 1, stages: ['wake-ups-removed-while-closed', 'reload-kept', 'away-failing', 'replaced'] },
    { ...PAGES, seed: 2, stages: ['sleep', 'wake-ups-expired-while-asleep', 'away-throttled', 'reload-during-away'] },
    { ...PAGES, seed: 3, stages: ['refuses-commits', 'away-sender', 'refused-at-delivery', 'closed-while-telling'] },
    { ...PAGES, seed: 4, stages: ['quiet', 'away-listener', 'two-conversations', 'delivery-ends', 'held-past-lifetime'] },
    { ...PAGES, seed: 5, stages: ['quiet', 'refuses-commits', 'away-listener', 'refused-at-delivery', 'two-conversations'] },
    { ...PAGES, seed: 6, stages: ['retention-ends'] },
    { ...PAGES, seed: 15, stages: ['refuses-commits', 'reload-kept', 'away-listener', 'closed-while-telling'] }
];

// GAP_RULE_SEEDS=<n> runs n seeds of every mode from GAP_RULE_FIRST_SEED instead, each with stages drawn from its seed.
// A drawn stage may find no moment to take place, so only the committed cases must see every stage of theirs fire.
const SEEDS = process.env['GAP_RULE_SEEDS'] === undefined ? undefined : Number(process.env['GAP_RULE_SEEDS']);
const FIRST_SEED = Number(process.env['GAP_RULE_FIRST_SEED'] ?? 1);

function toCases(): readonly SessionGapRuleCase[] {
    if (SEEDS === undefined) {
        return CASES;
    }
    return [ONE, LANES_FOR_OTHERS, LANES_WITHOUT_REPAIR, PAGES].flatMap((mode) =>
        Array.from({ length: SEEDS }, (_, offset) => {
            const seed = FIRST_SEED + offset;
            return { ...mode, seed, stages: drawStages(seed, mode.storage) };
        })
    );
}

it('fills or tells every gap within 10.5 s while the app listens, in order, once, in staged cases', async () => {
    const faults: Record<string, number[]> = {};
    for (const input of toCases()) {
        const outcome = await runSessionGapRuleCase(input);
        const counted = outcome.faults.filter((fault) => SEEDS === undefined || !fault.startsWith('unfired '));
        for (const fault of counted) {
            const mode = `${input.storage} ${input.receivers} ${input.forOthers} ${input.withoutRepair}`;
            (faults[`${mode} ${fault}`] ??= []).push(input.seed);
        }
    }
    expect(faults).toEqual({});
}, 600_000);
