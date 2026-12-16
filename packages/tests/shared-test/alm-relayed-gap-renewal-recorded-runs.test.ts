import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { computeAssertCommandOutcome } from '@shared-test/rallar-bb-test/assert/compute-assert-command-outcome.ts';
import type { AlmConformanceRole } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import { createAlmConformanceRecipes } from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import type { RecordedAlmConformanceParticipant } from '@shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-conformance-identity.ts';
import { assessAlmRelayedGapRenewal } from '@shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-relayed-gap-renewal.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestEvent,
    RallarBlackBoxTestRecipe,
    RallarBlackBoxTestResult,
    RallarBlackBoxTestWaitCommand
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { createDefaultRallarBlackBoxTestRuntime } from '@shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts';
import {
    resolveWaitMatchResultReferences,
    resolveWaitPayloadMinimums,
    resolveWaitTimeoutFromEpochMs
} from '@shared-test/rallar-bb-test/wait/resolve-wait-match-result-references.ts';
import { resolveLatestWaitEvent } from '@shared-test/rallar-bb-test/wait/wait-event-match.ts';
import { isApiJsonObject, type ApiJsonObject } from '@shared/api/api-json-value.ts';

import { toConformanceInput } from './alm-conformance-test-input.ts';

/**
 * The two hosted runs whose relayed cell failed at an origin's wait for its commit of a gap request (#1176's run
 * 49780632544, `relayed-unreceipted-gap-renewal`; `main`'s run 48866515327, `relayed-gap-renewal`), with each page's
 * events the new waits and records read: settled claims of the cell's gap timers, NACKs and forwards, refused gap NACKs
 * and their associations, each kept with the fields a wait or the assessment reads, in the order the page stated them.
 * Both runs predate D1109: no page gave a send up, so no recording states the give-up the cell then waits for.
 */
interface RecordedCell {
    readonly peers: Readonly<Record<string, string>>;
    readonly anchors: Readonly<Record<string, number>>;
    /** The commands that failed, each with the epoch its result ended. */
    readonly failed: readonly (readonly [string, number])[];
    readonly events: Readonly<Record<string, readonly RecordedEvent[]>>;
}

interface RecordedEvent {
    readonly atEpochMs: number;
    readonly topic: string;
    readonly data: ApiJsonObject;
}

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const RECORDED: Readonly<Record<string, Readonly<Record<string, RecordedCell>>>> = JSON.parse(
    readFileSync(
        path.join(repoRoot, 'packages/tests/shared-test/fixtures/rallar-bb-test/alm-relayed-gap-renewal-recorded-runs.json'),
        'utf8'
    )
);
/**
 * Three runs of `relayed-gap-renewal` whose origins' handles ended at storage's pace: a local run on fast storage
 * (`local1`), whose third sends' receipts ran out before the receivers handed them over, and the two hosted runs of run
 * 49818962378 on slow storage, whose released second sends left the origins up to 19 s after the release. Each keeps
 * the cue peer ids, each page's recorded entry into and give-up of each track it hears, each origin's release, the
 * message id of its second send and its handle reads, and the events the cell's later waits match: each page's release
 * of a third send to its application, and each origin's admissions of controls that target its second send.
 */
interface PacedCell {
    readonly peers: Readonly<Record<string, string>>;
    readonly anchors: Readonly<Record<string, number>>;
    readonly msgIds: Readonly<Record<string, string>>;
    readonly handles: Readonly<Record<string, Readonly<Record<string, RecordedHandleRead>>>>;
    readonly events: Readonly<Record<string, readonly RecordedEvent[]>>;
}

/** A recorded handle read: `ok` with the handle's value, or ended without it, the handle still open, at its end. */
interface RecordedHandleRead {
    readonly status: string;
    readonly startedAtEpochMs: number;
    readonly endedAtEpochMs: number;
    readonly value: ApiJsonObject;
}

