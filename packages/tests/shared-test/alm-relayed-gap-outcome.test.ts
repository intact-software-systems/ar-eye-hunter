import { describe, expect, it } from 'vitest';

import { toAlmReceivedOutcome } from '@shared-test/rallar-bb-test/alm/messages-received/to-alm-received-outcome.ts';
import { ALM_TOLD_SKIP_TOPIC } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-diagnostic-waits.ts';
import type { AlmConformanceRole } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import {
    createAlmConformanceRecipes,
    type AlmConformanceScenario
} from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestJsonValue,
    RallarBlackBoxTestRecipe,
    RallarBlackBoxTestWaitCommand
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { createDefaultRallarBlackBoxTestRuntime } from '@shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts';

import { toConformanceInput } from './alm-conformance-test-input.ts';
import { writeAlmCellStartEvents } from './write-alm-cell-start-events.ts';

/** Both relayed cells judge each held send by one outcome (ruled 2026-12-19 for the unreceipted one, 2026-12-20 for both). */
const RELAYED_CELLS = ['relayed-unreceipted-gap-renewal', 'relayed-gap-renewal'] as const;
type RelayedCell = (typeof RELAYED_CELLS)[number];
const SEQS_PER_TRACK = 3;

function toOrderingKey(cell: string): string {
    return `alm-rtc-${cell}`;
}

function toTypeId(cell: string): string {
    return `${toConformanceInput('rtc').typeId}.rtc.${cell}`;
}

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
    readonly cell: RelayedCell;
    readonly recipe: RallarBlackBoxTestRecipe;
    /** The origins whose tracks the page hears. */
    readonly heard: readonly AlmConformanceRole[];
}

function toRecordedScenario(cell: string): AlmConformanceScenario {
    const scenario = createAlmConformanceRecipes({ ...toConformanceInput('rtc'), trackBreakListener: 'record' })
        .find((candidate) => candidate.scenarioKey === cell);
    if (scenario === undefined) {
        throw new Error(`The ${cell} cell must be generated over rtc.`);
    }
    return scenario;
}

