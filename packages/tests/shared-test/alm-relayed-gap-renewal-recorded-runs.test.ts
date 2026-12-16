import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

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
function toPageCache(key: string, page: AlmConformanceRole, cell: RecordedCell): Record<string, RallarBlackBoxTestResult> {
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
        const results = new Map(recipe.commands.map((command) => [
            command.commandId!,
            command.commandId === record.commandId ? record : toResult(command.commandId!, {})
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
