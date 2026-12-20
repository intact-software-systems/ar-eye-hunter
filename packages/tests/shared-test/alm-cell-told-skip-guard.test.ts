import { describe, expect, it } from 'vitest';

import { ALM_CONFORMANCE_CARRIERS } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import { ALM_TOLD_SKIP_TOPIC } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-diagnostic-waits.ts';
import {
    createAlmConformanceRecipes,
    type AlmConformanceScenario
} from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestRecipe,
    RallarBlackBoxTestWaitCommand
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { createDefaultRallarBlackBoxTestRuntime } from '@shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts';
import { RALLAR_BLACK_BOX_WAIT_ABSENCE_VIOLATED } from '@shared-test/rallar-bb-test/wait/wait-for-event.ts';

import { toConformanceInput } from './alm-conformance-test-input.ts';
import { toNestedCommands } from './to-nested-commands.ts';
import { writeAlmCellStartEvents } from './write-alm-cell-start-events.ts';

const GUARD_NAMES = ['none-told-on-track', 'none-told-on-key'] as const;

/** Written by hand: each recipient that waits for the skips it is told, by carrier, so the guard leaves it alone. */
const TOLD_BY_DESIGN: Readonly<Record<string, readonly string[]>> = {
    'ordering-skips-told': ['receiver'],
    'repair-exhausted': ['receiver', 'recipient-b'],
    'lost-stream-start-bounded': ['receiver'],
    'hand-over-late-joiner': ['recipient-b'],
    'relayed-unreceipted-gap-renewal': ['sender', 'receiver', 'recipient-b'],
    'relayed-gap-renewal': ['sender', 'receiver', 'recipient-b'],
    'granted-rtc-ordered-relay': ['receiver']
};

function toRecordedCells(carrier: (typeof ALM_CONFORMANCE_CARRIERS)[number]): readonly AlmConformanceScenario[] {
    return createAlmConformanceRecipes({ ...toConformanceInput(carrier), trackBreakListener: 'record' });
}

/** Written by hand: the cells whose every page hears a track it may give a sequence of up, so every connect listens. */
const LISTENING_SENDERS: ReadonlySet<string> = new Set(['relayed-unreceipted-gap-renewal', 'relayed-gap-renewal']);

/** Written by hand: the cells whose recipient judges the track the scenario's bare key names, guarded on the others. */
const BARE_KEY_JUDGES: ReadonlySet<string> = new Set(['granted-rtc-ordered-relay']);

function toListeningRecipes(scenario: AlmConformanceScenario): readonly RallarBlackBoxTestRecipe[] {
    return [LISTENING_SENDERS.has(scenario.scenarioKey) ? scenario.sender : undefined, scenario.receiver, scenario.recipientB]
        .filter((recipe): recipe is RallarBlackBoxTestRecipe => recipe !== undefined);
}

function toUnlisteningRecipes(scenario: AlmConformanceScenario): readonly RallarBlackBoxTestRecipe[] {
    return [
        LISTENING_SENDERS.has(scenario.scenarioKey) ? undefined : scenario.sender,
        scenario.successor,
        scenario.publisherB,
        scenario.sibling
    ]
        .filter((recipe): recipe is RallarBlackBoxTestRecipe => recipe !== undefined);
}

function toNames(recipe: RallarBlackBoxTestRecipe): readonly string[] {
    return recipe.commands.map((command) => (command.commandId ?? '').replace(`${recipe.recipeId}-`, ''));
}

function findCommand(recipe: RallarBlackBoxTestRecipe, name: string): RallarBlackBoxTestCommand | undefined {
    return recipe.commands.find((command) => command.commandId === `${recipe.recipeId}-${name}`);
}

function isToldSkipExpected(recipe: RallarBlackBoxTestRecipe): boolean {
    return toNestedCommands(recipe.commands).some((command) =>
        command.kind === 'wait' && command.match.topic === ALM_TOLD_SKIP_TOPIC && command.absent !== true
    );
}