const PACED: Readonly<Record<string, Readonly<Record<string, PacedCell>>>> = JSON.parse(
    readFileSync(
        path.join(repoRoot, 'packages/tests/shared-test/fixtures/rallar-bb-test/alm-relayed-gap-renewal-storage-pace-runs.json'),
        'utf8'
    )
);
const ROLES: readonly AlmConformanceRole[] = ['sender', 'receiver', 'recipient-b'];
const ORIGINS: readonly AlmConformanceRole[] = ['sender', 'receiver'];
const RECORDED_CELLS = [
    { run: 'pr1176', key: 'relayed-unreceipted-gap-renewal', requestNumber: 2 },
    { run: 'main488665', key: 'relayed-gap-renewal', requestNumber: 3 }
] as const;
const NO_RELAY = (key: string, requestNumber: number) =>
    `${key}: no page forwarded a gap request numbered ${requestNumber} or later toward its origin for another page, so no renewal was relayed.`;

function toRecipes(key: string): Readonly<Record<AlmConformanceRole, RallarBlackBoxTestRecipe>> {
    const scenario = createAlmConformanceRecipes({ ...toConformanceInput('rtc'), trackBreakListener: 'record' })
        .find((candidate) => candidate.scenarioKey === key);
    if (scenario?.recipientB === undefined) {
        throw new Error(`The generated ${key} scenario must declare recipient-b.`);
    }
    return { sender: scenario.sender, receiver: scenario.receiver, 'recipient-b': scenario.recipientB } as Readonly<
        Record<AlmConformanceRole, RallarBlackBoxTestRecipe>
    >;
}

function toEvent(recorded: RecordedEvent, index: number): RallarBlackBoxTestEvent {
    return { eventId: `event-${index}`, kind: 'diagnostic', topic: recorded.topic, atEpochMs: recorded.atEpochMs, payload: { data: recorded.data } };
}

function toResult(commandId: string, value: object, endedAtEpochMs = 2): RallarBlackBoxTestResult {
    return { commandId, kind: 'wait', ok: true, status: 'ok', value, startedAtEpochMs: 1, endedAtEpochMs, durationMs: 1 };
}

function toWait(recipe: RallarBlackBoxTestRecipe, commandId: string): RallarBlackBoxTestWaitCommand {
    const wait = recipe.commands.find((command) => command.commandId === commandId);
    if (wait?.kind !== 'wait') {
        throw new Error(`${recipe.recipeId} has no wait ${commandId}.`);
    }
    return wait;
}

/** The first event, in the order the page stated them, that the wait matches once its references resolve. */
function toFirstMatch(
    wait: RallarBlackBoxTestWaitCommand,
    events: readonly RallarBlackBoxTestEvent[],
    resultCache: Readonly<Record<string, RallarBlackBoxTestResult>>
): RallarBlackBoxTestEvent | undefined {
    const match = resolveWaitMatchResultReferences(wait.match, resultCache)
        .flatMap((unresolved) => {
            throw new Error(`${wait.commandId}: unresolved ${unresolved.reference}`);
        }, (referenced) => resolveWaitPayloadMinimums(referenced, resultCache).mapLeft((invalid) => ({ reference: JSON.stringify(invalid) })))
        .fold((unresolved) => {
            throw new Error(`${wait.commandId}: unresolved ${unresolved.reference}`);
        }, (resolved) => resolved);
    return events.find((event) => resolveLatestWaitEvent([event], match) !== undefined);
}

/** Each page's cue arrivals that name the other pages' peer ids, and the anchors its deadlines count from. */
function toPageCache(
    key: string,
    page: AlmConformanceRole,
    cell: Pick<RecordedCell, 'peers' | 'anchors'>
): Record<string, RallarBlackBoxTestResult> {
    const prefix = `alm-rtc-${key}`;
    return Object.fromEntries([
        ...ROLES.filter((role) => role !== page).map((role) => {
            const commandId = `${prefix}-cues-${page}-cue-${role}-here-received`;
            return [commandId, toResult(commandId, { event: { payload: { senderId: cell.peers[role] } } })];
        }),
        ...Object.entries(cell.anchors).map(([name, epochMs]) => {
            const commandId = `${prefix}-${name}`;
            return [commandId, toResult(commandId, { event: { atEpochMs: epochMs } }, epochMs)];
        })
    ]);
}

