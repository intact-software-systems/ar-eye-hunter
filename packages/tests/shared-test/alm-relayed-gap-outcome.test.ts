import { describe, expect, it } from 'vitest';

import { toAlmReceivedOutcome } from '@shared-test/rallar-bb-test/alm/messages-received/to-alm-received-outcome.ts';
import { ALM_TOLD_SKIP_TOPIC } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-diagnostic-waits.ts';
import type { AlmConformanceRole } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import { createAlmConformanceRecipes } from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestRecipe,
    RallarBlackBoxTestWaitCommand
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { createDefaultRallarBlackBoxTestRuntime } from '@shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts';

import { toConformanceInput } from './alm-conformance-test-input.ts';
import { writeAlmCellStartEvents } from './write-alm-cell-start-events.ts';

const CELL = 'relayed-unreceipted-gap-renewal';
const ORDERING_KEY = `alm-rtc-${CELL}`;
const SEQS_PER_TRACK = 3;
const TYPE_ID = `${toConformanceInput('rtc').typeId}.rtc.${CELL}`;

/** One told skip of a heard track, as the recording listener states it. */
interface ToldSkip {
    readonly fromSeq: number;
    readonly throughSeq: number;
    readonly reason: string;
}

/** What one page holds of one heard track's held send once the track's third send was released. */
interface TrackHolding {
    /** Whether the page handed the held send (seq 2) to its app. */
    readonly delivered: boolean;
    readonly told: readonly ToldSkip[];
    /** The held send arrived a second time, a copy the page's count also reads. */
    readonly duplicated?: true;
}

const GAVE_UP_2: ToldSkip = { fromSeq: 2, throughSeq: 2, reason: 'gave-up' };

/** The holdings the cell's ruling names, and the ones it refuses that a looser claim has passed. */
const HOLDINGS = {
    delivered: { delivered: true, told: [] },
    'delivered-twice': { delivered: true, told: [], duplicated: true },
    told: { delivered: false, told: [GAVE_UP_2] },
    silence: { delivered: false, told: [] },
    both: { delivered: true, told: [GAVE_UP_2] },
    'told-twice': { delivered: false, told: [GAVE_UP_2, GAVE_UP_2] },
    'told-2-and-3': { delivered: false, told: [GAVE_UP_2, { fromSeq: 3, throughSeq: 3, reason: 'gave-up' }] },
    'told-expired': { delivered: false, told: [{ fromSeq: 2, throughSeq: 2, reason: 'held-message-expired' }] }
} as const satisfies Readonly<Record<string, TrackHolding>>;

type HeldOutcome = keyof typeof HOLDINGS;

interface ReceivingPage {
    readonly recipe: RallarBlackBoxTestRecipe;
    /** The origins whose tracks the page hears. */
    readonly heard: readonly AlmConformanceRole[];
}

function toReceivingPages(): readonly ReceivingPage[] {
    const scenario = createAlmConformanceRecipes({ ...toConformanceInput('rtc'), trackBreakListener: 'record' })
        .find((candidate) => candidate.scenarioKey === CELL);
    if (scenario?.recipientB === undefined) {
        throw new Error(`The generated ${CELL} scenario must declare recipient-b.`);
    }
    return [
        { recipe: scenario.sender, heard: ['receiver'] },
        { recipe: scenario.receiver, heard: ['sender'] },
        { recipe: scenario.recipientB, heard: ['sender', 'receiver'] }
    ];
}

/** The page's outcome commands: the branches and the assertion that exactly one passed. */
function toOutcomeCommands(recipe: RallarBlackBoxTestRecipe): readonly RallarBlackBoxTestCommand[] {
    const first = recipe.commands.findIndex((command) => command.commandId === `${recipe.recipeId}-gap-outcomes`);
    const commands = recipe.commands.slice(first, first + 2);
    expect(commands.map((command) => command.kind), recipe.recipeId).toEqual(['parallel', 'assert']);
    return commands;
}

/** The page's wait for `origin`'s peer id on the cue channel, whose result names the origin's track. */
function requireHereWait(recipe: RallarBlackBoxTestRecipe, origin: AlmConformanceRole): RallarBlackBoxTestWaitCommand {
    const wait = recipe.commands.find((command) => command.commandId?.endsWith(`-cue-${origin}-here-received`));
    if (wait?.kind !== 'wait') {
        throw new Error(`${recipe.recipeId} must wait for ${origin}'s peer id.`);
    }
    return wait;
}