function requireGuard(recipe: RallarBlackBoxTestRecipe, name: string): RallarBlackBoxTestWaitCommand {
    const command = findCommand(recipe, name);
    if (command?.kind !== 'wait') {
        throw new Error(`${recipe.recipeId} has no ${name} wait.`);
    }
    return command;
}

function requireCell(key: string, carrier: (typeof ALM_CONFORMANCE_CARRIERS)[number]): AlmConformanceScenario {
    const cell = toRecordedCells(carrier).find((scenario) => scenario.scenarioKey === key);
    if (cell === undefined) {
        throw new Error(`Missing ${key} over ${carrier}.`);
    }
    return cell;
}

describe('the told-skip guard of a cell whose recipient records track breaks', () => {
    it.each(ALM_CONFORMANCE_CARRIERS)(
        'ends each %s recipient that expects no skip with a zero-cost read of its own cell\'s told skips',
        (carrier) => {
            const guarded = toRecordedCells(carrier).flatMap(toListeningRecipes)
                .filter((recipe) => !isToldSkipExpected(recipe));
            expect(guarded.length).toBeGreaterThan(0);

            for (const recipe of guarded) {
                const names = toNames(recipe);
                expect(names.slice(names.indexOf('stats') + 1, names.indexOf('stats') + 3), recipe.recipeId)
                    .toEqual(GUARD_NAMES);
                for (const name of GUARD_NAMES) {
                    const guard = requireGuard(recipe, name);
                    expect(guard, recipe.recipeId).toMatchObject({
                        absent: true,
                        timeoutMs: 0,
                        match: {
                            kind: 'diagnostic',
                            topic: ALM_TOLD_SKIP_TOPIC,
                            payloadPath: 'data',
                            sinceCommandIdPrefix: `${recipe.recipeId}-`
                        }
                    });
                    expect(names.indexOf(name), recipe.recipeId).toBeGreaterThan(names.indexOf('connect'));
                }
            }
        }
    );

    it('names the cell\'s own ordering keys: the cell\'s prefix, its numbered tracks, and its bare key', () => {
        const recipe = requireCell('ordering-gap-repair', 'ws').receiver;

        expect(requireGuard(recipe, 'none-told-on-track').match.contains)
            .toBe('"orderingKey":"alm-ws-ordering-gap-repair');
        expect(requireGuard(recipe, 'none-told-on-key').match.contains).toBe('"orderingKey":"ordering-gap-repair"');
    });

    it.each(ALM_CONFORMANCE_CARRIERS)('leaves every %s recipient that waits for its told skips to its own list', (carrier) => {
        const expecting = toRecordedCells(carrier).flatMap((scenario) =>
            toListeningRecipes(scenario).filter(isToldSkipExpected).map((recipe) => ({ scenario, recipe }))
        );

        const ownList = expecting.filter(({ scenario }) => !LISTENING_SENDERS.has(scenario.scenarioKey) && !BARE_KEY_JUDGES.has(scenario.scenarioKey));
        for (const { scenario, recipe } of ownList) {
            expect(TOLD_BY_DESIGN[scenario.scenarioKey], recipe.recipeId).toBeDefined();
            expect(toNames(recipe), recipe.recipeId).not.toContain(GUARD_NAMES[0]);
            expect(toNames(recipe), recipe.recipeId).not.toContain(GUARD_NAMES[1]);
        }
    });

    it('guards every rtc page that judges only per-origin tracks on the cell\'s other keys, the cells being rtc-only', () => {
        const carrier = 'rtc';
        const judging = toRecordedCells(carrier).filter((scenario) => LISTENING_SENDERS.has(scenario.scenarioKey));
        expect(judging.length).toBeGreaterThan(0);

        for (const scenario of judging) {
            for (const recipe of toListeningRecipes(scenario)) {
                expect(TOLD_BY_DESIGN[scenario.scenarioKey], recipe.recipeId).toBeDefined();
                expect(requireGuard(recipe, GUARD_NAMES[0]).match.contains, recipe.recipeId)
                    .toBe(`"orderingKey":"alm-${carrier}-${scenario.scenarioKey}"`);
                expect(requireGuard(recipe, GUARD_NAMES[1]).match.contains, recipe.recipeId)
                    .toBe(`"orderingKey":"${scenario.scenarioKey}"`);
            }
        }
    });

    it('guards a recipient that judges the bare key\'s track on the cell\'s prefixed keys, and not on the bare key', () => {
        for (const key of BARE_KEY_JUDGES) {
            const recipe = requireCell(key, 'rtc').receiver;
            expect(TOLD_BY_DESIGN[key], recipe.recipeId).toEqual(['receiver']);
            expect(requireGuard(recipe, GUARD_NAMES[0]).match.contains).toBe(`"orderingKey":"alm-rtc-${key}"`);
            expect(requireGuard(recipe, 'none-told-on-numbered-track').match.contains).toBe(`"orderingKey":"alm-rtc-${key}-`);
            expect(toNames(recipe)).not.toContain(GUARD_NAMES[1]);
        }
    });

    it('expects the late joiner told that the track started at the send it joins at', () => {
        const joiner = requireCell('hand-over-late-joiner', 'rtc-with-ws-fallback').recipientB;
        if (joiner === undefined) {
            throw new Error('hand-over-late-joiner has no recipient-b.');
        }

        expect(findCommand(joiner, 'told-started-here-1-2')).toMatchObject({
            kind: 'wait',
            match: {
                topic: ALM_TOLD_SKIP_TOPIC,
                payloadFields: {
                    'data.orderingKey': 'alm-rtc-with-ws-fallback-hand-over-late-joiner',
                    'data.fromSeq': 1,
                    'data.throughSeq': 2,
                    'data.reason': 'started-here'
                }
            }
        });
        expect(toNames(joiner).indexOf('told-started-here-1-2')).toBeLessThan(toNames(joiner).indexOf('received-3'));
    });

    it.each(ALM_CONFORMANCE_CARRIERS)('guards no %s role whose connect installs no listener', (carrier) => {
        const unrecorded = createAlmConformanceRecipes(toConformanceInput(carrier)).flatMap(toListeningRecipes);
        const unlistening = toRecordedCells(carrier).flatMap(toUnlisteningRecipes);

        for (const recipe of [...unrecorded, ...unlistening]) {
            expect(toNames(recipe), recipe.recipeId).not.toContain(GUARD_NAMES[0]);
            expect(toNames(recipe), recipe.recipeId).not.toContain(GUARD_NAMES[1]);
        }
    });
});