function toReceivingPages(cell: RelayedCell): readonly ReceivingPage[] {
    const scenario = toRecordedScenario(cell);
    if (scenario.recipientB === undefined) {
        throw new Error(`The generated ${cell} scenario must declare recipient-b.`);
    }
    return [
        { cell, recipe: scenario.sender, heard: ['receiver'] },
        { cell, recipe: scenario.receiver, heard: ['sender'] },
        { cell, recipe: scenario.recipientB, heard: ['sender', 'receiver'] }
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
        const typeId = toTypeId(page.cell);
        for (let copy = 0; copy < (holdings[index].delivered ? 1 : 0) + (holdings[index].duplicated ? 1 : 0); copy++) {
            runtime.recordEvent({
                kind: 'message',
                topic: 'rallar.browser.messages.rtc.message',
                connection,
                payload: {
                    senderId: toPeerId(origin),
                    typeId,
                    data: { typeId, payload: { marker: page.cell, seq: 2 } }
                }
            });
        }
        for (const skip of holdings[index].told) {
            runtime.recordEvent({
                kind: 'diagnostic',
                topic: ALM_TOLD_SKIP_TOPIC,
                payload: {
                    data: {
                        orderingKey: `${toOrderingKey(page.cell)}:${origin}`,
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

describe.each(RELAYED_CELLS)('the %s cell: each held send delivered or told skipped', (cell) => {
    const pages = toReceivingPages(cell);
    const orderingKey = toOrderingKey(cell);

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
                expect.arrayContaining([`"orderingKey":"${orderingKey}"`, `"orderingKey":"${cell}"`])
            );
        }
    });

    it.each(
        [
            ['the sender\'s own track', `${orderingKey}:sender`, 'fails'],
            ['the bare scenario key', cell, 'fails'],
            ['the cell\'s unsuffixed track', orderingKey, 'fails'],
            ['a numbered track of the cell', `${orderingKey}-1`, 'fails'],
            ['the receiver\'s track, which the sender page\'s outcome judges', `${orderingKey}:receiver`, 'passes']
        ] as const
    )('on the sender page, a told skip on %s (%s) %s the guard', async (_, key, verdict) => {
        const sender = pages[0].recipe;
        const guards = toGuardWaits(sender);
        expect(guards.length).toBeGreaterThan(0);
        const runtime = createDefaultRallarBlackBoxTestRuntime({});
        writeAlmCellStartEvents(runtime, guards);
        runtime.recordEvent({
            kind: 'diagnostic',
            topic: ALM_TOLD_SKIP_TOPIC,
            payload: { data: { orderingKey: key, senderId: 'peer-a', epoch: 0, ...GAVE_UP_2, carrier: 'rtc' } }
        });

        expect((await runtime.run({ kind: 'recipe.run', recipe: { ...sender, commands: guards } })).ok).toBe(verdict === 'passes');
    });
});

/** What an origin's handle of its held send ends with, as the page's observe returns it. */
const HANDLE_ENDS = {
    acknowledged: { state: 'acknowledged' },
    'receipt-exhausted': { state: 'failed', failure: { kind: 'receipt-exhausted', cause: 'budget' } },
    'attempt-failed': { state: 'failed', failure: { kind: 'attempt-failed' } },
    expired: { state: 'expired', failure: { kind: 'expired' } }
} as const;

type HandleEnd = keyof typeof HANDLE_ENDS;

/** The origin's observe of the held send's handle, then its branches on how the handle ended and the claim that one held. */
function toHeldHandleCommands(recipe: RallarBlackBoxTestRecipe): readonly RallarBlackBoxTestCommand[] {
    const observe = recipe.commands.find((command) => command.commandId === `${recipe.recipeId}-observe-acknowledged-2`);
    const first = recipe.commands.findIndex((command) => command.commandId === `${recipe.recipeId}-held-handle-outcomes`);
    const commands = [observe, ...recipe.commands.slice(first, first + 2)];
    expect(commands.map((command) => command?.kind), recipe.recipeId).toEqual(['messages.observe', 'parallel', 'assert']);
    return commands as readonly RallarBlackBoxTestCommand[];
}

/** Every wait reads what is recorded: the fixture records each event before the run, so none needs its budget. */
function toRecordedReads(commands: readonly RallarBlackBoxTestCommand[]): readonly RallarBlackBoxTestCommand[] {
    return commands.map((command): RallarBlackBoxTestCommand => {
        switch (command.kind) {
            case 'wait':
                return { ...command, timeoutMs: 0 };
            case 'loop':
                return { ...command, commands: toRecordedReads(command.commands) };
            case 'parallel':
                return {
                    ...command,
                    groups: command.groups.map((group) => ({ ...group, commands: toRecordedReads(group.commands) }))
                };
            default:
                return command;
        }
    });
}

/** The cue a receiver of `origin`'s track states once it was told the `gave-up` skip of the held send. */
function toGaveUpCuePayload(origin: AlmConformanceRole): Readonly<Record<string, string>> {
    return { marker: 'relayed-gap-renewal-cues', carrier: 'rtc', cue: `${origin}-held-send-given-up` };
}

/** Runs the origin's held-handle claims on a handle that ended `end`, with a receiver's gave-up cue recorded or not. */
async function runHeldHandle(
    recipe: RallarBlackBoxTestRecipe,
    end: HandleEnd,
    cue: { readonly from: AlmConformanceRole; readonly origin: AlmConformanceRole; } | undefined
): Promise<boolean> {
    const runtime = createDefaultRallarBlackBoxTestRuntime({
        commandRunner: (command) =>
            command.kind === 'messages.observe' ? { status: 'ok', value: { handleId: command.handleId, ...HANDLE_ENDS[end] } } : undefined
    });
    const commands = toRecordedReads(toHeldHandleCommands(recipe));
    writeAlmCellStartEvents(runtime, commands);
    const connection = requireHereWait(recipe, toOtherOrigin(recipe)).match.connection;
    if (cue !== undefined) {
        runtime.recordEvent({
            kind: 'message',
            topic: 'rallar.browser.messages.ws.message',
            connection,
            payload: { senderId: toPeerId(cue.from), data: { payload: toGaveUpCuePayload(cue.origin) } }
        });
    }
    return (await runtime.run({ kind: 'recipe.run', recipe: { ...recipe, commands } })).ok;
}

function toOriginRole(recipe: RallarBlackBoxTestRecipe): AlmConformanceRole {
    return recipe.recipeId.endsWith('-sender') ? 'sender' : 'receiver';
}

function toOtherOrigin(recipe: RallarBlackBoxTestRecipe): AlmConformanceRole {
    return toOriginRole(recipe) === 'sender' ? 'receiver' : 'sender';
}

/**
 * Runs a receiving page's statement for `origin`'s track: told a skip or not, the page states the gave-up cue only
 * where it was told the `gave-up` skip of the held send. Returns the cues the page sent.
 */
async function runGaveUpCue(
    page: ReceivingPage,
    origin: AlmConformanceRole,
    told: readonly ToldSkip[]
): Promise<readonly RallarBlackBoxTestJsonValue[]> {
    const sent: RallarBlackBoxTestJsonValue[] = [];
    const runtime = createDefaultRallarBlackBoxTestRuntime({
        commandRunner: (command) => {
            if (command.kind === 'messages.send' && 'payload' in command) {
                sent.push(command.payload);
                return { status: 'ok', value: { handleId: command.handleId } };
            }
            return command.kind === 'messages.observe'
                ? { status: 'ok', value: { handleId: command.handleId, state: 'transport-accepted' } }
                : undefined;
        }
    });
    const statement = page.recipe.commands.find((command) => command.commandId === `${page.recipe.recipeId}-gave-up-cue-${origin}`);
    expect(statement?.kind, `${page.recipe.recipeId} ${origin}`).toBe('parallel');
    const commands = toRecordedReads([statement as RallarBlackBoxTestCommand]);
    writeAlmCellStartEvents(runtime, commands);
    for (const skip of told) {
        runtime.recordEvent({
            kind: 'diagnostic',
            topic: ALM_TOLD_SKIP_TOPIC,
            payload: {
                data: {
                    orderingKey: `${toOrderingKey(page.cell)}:${origin}`,
                    senderId: toPeerId(origin),
                    epoch: 0,
                    ...skip,
                    carrier: 'rtc'
                }
            }
        });
    }
    expect((await runtime.run({ kind: 'recipe.run', recipe: { ...page.recipe, commands } })).ok).toBe(true);
    return sent;
}

describe('the relayed gap renewal cell: each origin\'s held send ends acknowledged, or its receipt runs out', () => {
    const scenario = toRecordedScenario('relayed-gap-renewal');
    const origins = [scenario.sender, scenario.receiver];

    it.each(origins.map((recipe) => [recipe.recipeId, recipe] as const))(
        '%s passes when the held send\'s handle ends acknowledged, or receipt-exhausted once a receiver said it gave the send up',
        async (_, recipe) => {
            const origin = toOriginRole(recipe);
            expect(await runHeldHandle(recipe, 'acknowledged', undefined)).toBe(true);
            for (const from of ['recipient-b', toOtherOrigin(recipe)] as const) {
                expect(await runHeldHandle(recipe, 'receipt-exhausted', { from, origin }), from).toBe(true);
            }
        }
    );

    it.each(origins.map((recipe) => [recipe.recipeId, recipe] as const))(
        '%s fails a receipt-exhausted handle that no receiver said it gave up, or that a receiver of the other track did',
        async (_, recipe) => {
            expect(await runHeldHandle(recipe, 'receipt-exhausted', undefined)).toBe(false);
            const otherTrack = { from: 'recipient-b', origin: toOtherOrigin(recipe) } as const;
            expect(await runHeldHandle(recipe, 'receipt-exhausted', otherTrack)).toBe(false);
        }
    );

    it.each(origins.map((recipe) => [recipe.recipeId, recipe] as const))(
        '%s fails when the held send\'s handle fails for any other reason or expires',
        async (_, recipe) => {
            const cue = { from: 'recipient-b', origin: toOriginRole(recipe) } as const;
            expect(await runHeldHandle(recipe, 'attempt-failed', cue)).toBe(false);
            expect(await runHeldHandle(recipe, 'expired', cue)).toBe(false);
        }
    );

    it.each(toReceivingPages('relayed-gap-renewal').flatMap((page) => page.heard.map((origin) => [page.recipe.recipeId, origin, page] as const)))(
        '%s says it gave up %s\'s held send only when it was told the gave-up skip of it',
        async (_, origin, page) => {
            expect(await runGaveUpCue(page, origin, [GAVE_UP_2])).toEqual([toGaveUpCuePayload(origin)]);
            expect(await runGaveUpCue(page, origin, [])).toEqual([]);
            expect(await runGaveUpCue(page, origin, [{ fromSeq: 2, throughSeq: 2, reason: 'held-message-expired' }]))
                .toEqual([]);
            expect(await runGaveUpCue(page, origin, [{ fromSeq: 3, throughSeq: 3, reason: 'gave-up' }])).toEqual([]);
        }
    );

    it('judges each origin\'s held handle only after the origin said whether it gave the other track\'s up', () => {
        for (const recipe of origins) {
            const names = recipe.commands.map((command) => command.commandId?.replace(`${recipe.recipeId}-`, ''));
            expect(names.indexOf(`gave-up-cue-${toOtherOrigin(recipe)}`), recipe.recipeId).toBeGreaterThan(-1);
            expect(names.indexOf(`gave-up-cue-${toOtherOrigin(recipe)}`), recipe.recipeId)
                .toBeLessThan(names.indexOf('held-handle-outcomes'));
        }
    });

    it('states no gave-up cue in the unreceipted cell, whose handles no receipt ends', () => {
        for (const { recipe } of toReceivingPages('relayed-unreceipted-gap-renewal')) {
            expect(recipe.commands.some((command) => command.commandId?.includes('-gave-up-cue-')), recipe.recipeId)
                .toBe(false);
        }
    });

    it('still claims the first and third handles acknowledged', () => {
        for (const recipe of origins) {
            for (const index of [1, 3]) {
                expect(recipe.commands.find((command) => command.commandId === `${recipe.recipeId}-assert-reached-${index}`), `${recipe.recipeId} ${index}`)
                    .toMatchObject({ kind: 'assert', operator: 'equals', expected: 'acknowledged' });
            }
            expect(recipe.commands.some((command) => command.commandId === `${recipe.recipeId}-assert-reached-2`), recipe.recipeId).toBe(false);
        }
    });

    it('records the skips on every page, the origins too', () => {
        for (const recipe of [...origins, scenario.recipientB]) {
            expect(recipe?.commands.find((command) => command.kind === 'rtc.connect'), recipe?.recipeId)
                .toMatchObject({ rallar: { trackBreakListener: 'record' } });
        }
    });

    it('claims every copy and every acknowledged handle on a run that records no told skips', () => {
        const unrecorded = createAlmConformanceRecipes(toConformanceInput('rtc'))
            .find((candidate) => candidate.scenarioKey === 'relayed-gap-renewal');
        const recipientB = unrecorded?.recipientB;
        expect(recipientB?.commands.find((command) => command.commandId === `${recipientB.recipeId}-received-6`))
            .toMatchObject({ kind: 'messages.received', count: 6, absent: false });
        expect(recipientB?.commands.some((command) => command.commandId?.endsWith('-gap-outcomes'))).toBe(false);
        const sender = unrecorded?.sender;
        expect(sender?.commands.find((command) => command.commandId === `${sender.recipeId}-assert-reached-2`))
            .toMatchObject({ kind: 'assert', expected: 'acknowledged' });
    });
});

const GRANTED_CELL = 'granted-rtc-ordered-relay';
const GRANTED_PUBLICATIONS = ['p1', 'p2', 'p3'] as const;

/** What the granted relay cell's receiver holds of the held `p2` once `p3` arrived. */
const GRANTED_HOLDINGS = {
    delivered: { delivered: true, told: [] },
    told: { delivered: false, told: [GAVE_UP_2] },
    silence: { delivered: false, told: [] },
    both: { delivered: true, told: [GAVE_UP_2] },
    'told-twice': { delivered: false, told: [GAVE_UP_2, GAVE_UP_2] },
    'told-2-and-3': { delivered: false, told: [GAVE_UP_2, { fromSeq: 3, throughSeq: 3, reason: 'gave-up' }] },
    'told-1': { delivered: false, told: [{ fromSeq: 1, throughSeq: 2, reason: 'gave-up' }] },
    'told-expired': { delivered: false, told: [{ fromSeq: 2, throughSeq: 2, reason: 'held-message-expired' }] }
} as const satisfies Readonly<Record<string, TrackHolding>>;

type GrantedOutcome = keyof typeof GRANTED_HOLDINGS;

function findGrantedCommand(recipe: RallarBlackBoxTestRecipe, name: string): RallarBlackBoxTestCommand {
    const command = recipe.commands.find((candidate) => candidate.commandId === `${recipe.recipeId}-${name}`);
    if (command === undefined) {
        throw new Error(`${recipe.recipeId} has no ${name}.`);
    }
    return command;
}

/** The receiver's arrivals of p1 and p3, then its outcome commands: the branches and the claim that exactly one passed. */
function toGrantedOutcomeCommands(recipe: RallarBlackBoxTestRecipe): readonly RallarBlackBoxTestCommand[] {
    return [
        findGrantedCommand(recipe, 'received-p1'),
        findGrantedCommand(recipe, 'received-p3'),
        ...toOutcomeCommands(recipe)
    ];
}

async function runGrantedOutcome(
    recipe: RallarBlackBoxTestRecipe,
    outcome: GrantedOutcome,
    skipKey = GRANTED_CELL
): Promise<boolean> {
    const holding: TrackHolding = GRANTED_HOLDINGS[outcome];
    const commands = toGrantedOutcomeCommands(recipe);
    const runtime = createDefaultRallarBlackBoxTestRuntime({});
    writeAlmCellStartEvents(runtime, commands);
    const connection = (commands[0] as RallarBlackBoxTestWaitCommand).match.connection;
    for (const publication of GRANTED_PUBLICATIONS.filter((name) => name !== 'p2' || holding.delivered)) {
        runtime.recordEvent({
            kind: 'message',
            topic: 'rallar.browser.messages.rtc.message',
            connection,
            payload: { senderId: toPeerId('sender'), data: { payload: { marker: GRANTED_CELL, carrier: 'rtc', publication } } }
        });
    }
    for (const skip of holding.told) {
        runtime.recordEvent({
            kind: 'diagnostic',
            topic: ALM_TOLD_SKIP_TOPIC,
            payload: { data: { orderingKey: skipKey, senderId: toPeerId('sender'), epoch: 0, ...skip, carrier: 'rtc' } }
        });
    }
    return (await runtime.run({ kind: 'recipe.run', recipe: { ...recipe, commands } })).ok;
}

describe('the granted rtc ordered relay cell: the held p2 delivered or told skipped', () => {
    const scenario = toRecordedScenario(GRANTED_CELL);
    const { receiver } = scenario;

    it('passes when p2 is delivered, or told skipped in its place', async () => {
        expect(await runGrantedOutcome(receiver, 'delivered')).toBe(true);
        expect(await runGrantedOutcome(receiver, 'told')).toBe(true);
    });

    it.each(['silence', 'both', 'told-twice', 'told-2-and-3', 'told-1', 'told-expired'] as const)('fails on %s', async (outcome) => {
        expect(await runGrantedOutcome(receiver, outcome)).toBe(false);
    });

    it('fails on a gave-up skip of p2 told on another key than the track\'s', async () => {
        expect(await runGrantedOutcome(receiver, 'told', `alm-rtc-${GRANTED_CELL}`)).toBe(false);
    });

    it('waits for p1 and p3 and judges p2 only once p3 arrived, on a run that records told skips', () => {
        const names = receiver.commands.map((command) => command.commandId?.replace(`${receiver.recipeId}-`, ''));
        expect(names).not.toContain('received-p2');
        expect(names.indexOf('received-p3')).toBeLessThan(names.indexOf('gap-outcomes'));
        expect(names.indexOf('gap-outcomes')).toBeLessThan(names.indexOf('cue-received'));
    });

    it('guards the receiver on the cell\'s keys its outcome does not judge, and not on the track it judges', () => {
        expect(toGuardWaits(receiver).map((wait) => wait.match.contains)).toEqual(
            expect.arrayContaining([`"orderingKey":"alm-rtc-${GRANTED_CELL}"`, `"orderingKey":"alm-rtc-${GRANTED_CELL}-`])
        );
        expect(toGuardWaits(receiver).map((wait) => wait.match.contains)).not.toContain(`"orderingKey":"${GRANTED_CELL}"`);
    });

    it('waits for every publication, p2 included, on a run that records no told skips', () => {
        const unrecorded = createAlmConformanceRecipes(toConformanceInput('rtc'))
            .find((candidate) => candidate.scenarioKey === GRANTED_CELL);
        const recipe = unrecorded?.receiver;
        expect(recipe?.commands.find((command) => command.commandId === `${recipe.recipeId}-received-p2`))
            .toMatchObject({ kind: 'wait' });
        expect(recipe?.commands.some((command) => command.commandId?.endsWith('-gap-outcomes'))).toBe(false);
    });
});