/** The epoch the page's recipe ended at its first failed command; absent, it ran on past every event recorded. */
function toStoppedAtEpochMs(key: string, page: AlmConformanceRole, cell: RecordedCell): number {
    const failures = cell.failed.filter(([commandId]) => commandId.startsWith(`alm-rtc-${key}-${page}-`));
    return failures.length === 0 ? Number.POSITIVE_INFINITY : Math.min(...failures.map(([, epochMs]) => epochMs));
}

/**
 * The page's record of the forwards it relayed, run through the black-box runtime over the page's recorded events. The
 * runtime holds the recorded cell alone, so its children read the whole history instead of the cell's marked start.
 */
async function runForwardRecord(
    recipe: RallarBlackBoxTestRecipe,
    events: readonly RecordedEvent[]
): Promise<RallarBlackBoxTestResult> {
    const record = recipe.commands.find((command) => command.commandId?.endsWith('-relay-forwards'));
    if (record?.kind !== 'parallel') {
        throw new Error(`${recipe.recipeId} records no forwards.`);
    }
    const runtime = createDefaultRallarBlackBoxTestRuntime();
    for (const event of events) {
        runtime.recordEvent({ kind: 'diagnostic', topic: event.topic, payload: { data: event.data } });
    }
    return await runtime.run({
        ...record,
        groups: record.groups.map((group) => ({ ...group, commands: group.commands.map(toWholeHistoryWait) }))
    });
}

function toWholeHistoryWait(command: RallarBlackBoxTestCommand): RallarBlackBoxTestCommand {
    if (command.kind !== 'wait') {
        return command;
    }
    const { sinceCommandIdPrefix: _cellStart, ...match } = command.match;
    return { ...command, match };
}

/** The relayed gap renewal verdict on every page's record, each run over the events `select` keeps of that page. */
async function assessRecords(
    key: string,
    cell: RecordedCell,
    select: (page: AlmConformanceRole, events: readonly RecordedEvent[]) => readonly RecordedEvent[]
): Promise<readonly string[]> {
    const recipes = toRecipes(key);
    const participants = await Promise.all(ROLES.map(async (role): Promise<RecordedAlmConformanceParticipant> => {
        const recipe = recipes[role];
        const record = await runForwardRecord(recipe, select(role, cell.events[role] ?? []));
        expect(record.ok, `${key} ${role}'s record passes whatever it read`).toBe(true);
        // The forwards are this file's subject: each origin's third handle reads acknowledged, an end the pin accepts.
        const results = new Map(recipe.commands.map((command) => [
            command.commandId!,
            command.commandId === record.commandId
                ? record
                : toResult(command.commandId!, command.commandId!.endsWith('-observe-acknowledged-3') ? { state: 'acknowledged' } : {})
        ]));
        return { participant: { role, agentId: role, commandId: `${role}-root`, recipe, result: undefined }, results };
    }));
    return assessAlmRelayedGapRenewal({ sender: participants[0]!, participants });
}

/**
 * Whether the event is of `origin`'s track: its gap timers and NACKs, a relay's refusal of one, its association with the
 * NACK generated toward the origin, and that NACK's forward.
 */
function isOfTrack(event: RecordedEvent, origin: AlmConformanceRole, peerId: string): boolean {
    const data = event.data;
    const effectId = typeof data.effectId === 'string' ? data.effectId : '';
    const attempts = Array.isArray(data.attempts) ? data.attempts : [];
    return String(data.nackOrderingKey ?? '').includes(`:${origin}:${peerId}:`) ||
        effectId.includes(`%3A${origin}%3A${peerId}%3A`) || effectId.startsWith(`nack:${peerId}:`) ||
        effectId.startsWith('forwarded:') && effectId.includes(`:${peerId}:`) ||
        attempts.some((attempt) => isApiJsonObject(attempt) && isApiJsonObject(attempt.candidate) && attempt.candidate.ownerPeerId === peerId);
}