/** The cells that wait for their told skips in every run: only the lane runs them, and the lane records them. */
const TOLD_IN_EVERY_RUN = [
    'ordering-skips-told',
    'repair-exhausted',
    'lost-stream-start-bounded',
    'hand-over-late-joiner',
    'relayed-unreceipted-gap-renewal',
    'relayed-gap-renewal'
] as const;

/**
 * Each role's commands, nested ones included, without what only a recording connect earns: the guards, and the
 * connect's listener flag.
 */
function toUnguardedCommands(scenario: AlmConformanceScenario): readonly (readonly RallarBlackBoxTestCommand[])[] {
    return [scenario.sender, scenario.receiver, scenario.recipientB].map((recipe) =>
        toNestedCommands(recipe?.commands ?? [])
            .filter((command) => !(command.commandId ?? '').startsWith(`${recipe?.recipeId}-none-told-`))
            .map(toUnlistenedCommand)
    );
}

function toUnlistenedCommand(command: RallarBlackBoxTestCommand): RallarBlackBoxTestCommand {
    if (command.kind !== 'rtc.connect' || command.rallar === undefined) {
        return command;
    }
    const { trackBreakListener: _, ...rallar } = command.rallar;
    return { ...command, rallar };
}

describe('a cell that waits for its told skips in every run', () => {
    it.each(TOLD_IN_EVERY_RUN)('creates %s with the same commands whatever its caller records', (key) => {
        const cells = ALM_CONFORMANCE_CARRIERS.flatMap((carrier) => {
            const unrecorded = createAlmConformanceRecipes(toConformanceInput(carrier))
                .find((scenario) => scenario.scenarioKey === key);
            return unrecorded === undefined ? [] : [{ unrecorded, recorded: requireCell(key, carrier) }];
        });

        expect(cells.length).toBeGreaterThan(0);
        for (const { unrecorded, recorded } of cells) {
            expect(toUnguardedCommands(unrecorded), recorded.receiver.recipeId).toEqual(toUnguardedCommands(recorded));
        }
    });
});