/** The page's zero-told-skips guard: its absence waits for skips its own commands do not judge. */
function toGuardWaits(recipe: RallarBlackBoxTestRecipe): readonly RallarBlackBoxTestWaitCommand[] {
    return recipe.commands.filter((command): command is RallarBlackBoxTestWaitCommand =>
        command.kind === 'wait' && command.commandId?.startsWith(`${recipe.recipeId}-none-told-on-`) === true
    );
}

function toDeliveredCount(holdings: readonly TrackHolding[]): number {
    return holdings.reduce(
        (sum, holding) => sum + SEQS_PER_TRACK - (holding.delivered ? 0 : 1) + (holding.duplicated ? 1 : 0),
        0
    );
}

function toPeerId(origin: AlmConformanceRole): string {
    return `${origin}-session`;
}

/**
 * Runs the page's outcome commands against a page that holds the copies and told skips the outcomes leave. The peer
 * ids, the held copies and the told skips are real events the real waits read; the count reads the copies the way the
 * page's count judges them.
 */
async function runOutcome(page: ReceivingPage, outcomes: readonly HeldOutcome[]): Promise<boolean> {
    const holdings = outcomes.map((outcome): TrackHolding => HOLDINGS[outcome]);
    const delivered = toDeliveredCount(holdings);
    const runtime = createDefaultRallarBlackBoxTestRuntime({
        commandRunner: (command, context) =>
            command.kind === 'messages.received'
                ? toAlmReceivedOutcome({
                    command,
                    received: Array.from({ length: delivered }, (_, index) => ({
                        msgId: `copy-${index}`,
                        traceId: `trace-${index}`,
                        corrId: `corr-${index}`,
                        transport: 'rtc'
                    })),
                    ascending: undefined,
                    sampleAge: undefined,
                    stalled: false,
                    currentStatus: context.state().status
                }).outcome
                : undefined
    });
    const hereWaits = page.heard.map((origin) => requireHereWait(page.recipe, origin));
    const commands = [...hereWaits, ...toOutcomeCommands(page.recipe)];
    writeAlmCellStartEvents(runtime, commands);
    page.heard.forEach((origin, index) => {
        const connection = hereWaits[index].match.connection;
        runtime.recordEvent({
            kind: 'message',
            topic: 'rallar.browser.messages.rtc.message',
            connection,
            payload: { senderId: toPeerId(origin), data: { payload: hereWaits[index].match.equals } }
        });
        for (let copy = 0; copy < (holdings[index].delivered ? 1 : 0) + (holdings[index].duplicated ? 1 : 0); copy++) {
            runtime.recordEvent({
                kind: 'message',
                topic: 'rallar.browser.messages.rtc.message',
                connection,
                payload: {
                    senderId: toPeerId(origin),
                    typeId: TYPE_ID,
                    data: { typeId: TYPE_ID, payload: { marker: CELL, seq: 2 } }
                }
            });
        }
        for (const skip of holdings[index].told) {
            runtime.recordEvent({
                kind: 'diagnostic',
                topic: ALM_TOLD_SKIP_TOPIC,
                payload: {
                    data: {
                        orderingKey: `${ORDERING_KEY}:${origin}`,
                        senderId: toPeerId(origin),
                        epoch: 0,
                        ...skip,
                        carrier: 'rtc'
                    }
                }
            });
        }
    });
    return (await runtime.run({ kind: 'recipe.run', recipe: { ...page.recipe, commands } })).ok;
}