describe.each(RECORDED_CELLS)('the recorded $run run of $key', ({ run, key, requestNumber }) => {
    const cell = RECORDED[run]![key]!;

    it(`has every receiver send request ${requestNumber} within its deadline, before its page stopped`, () => {
        const recipes = toRecipes(key);
        for (const page of ROLES) {
            const events = (cell.events[page] ?? []).map(toEvent);
            const stoppedAt = toStoppedAtEpochMs(key, page, cell);
            for (const origin of ORIGINS.filter((candidate) => candidate !== page)) {
                const cache = toPageCache(key, page, cell);
                const renewedWait = toWait(recipes[page], `alm-rtc-${key}-${page}-renewed-${requestNumber}-${origin}`);
                const renewed = toFirstMatch(renewedWait, events, cache);
                expect(renewed, `${page} ran timer ${requestNumber} on ${origin}'s track`).toBeDefined();
                cache[renewedWait.commandId!] = toResult(renewedWait.commandId!, { matched: true, event: renewed });
                const sentWait = toWait(recipes[page], `alm-rtc-${key}-${page}-sent-request-${requestNumber}-${origin}`);
                const sent = toFirstMatch(sentWait, events, cache);
                const anchor = resolveWaitTimeoutFromEpochMs(sentWait.timeoutFrom!, cache).fold(() => Number.NaN, (epochMs) => epochMs);

                expect(sent, `${page} sent request ${requestNumber} for ${origin}'s second`).toBeDefined();
                expect(sent!.atEpochMs, `${page} ${origin}`).toBeLessThanOrEqual(Math.min(anchor + sentWait.timeoutMs!, stoppedAt));
            }
        }
    });

    it('passes the assessment on the forwards the pages recorded', async () => {
        expect(await assessRecords(key, cell, (_page, events) => events)).toEqual([]);
    });

    it(`fails the assessment on the history cut before a relay refused request ${requestNumber}, its forwards all lower`, async () => {
        const cutAt = Math.min(
            ...ROLES.flatMap((page) =>
                (cell.events[page] ?? []).filter((event) => event.data.kind === 'control-admission' && Number(event.data.nackGapRequestNumber) >= requestNumber)
                    .map((event) => event.atEpochMs)
            )
        );
        const lower = (cell.events.sender ?? []).concat(cell.events['recipient-b'] ?? [], cell.events.receiver ?? [])
            .filter((event) => event.data.kind === 'control-admission' && event.atEpochMs < cutAt);

        expect(lower.length, 'the relay refused and forwarded a lower request before the cut').toBeGreaterThan(0);
        expect(await assessRecords(key, cell, (_page, events) => events.filter((event) => event.atEpochMs < cutAt)))
            .toEqual([NO_RELAY(key, requestNumber)]);
    });
});

describe('the recorded main488665 run of relayed-gap-renewal', () => {
    it('fails the assessment on the sender\'s track alone, which each receiver reached directly and no page relayed', async () => {
        const cell = RECORDED.main488665!['relayed-gap-renewal']!;
        const sender = cell.peers.sender!;

        expect(await assessRecords('relayed-gap-renewal', cell, (_page, events) => events.filter((event) => isOfTrack(event, 'sender', sender)))).toEqual([
            NO_RELAY('relayed-gap-renewal', 3)
        ]);
        expect(
            await assessRecords('relayed-gap-renewal', cell, (_page, events) => events.filter((event) => isOfTrack(event, 'receiver', cell.peers.receiver!)))
        ).toEqual([]);
    });
});