describe('the told-skip guard read against a page\'s recorded history', () => {
    const recipe = requireCell('ordering-gap-repair', 'ws').receiver;
    const guards = GUARD_NAMES.map((name) => requireGuard(recipe, name));

    async function runGuards(toldOrderingKeys: { readonly before: readonly string[]; readonly within: readonly string[]; }) {
        let now = 1_000;
        const runtime = createDefaultRallarBlackBoxTestRuntime({
            now: () => now,
            sleep: async (ms) => {
                now += ms;
            }
        });
        const recordTold = (orderingKey: string) =>
            runtime.recordEvent({
                kind: 'diagnostic',
                topic: ALM_TOLD_SKIP_TOPIC,
                payload: {
                    data: { orderingKey, senderId: 'peer-a', epoch: 0, fromSeq: 2, throughSeq: 2, reason: 'gave-up', carrier: 'ws' }
                }
            });
        toldOrderingKeys.before.forEach(recordTold);
        writeAlmCellStartEvents(runtime, guards);
        toldOrderingKeys.within.forEach(recordTold);
        const outcomes = [];
        for (const guard of guards) {
            const startedAt = now;
            const result = await runtime.run(guard);
            outcomes.push({ status: result.status, code: result.error?.code, elapsedMs: now - startedAt });
        }
        return outcomes;
    }

    it('passes at once when the receiver was told no skip of the cell', async () => {
        expect(await runGuards({ before: [], within: [] })).toEqual([
            { status: 'ok', code: undefined, elapsedMs: 0 },
            { status: 'ok', code: undefined, elapsedMs: 0 }
        ]);
    });

    it('fails a cell whose receiver was told a skip of the cell\'s track it did not expect', async () => {
        const outcomes = await runGuards({ before: [], within: ['alm-ws-ordering-gap-repair'] });

        expect(outcomes[0]).toMatchObject({ status: 'failed', code: RALLAR_BLACK_BOX_WAIT_ABSENCE_VIOLATED });
    });

    it('fails a cell whose receiver was told a skip of one of the cell\'s numbered tracks, or of its bare key', async () => {
        const numbered = await runGuards({ before: [], within: ['alm-ws-ordering-gap-repair-1'] });
        const bare = await runGuards({ before: [], within: ['ordering-gap-repair'] });

        expect(numbered[0]).toMatchObject({ status: 'failed', code: RALLAR_BLACK_BOX_WAIT_ABSENCE_VIOLATED });
        expect(bare[1]).toMatchObject({ status: 'failed', code: RALLAR_BLACK_BOX_WAIT_ABSENCE_VIOLATED });
    });

    it('reads only the cell\'s own history and tracks: an earlier cell\'s skip, or another track\'s, passes', async () => {
        expect(await runGuards({ before: ['alm-ws-ordering-gap-repair'], within: ['alm-ws-repair-exhausted'] }))
            .toEqual([
                { status: 'ok', code: undefined, elapsedMs: 0 },
                { status: 'ok', code: undefined, elapsedMs: 0 }
            ]);
    });
});