describe('the relayed unreceipted gap renewal cell: each held send delivered or told skipped', () => {
    const pages = toReceivingPages();

    it.each(pages.map((page) => [page.recipe.recipeId, page] as const))(
        '%s passes when each heard held send is delivered, or told skipped in its place',
        async (_, page) => {
            for (const outcome of ['delivered', 'told'] as const) {
                expect(await runOutcome(page, page.heard.map(() => outcome)), outcome).toBe(true);
            }
            if (page.heard.length === 2) {
                expect(await runOutcome(page, ['delivered', 'told'])).toBe(true);
                expect(await runOutcome(page, ['told', 'delivered'])).toBe(true);
            }
        }
    );

    it.each(pages.map((page) => [page.recipe.recipeId, page] as const))(
        '%s fails on silence (no copy and no skip) and on both (the copy and a skip)',
        async (_, page) => {
            for (const outcome of ['silence', 'both'] as const) {
                expect(await runOutcome(page, page.heard.map(() => outcome)), outcome).toBe(false);
            }
            if (page.heard.length === 2) {
                expect(await runOutcome(page, ['delivered', 'silence'])).toBe(false);
                expect(await runOutcome(page, ['both', 'told'])).toBe(false);
            }
        }
    );

    it.each(
        pages.flatMap((page) => (['told-twice', 'told-2-and-3', 'told-expired'] as const).map((outcome) => [page.recipe.recipeId, outcome, page] as const))
    )('%s fails on %s: a told skip of a heard track beside its one gave-up skip of the held send', async (_, outcome, page) => {
        expect(await runOutcome(page, page.heard.map(() => outcome))).toBe(false);
    });

    it('fails recipient-b on silence on one track hidden by a duplicate copy of the other\'s held send', async () => {
        const recipientB = pages[2];
        expect(await runOutcome(recipientB, ['delivered-twice', 'silence'])).toBe(false);
        expect(await runOutcome(recipientB, ['silence', 'delivered-twice'])).toBe(false);
    });

    it('fails recipient-b on both on one track and silence on the other, though the page\'s count fits one skip', async () => {
        const recipientB = pages[2];
        expect(await runOutcome(recipientB, ['both', 'silence'])).toBe(false);
        expect(await runOutcome(recipientB, ['silence', 'both'])).toBe(false);
    });

    it('records the skips on every page, and guards each page on every key the outcome does not judge', () => {
        for (const { recipe } of pages) {
            expect(recipe.commands.find((command) => command.kind === 'rtc.connect'), recipe.recipeId)
                .toMatchObject({ rallar: { trackBreakListener: 'record' } });
            expect(toGuardWaits(recipe).map((wait) => wait.match.contains), recipe.recipeId).toEqual(
                expect.arrayContaining([`"orderingKey":"${ORDERING_KEY}"`, `"orderingKey":"${CELL}"`])
            );
        }
    });

    it.each(
        [
            ['the sender\'s own track', `${ORDERING_KEY}:sender`, 'fails'],
            ['the bare scenario key', CELL, 'fails'],
            ['the cell\'s unsuffixed track', ORDERING_KEY, 'fails'],
            ['a numbered track of the cell', `${ORDERING_KEY}-1`, 'fails'],
            ['the receiver\'s track, which the sender page\'s outcome judges', `${ORDERING_KEY}:receiver`, 'passes']
        ] as const
    )('on the sender page, a told skip on %s (%s) %s the guard', async (_, orderingKey, verdict) => {
        const sender = pages[0].recipe;
        const guards = toGuardWaits(sender);
        expect(guards.length).toBeGreaterThan(0);
        const runtime = createDefaultRallarBlackBoxTestRuntime({});
        writeAlmCellStartEvents(runtime, guards);
        runtime.recordEvent({
            kind: 'diagnostic',
            topic: ALM_TOLD_SKIP_TOPIC,
            payload: { data: { orderingKey, senderId: 'peer-a', epoch: 0, ...GAVE_UP_2, carrier: 'rtc' } }
        });

        expect((await runtime.run({ kind: 'recipe.run', recipe: { ...sender, commands: guards } })).ok).toBe(verdict === 'passes');
    });

    it('leaves the receipted cell\'s count of every copy as it was', () => {
        const scenario = createAlmConformanceRecipes({ ...toConformanceInput('rtc'), trackBreakListener: 'record' })
            .find((candidate) => candidate.scenarioKey === 'relayed-gap-renewal');
        const recipientB = scenario?.recipientB;
        expect(recipientB?.commands.find((command) => command.commandId === `${recipientB.recipeId}-received-6`))
            .toMatchObject({ kind: 'messages.received', count: 6, absent: false });
        expect(recipientB?.commands.some((command) => command.commandId?.endsWith('-gap-outcomes'))).toBe(false);
    });
});