/** Each generated NACK of an association event, changed; every other event as recorded. */
function withGeneratedNacks(data: ApiJsonObject, change: (nack: ApiJsonObject) => ApiJsonObject): ApiJsonObject {
    if (!Array.isArray(data.attempts)) {
        return data;
    }
    return {
        ...data,
        attempts: data.attempts.map((attempt) =>
            isApiJsonObject(attempt) && isApiJsonObject(attempt.candidate) && Array.isArray(attempt.candidate.generated)
                ? {
                    ...attempt,
                    candidate: {
                        ...attempt.candidate,
                        generated: attempt.candidate.generated.map((nack) => isApiJsonObject(nack) ? change(nack) : nack)
                    }
                }
                : attempt
        )
    };
}

describe('the recorded main488665 run of relayed-gap-renewal, one condition of a relayed forward broken', () => {
    const cell = RECORDED.main488665!['relayed-gap-renewal']!;
    const assessChanged = (change: (page: AlmConformanceRole, data: ApiJsonObject) => ApiJsonObject) =>
        assessRecords('relayed-gap-renewal', cell, (page, events) => events.map((event) => ({ ...event, data: change(page, event.data) })));

    it('fails when the refused NACK\'s ordering key names no origin a forward went to', async () => {
        // The record's own wait reads the key's origin role; the assessment reads the origin's peer id after it.
        const withoutOwner = (key: string) => Object.values(cell.peers).reduce((text, peerId) => text.replaceAll(`:${peerId}:`, ':elsewhere:'), key);
        expect(
            await assessChanged((_page, data) =>
                typeof data.nackOrderingKey === 'string' ? { ...data, nackOrderingKey: withoutOwner(data.nackOrderingKey) } : data
            )
        )
            .toEqual([NO_RELAY('relayed-gap-renewal', 3)]);
    });

    it('fails when the forward was sent by another page than the one that refused the NACK', async () => {
        expect(await assessChanged((_page, data) => withGeneratedNacks(data, (nack) => ({ ...nack, fromPeerId: 'another-peer' }))))
            .toEqual([NO_RELAY('relayed-gap-renewal', 3)]);
    });

    it('fails when the forward\'s sender is the receiver it asks for', async () => {
        expect(
            await assessChanged((page, data) => {
                const relay = cell.peers[page]!;
                return typeof data.nackLogicalRecipientPeerId === 'string'
                    ? { ...data, nackLogicalRecipientPeerId: relay }
                    : withGeneratedNacks(data, (nack) => ({ ...nack, logicalRecipientPeerId: relay }));
            })
        ).toEqual([NO_RELAY('relayed-gap-renewal', 3)]);
    });
});

const GAP_KEY = 'relayed-gap-renewal';
const GAP_PREFIX = `alm-rtc-${GAP_KEY}`;

/** The origin's commands from the first after `firstId` to `lastId`, both by their ids, that one. */
function toCommandsAfter(recipe: RallarBlackBoxTestRecipe, firstId: string, lastId: string): readonly RallarBlackBoxTestCommand[] {
    const ids = recipe.commands.map((command) => command.commandId);
    expect(ids.indexOf(lastId), `${recipe.recipeId} runs ${lastId}`).toBeGreaterThan(ids.indexOf(firstId));
    return recipe.commands.slice(ids.indexOf(firstId) + 1, ids.indexOf(lastId) + 1);
}

/**
 * The deadline of the origin's read of `readId` when its commands after its release run over the recording: a handle read
 * ends when the recording's read did, a wait at its first recorded match, which it must make within its own deadline,
 * and every other command at once.
 */
function computeReadDeadline(cell: PacedCell, origin: AlmConformanceRole, readId: string): number {
    const recipe = toRecipes(GAP_KEY)[origin];
    const page = `${GAP_PREFIX}-${origin}`;
    const events = (cell.events[origin] ?? []).map(toEvent);
    const cache = {
        ...toPageCache(GAP_KEY, origin, cell),
        [`${page}-send-2`]: toResult(`${page}-send-2`, { msgId: cell.msgIds[origin] })
    };
    let atEpochMs = cell.anchors[`${origin}-release-message-2-rtc`]!;
    for (const command of toCommandsAfter(recipe, `${page}-release-message-2-rtc`, `${page}-${readId}`)) {
        if (command.commandId === `${page}-${readId}`) {
            return atEpochMs + command.timeoutMs!;
        }
        if (command.kind === 'messages.observe') {
            atEpochMs = cell.handles[origin]![command.commandId!.slice(page.length + 1)]!.endedAtEpochMs;
        }
        else if (command.kind === 'wait') {
            const matched = toFirstMatch(command, events, cache);
            expect(matched, `${origin} matched ${command.commandId}`).toBeDefined();
            expect(matched!.atEpochMs, command.commandId).toBeLessThanOrEqual(atEpochMs + command.timeoutMs!);
            atEpochMs = Math.max(atEpochMs, matched!.atEpochMs);
        }
    }
    throw new Error(`${origin} never reads ${readId}.`);
}

/** The assertions after the origin's read of `readId`, judged over the value the recording's read returned. */
async function readAssertionFailures(origin: AlmConformanceRole, readId: string, read: RecordedHandleRead): Promise<readonly string[]> {
    const recipe = toRecipes(GAP_KEY)[origin];
    const ids = recipe.commands.map((command) => command.commandId);
    const at = ids.indexOf(`${GAP_PREFIX}-${origin}-${readId}`);
    const runtime = createDefaultRallarBlackBoxTestRuntime({ commandRunner: () => ({ status: 'ok', value: read.value }) });
    expect((await runtime.run(recipe.commands[at]!)).status).toBe('ok');
    const assertions = recipe.commands.slice(at + 1).filter((_command, index, rest) => rest.slice(0, index + 1).every((command) => command.kind === 'assert'));
    expect(assertions.length, `${origin} asserts on ${readId}`).toBeGreaterThan(0);
    return assertions.flatMap((command) => {
        if (command.kind !== 'assert') {
            return [];
        }
        const outcome = computeAssertCommandOutcome({ command: { ...command, commandId: command.commandId! }, state: runtime.state(), config: undefined });
        return outcome.status === 'ok' ? [] : [command.commandId!];
    });
}

/** Whether `page`'s wait for `origin`'s third send matches the recording, its events those `select` keeps. */
function isThirdHandedOver(
    cell: PacedCell,
    page: AlmConformanceRole,
    origin: AlmConformanceRole,
    select: (events: readonly RecordedEvent[]) => readonly RecordedEvent[] = (events) => events
): boolean {
    const wait = toWait(toRecipes(GAP_KEY)[page], `${GAP_PREFIX}-${page}-release-buffered-3-${origin}`);
    const anchor = resolveWaitTimeoutFromEpochMs(wait.timeoutFrom!, toPageCache(GAP_KEY, page, cell)).fold(() => Number.NaN, (epochMs) => epochMs);
    const matched = toFirstMatch(wait, select(cell.events[page] ?? []).map(toEvent), toPageCache(GAP_KEY, page, cell));
    return matched !== undefined && matched.atEpochMs <= anchor + wait.timeoutMs!;
}

/** Each page and an origin whose track it receives. */
const TRACK_RECEIVERS = ROLES.flatMap((page) => ORIGINS.filter((origin) => origin !== page).map((origin) => [page, origin] as const));

describe('the recorded local run of relayed-gap-renewal on fast storage, the third sends\' receipts run out', () => {
    const cell = PACED.local1![GAP_KEY]!;

    it('reads the sender\'s third handle, failed with its receipt exhausted, as an end the cell accepts', async () => {
        const read = cell.handles.sender!['observe-acknowledged-3']!;

        expect(read.value).toEqual({ state: 'failed', failure: { kind: 'receipt-exhausted', cause: 'budget' } });
        expect(await readAssertionFailures('sender', 'observe-acknowledged-3', read)).toEqual([]);
    });

    it.each(TRACK_RECEIVERS)('has %s hand %s\'s third send to its application once it gave the second up', (page, origin) => {
        expect(isThirdHandedOver(cell, page, origin)).toBe(true);
    });

    it.each(TRACK_RECEIVERS)('fails %s when it never handed %s\'s third send to its application', (page, origin) => {
        expect(
            isThirdHandedOver(
                cell,
                page,
                origin,
                (events) => events.filter((event) => event.data.kind !== 'dispatch-decision' || event.data.disposition !== 'port-returned')
            )
        ).toBe(false);
    });

    it.each(TRACK_RECEIVERS)('fails %s when it handed %s\'s third send over before it gave the second up', (page, origin) => {
        const gaveUp = cell.anchors[`${page}-gave-up-2-${origin}`]!;
        const early = { ...cell, anchors: { ...cell.anchors, [`${page}-gave-up-2-${origin}`]: Number.MAX_SAFE_INTEGER } };

        expect(gaveUp).toBeLessThan(Number.MAX_SAFE_INTEGER);
        expect(isThirdHandedOver(early, page, origin)).toBe(false);
    });
});

/**
 * The given-up second's handle at an origin's read right after its `refused-2`, which the recordings did not take: their
 * reads waited for `failed`. A handle wait also ends at any terminal state, so a recorded read that ran out ended with
 * the handle open, `acknowledged` included; one that ended returned the handle's end.
 */
const OPEN_STATES = ['submitted', 'accepted', 'queued', 'transport-accepted'] as const;

function toSecondReads(read: RecordedHandleRead): readonly RecordedHandleRead[] {
    return read.status === 'ok' ? [read] : OPEN_STATES.map((state) => ({ ...read, value: { state } }));
}

describe.each(
    [
        { run: 'exposure49818962378', origins: ['sender', 'receiver'] },
        { run: 'rtc49818962378', origins: ['sender', 'receiver'] },
        { run: 'exposure49867042089', origins: ['sender', 'receiver'] },
        { run: 'rtc49867042089', origins: ['sender', 'receiver'] }
    ] as const
)('the recorded hosted run $run of relayed-gap-renewal on slow storage', ({ run, origins }) => {
    const cell = PACED[run]![GAP_KEY]!;

    it.each(origins)('has %s read a receiver\'s refusal of its released second within its budget and its handle not acknowledged', async (origin) => {
        const reads = toSecondReads(cell.handles[origin]!['observe-failed-2']!);

        expect(computeReadDeadline(cell, origin, 'receipts-2')).toBeGreaterThan(cell.anchors[`${origin}-release-message-2-rtc`]!);
        for (const read of reads) {
            expect(await readAssertionFailures(origin, 'receipts-2', read), JSON.stringify(read.value)).toEqual([]);
        }
    });

    it.each(origins)('fails %s when its given-up second\'s handle reads acknowledged', async (origin) => {
        const read = { ...cell.handles[origin]!['observe-failed-2']!, value: { state: 'acknowledged' } };

        expect(await readAssertionFailures(origin, 'receipts-2', read)).toEqual([`${GAP_PREFIX}-${origin}-assert-unconfirmed-2`]);
    });
});

describe('the recorded hosted run exposure49867042089 of relayed-gap-renewal, at its sender', () => {
    it('ran out the wait for the given-up second\'s receipt to run out, 30 s after its refusal, which the read no longer takes', () => {
        const cell = PACED.exposure49867042089![GAP_KEY]!;
        const read = cell.handles.sender!['observe-failed-2']!;

        expect(read.status).toBe('failed');
        expect(read.endedAtEpochMs - read.startedAtEpochMs).toBeGreaterThanOrEqual(30_000);
        expect(toRecipes(GAP_KEY).sender.commands.map((command) => command.commandId)).not.toContain(`${GAP_PREFIX}-sender-observe-failed-2`);
    });
});
