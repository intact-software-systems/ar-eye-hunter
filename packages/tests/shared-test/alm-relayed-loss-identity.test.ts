import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import type { AlmConformanceRole } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import { createAlmConformanceRecipes } from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import type { RecordedAlmConformanceParticipant } from '@shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-conformance-identity.ts';
import { assessAlmRelayedLoss } from '@shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-relayed-loss.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestEvent,
    RallarBlackBoxTestRecipe,
    RallarBlackBoxTestResult
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { resolveWaitMatchResultReferences } from '@shared-test/rallar-bb-test/wait/resolve-wait-match-result-references.ts';
import { resolveLatestWaitEvent } from '@shared-test/rallar-bb-test/wait/wait-event-match.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';

import { toConformanceInput } from './alm-conformance-test-input.ts';

const KEY = 'relayed-loss-repair';
const PREFIX = `alm-rtc-${KEY}`;
const ROLES: readonly AlmConformanceRole[] = ['sender', 'receiver', 'recipient-b'];
const NO_LOSS = `${KEY}: no page's armed loss rewrote a frame, so no relay lost a forward.`;

/**
 * The sender's track of `relayed-loss-repair` in the two hosted jobs of run 49867042089 at f65d490874, which failed at
 * the sender's read of its fifth handle: in `rtc` the far receiver gave the fifth up before the repair reached it and
 * the handle's receipt ran out; in `exposure` the origin admitted the far receiver's first gap request 8.4 s after it
 * was sent and the send's lifetime ended before its repair was stored. Each keeps the cue peer ids, the track's message
 * ids, the sender's recorded results, the events the new records read on each page, each receiver's arrivals of the
 * track by sequence, and each relay's loss as the far receiver's `missing-proof` refusal of a forward from it, which
 * stands for the release the cancelled pages never read.
 */
interface RecordedTrack {
    readonly peers: Readonly<Record<string, string>>;
    readonly msgIds: readonly string[];
    readonly results: Readonly<Record<string, { readonly status: string; readonly value: ApiJsonObject; }>>;
    readonly failed: readonly (readonly [string, number])[];
    readonly events: Readonly<Record<string, readonly RecordedEvent[]>>;
    readonly arrivals: Readonly<Record<string, readonly number[]>>;
}

interface RecordedEvent {
    readonly atEpochMs: number;
    readonly topic: string;
    readonly data: ApiJsonObject;
}

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const RECORDED: Readonly<Record<string, RecordedTrack>> = JSON.parse(
    readFileSync(path.join(repoRoot, 'packages/tests/shared-test/fixtures/rallar-bb-test/alm-relayed-loss-repair-recorded-runs.json'), 'utf8')
);

function toRecipes(): Readonly<Record<AlmConformanceRole, RallarBlackBoxTestRecipe>> {
    const scenario = createAlmConformanceRecipes({ ...toConformanceInput('rtc'), trackBreakListener: 'record' })
        .find((candidate) => candidate.scenarioKey === KEY);
    if (scenario?.recipientB === undefined) {
        throw new Error(`The generated ${KEY} scenario must declare recipient-b.`);
    }
    return { sender: scenario.sender, receiver: scenario.receiver, 'recipient-b': scenario.recipientB } as Readonly<
        Record<AlmConformanceRole, RallarBlackBoxTestRecipe>
    >;
}

function toResult(commandId: string, value: object): RallarBlackBoxTestResult {
    return { commandId, kind: 'wait', ok: true, status: 'ok', value, startedAtEpochMs: 1, endedAtEpochMs: 2, durationMs: 1 };
}

function toCommand(recipe: RallarBlackBoxTestRecipe, role: AlmConformanceRole, name: string): RallarBlackBoxTestCommand {
    const command = recipe.commands.find((candidate) => candidate.commandId === `${PREFIX}-${role}-${name}`);
    if (command === undefined) {
        throw new Error(`${recipe.recipeId} has no ${name}.`);
    }
    return command;
}

/**
 * The value a page's record reads over `events`: each group's wait matched the first event it accepts, in the order the
 * page stated them, with its references to the origin's sends resolved.
 */
function toRecordValue(
    record: RallarBlackBoxTestCommand,
    events: readonly RecordedEvent[],
    msgIds: readonly string[]
): object {
    if (record.kind !== 'parallel') {
        throw new Error(`${record.commandId} is no record.`);
    }
    const cache = Object.fromEntries(msgIds.map((msgId, index) => {
        const commandId = `${PREFIX}-sender-send-${index + 1}`;
        return [commandId, toResult(commandId, { msgId })];
    }));
    const recorded: readonly RallarBlackBoxTestEvent[] = events.map((event, index) => ({
        eventId: `event-${index}`,
        kind: 'diagnostic',
        topic: event.topic,
        atEpochMs: event.atEpochMs,
        payload: { data: event.data }
    }));
    return {
        groups: record.groups.map((group) => ({
            groupId: group.groupId,
            results: group.commands.map((command) => {
                if (command.kind !== 'wait') {
                    throw new Error(`${command.commandId} is no wait.`);
                }
                const match = resolveWaitMatchResultReferences(command.match, cache).fold(() => undefined, (resolved) => resolved);
                const event = match === undefined
                    ? undefined
                    : recorded.find((candidate) => resolveLatestWaitEvent([candidate], match) !== undefined);
                return {
                    originalCommandId: command.commandId,
                    result: { value: event === undefined ? { matched: false } : { matched: true, event } }
                };
            })
        }))
    };
}

/** What each page's run of the sender's track gives the assessment. */
interface TrackRun {
    readonly msgIds: readonly string[];
    /** Each lost send's handle, by sequence. */
    readonly handles: Readonly<Record<number, object>>;
    readonly originLost: boolean;
    /** The pages whose forward of the fifth was lost. */
    readonly relays: readonly AlmConformanceRole[];
    readonly events: Readonly<Record<string, readonly RecordedEvent[]>>;
    readonly arrivals: Readonly<Record<string, readonly number[]>>;
}

/** Every page's recorded run of the sender's track; the pin names the sender's track alone. */
function toParticipants(run: TrackRun): readonly RecordedAlmConformanceParticipant[] {
    const recipes = toRecipes();
    return ROLES.map((role) => {
        const recipe = role === 'sender' ? toSenderTrackRecipe(recipes.sender) : recipes[role];
        const values = new Map<string, object>([
            ...run.msgIds.map((msgId, index): [string, object] => [`${PREFIX}-sender-send-${index + 1}`, { msgId }]),
            ...Object.entries(run.handles).map(([seq, value]): [string, object] => [`${PREFIX}-sender-observe-acknowledged-${seq}`, value]),
            [`${PREFIX}-sender-origin-loss-release`, { acted: { rewrite: run.originLost ? 1 : 0 } }],
            [`${PREFIX}-${role}-relay-loss-sender-release`, { acted: { rewrite: run.relays.includes(role) ? 1 : 0 } }],
            [`${PREFIX}-sender-lost-record`, toRecordValue(toCommand(recipes.sender, 'sender', 'lost-record'), run.events.sender ?? [], run.msgIds)],
            ...(role === 'sender' ? [] : [
                [`${PREFIX}-${role}-skip-record-sender`, toRecordValue(toCommand(recipe, role, 'skip-record-sender'), run.events[role] ?? [], run.msgIds)] as [
                    string,
                    object
                ],
                [`${PREFIX}-${role}-received-${role === 'recipient-b' ? 13 : 7}`, {
                    received: (run.arrivals[role] ?? []).map((seq) => ({ msgId: run.msgIds[seq - 1] }))
                }] as [string, object]
            ])
        ]);
        return {
            participant: { role, agentId: role, commandId: `${role}-root`, recipe, result: undefined },
            results: new Map(recipe.commands.map((command): [string, RallarBlackBoxTestResult] => [
                command.commandId!,
                toResult(command.commandId!, values.get(command.commandId!) ?? {})
            ]))
        };
    });
}

function toSenderTrackRecipe(sender: RallarBlackBoxTestRecipe): RallarBlackBoxTestRecipe {
    const pin = sender.metadata?.almRelayedLoss as { readonly tracks: readonly { readonly origin: string; }[]; };
    return { ...sender, metadata: { ...sender.metadata, almRelayedLoss: { tracks: pin.tracks.filter((track) => track.origin === 'sender') } } };
}

function assess(run: TrackRun): readonly string[] {
    const participants = toParticipants(run);
    return assessAlmRelayedLoss({ sender: participants[0]!, participants });
}

const MSG_IDS = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'];
const RECEIVER = 'session-receiver';
const RELAY = 'session-relay';

function toEvent(atEpochMs: number, topic: string, data: ApiJsonObject): RecordedEvent {
    return { atEpochMs, topic, data };
}

const REQUEST = toEvent(10, 'rallar.browser.alm.outbound_diagnostics', {
    kind: 'control-admission',
    targetMsgId: 'm6',
    outcome: 'committed',
    nackReason: 'gap',
    nackLogicalRecipientPeerId: RECEIVER,
    nackFromPeerId: RELAY
});
const toRepair = (atEpochMs: number, msgId: string) =>
    toEvent(atEpochMs, 'rallar.browser.alm.outbound_diagnostics', { kind: 'commit-phases', msgId, origin: 'repair', commitOutcome: 'committed' });
const toSkip = (seq: number): readonly RecordedEvent[] => [
    toEvent(20, 'rallar.browser.alm.inbound_diagnostics', {
        kind: 'ordering-skip',
        trackKey: `${PREFIX}:sender:session-sender:0`,
        fromSeq: seq,
        throughSeq: seq,
        reason: 'gave-up'
    }),
    toEvent(20, 'rallar.browser.alm.storage', {
        kind: 'ordering-track-break-reported',
        trackBreak: { kind: 'skipped', orderingKey: `${PREFIX}:sender`, fromSeq: seq, throughSeq: seq, reason: 'gave-up' }
    })
];

/** Both losses repaired: the relay lost recipient-b's forward of the fifth, which the origin then repaired. */
const REPAIRED: TrackRun = {
    msgIds: MSG_IDS,
    handles: { 3: { state: 'acknowledged' }, 5: { state: 'acknowledged' } },
    originLost: true,
    relays: ['receiver'],
    events: { sender: [toRepair(5, 'm3'), REQUEST, toRepair(11, 'm5')] },
    arrivals: { receiver: [1, 2, 3, 4, 5, 6], 'recipient-b': [1, 2, 3, 4, 5, 6] }
};
/** The far receiver gave the fifth up before the repair reached it. */
const GIVEN_UP: TrackRun = {
    ...REPAIRED,
    handles: { ...REPAIRED.handles, 5: { state: 'failed', failure: { kind: 'receipt-exhausted' } } },
    events: { ...REPAIRED.events, 'recipient-b': toSkip(5) },
    arrivals: { ...REPAIRED.arrivals, 'recipient-b': [1, 2, 3, 4, 6] }
};

describe('the relayed loss of relayed-loss-repair', () => {
    it('names, for each origin\'s track, its sends, both losses, the lost sends\' handles and every page\'s records', () => {
        const id = (role: string, name: string) => `${PREFIX}-${role}-${name}`;
        expect(toRecipes().sender.metadata?.almRelayedLoss).toEqual({
            tracks: [['sender', 'receiver', 'recipient-b'], ['receiver', 'sender', 'recipient-b']].map(([origin, ...hops]) => ({
                origin,
                sends: [1, 2, 3, 4, 5, 6].map((seq) => id(origin!, `send-${seq}`)),
                originLoss: { seq: 3, release: id(origin!, 'origin-loss-release') },
                relayLoss: { seq: 5, releases: hops.map((role) => ({ role, commandId: id(role, `relay-loss-${origin}-release`) })) },
                handles: [3, 5].map((seq) => ({ seq, commandId: id(origin!, `observe-acknowledged-${seq}`) })),
                record: id(origin!, 'lost-record'),
                receivers: hops.map((role) => ({
                    role,
                    received: id(role, `received-${role === 'recipient-b' ? 13 : 7}`),
                    record: id(role, `skip-record-${origin}`)
                }))
            }))
        });
    });

    it('passes a track whose two losses were both repaired', () => {
        expect(assess(REPAIRED)).toEqual([]);
    });

    it.each([
        ['failed with its receipt exhausted', { state: 'failed', failure: { kind: 'receipt-exhausted' } }],
        ['expired', { state: 'expired', failure: { kind: 'expired' } }]
    ])('passes a track whose far receiver gave the relayed loss up and was told, its handle %s', (_name, handle) => {
        expect(assess({ ...GIVEN_UP, handles: { ...GIVEN_UP.handles, 5: handle } })).toEqual([]);
    });

    it('fails when no relay\'s loss rewrote a frame, though the origin lost its own', () => {
        expect(assess({ ...REPAIRED, relays: [] })).toEqual([NO_LOSS]);
    });

    // The origin's own retry may store the repair before the relayed request is admitted, or before any is sent.
    it.each([
        ['before it admitted the relayed gap request', [toRepair(5, 'm3'), toRepair(9, 'm5'), REQUEST]],
        ['with no gap request admitted', [toRepair(5, 'm3'), toRepair(9, 'm5')]]
    ])('passes when the origin stored the relayed loss\'s repair %s', (_name, events) => {
        expect(assess({ ...REPAIRED, events: { sender: events } })).toEqual([]);
    });

    it('fails when the origin stored no repair of the relayed loss', () => {
        expect(assess({ ...REPAIRED, events: { sender: [toRepair(5, 'm3'), REQUEST] } }))
            .toEqual([`${KEY} sender's track: lost send 5: the origin stored no repair of it.`]);
    });

    it('fails when the origin stored no repair of its own loss', () => {
        expect(assess({ ...REPAIRED, events: { sender: [REQUEST, toRepair(11, 'm5')] } }))
            .toEqual([`${KEY} sender's track: lost send 3: the origin stored no repair of it.`]);
    });

    it('fails when the gap request for the relayed loss came straight from its receiver', () => {
        const direct = toEvent(10, REQUEST.topic, { ...REQUEST.data, nackFromPeerId: RECEIVER });
        expect(assess({ ...REPAIRED, events: { sender: [toRepair(5, 'm3'), direct, toRepair(11, 'm5')] } }))
            .toEqual([`${KEY} sender's track: lost send 5: the gap request the origin admitted came from its receiver, not through a relay.`]);
    });

    it('fails when a receiver neither delivered the lost send nor was told it gave it up', () => {
        expect(assess({ ...GIVEN_UP, events: { ...GIVEN_UP.events, 'recipient-b': toSkip(5).slice(0, 1) } })).toEqual([
            `${KEY} sender's track: lost send 5: recipient-b neither delivered it nor gave it up and was told.`,
            `${KEY} sender's track: recipient-b received sends [1, 2, 3, 4, 6], not [1, 2, 3, 4, 5, 6] once each in order.`
        ]);
    });

    it('fails when a receiver gave the lost send up and the origin\'s handle still read acknowledged', () => {
        expect(assess({ ...GIVEN_UP, handles: REPAIRED.handles }))
            .toEqual([`${KEY} sender's track: lost send 5: the origin's handle read acknowledged after a receiver gave it up.`]);
    });

    it.each([
        ['missing a send', [1, 2, 3, 5, 6], '[1, 2, 3, 5, 6]'],
        ['twice', [1, 2, 3, 4, 4, 5, 6], '[1, 2, 3, 4, 4, 5, 6]'],
        ['out of order', [1, 2, 4, 3, 5, 6], '[1, 2, 4, 3, 5, 6]']
    ])('fails when a receiver received the other sends %s', (_name, arrivals, read) => {
        expect(assess({ ...REPAIRED, arrivals: { ...REPAIRED.arrivals, receiver: arrivals } }))
            .toEqual([`${KEY} sender's track: receiver received sends ${read}, not [1, 2, 3, 4, 5, 6] once each in order.`]);
    });
});

/** The recorded track with each relay's loss read from the far receiver's refusal of a forward from it. */
function toRecordedRun(track: RecordedTrack, change: (run: TrackRun) => TrackRun = (run) => run): TrackRun {
    const relayOf = (peerId: string) => ROLES.find((role) => track.peers[role] === peerId)!;
    const relays = Object.values(track.events).flatMap((events) =>
        events.flatMap((event) =>
            event.data.kind === 'admission-outcome' && event.data.msgId === track.msgIds[4] ? [relayOf(String(event.data.fromPeerId))] : []
        )
    );
    return change({
        msgIds: track.msgIds,
        handles: { 3: track.results['sender-observe-acknowledged-3']!.value, 5: track.results['sender-observe-acknowledged-5']!.value },
        originLost: (track.results['sender-origin-loss-release']!.value.acted as ApiJsonObject).rewrite === 1,
        relays,
        events: track.events,
        arrivals: track.arrivals
    });
}

describe('the recorded rtc job of run 49867042089, sender\'s track', () => {
    const track = RECORDED.rtc49867042089!;

    it('failed the old read, which required the repair to beat the far receiver\'s give-up', () => {
        expect(track.failed).toEqual([['sender-assert-lost-5-repaired-before-a-receiver-gave-it-up', expect.any(Number)]]);
        expect(toRecipes().sender.commands.map((command) => command.commandId))
            .not.toContain(`${PREFIX}-sender-assert-lost-5-repaired-before-a-receiver-gave-it-up`);
    });

    it('passes: the relay lost the fifth, the origin repaired it after the relayed request, and the far receiver gave it up', () => {
        expect(toRecordedRun(track).relays).toEqual(['recipient-b']);
        expect(track.arrivals.receiver).toEqual([1, 2, 3, 4, 6]);
        expect(assess(toRecordedRun(track))).toEqual([]);
    });

    it('fails without the relay\'s loss', () => {
        expect(assess(toRecordedRun(track, (run) => ({ ...run, relays: [] })))).toEqual([
            NO_LOSS,
            `${KEY} sender's track: receiver received sends [1, 2, 3, 4, 6], not [1, 2, 3, 4, 5, 6] once each in order.`
        ]);
    });

    it('fails when no repair is stored', () => {
        const events = { ...track.events, sender: track.events.sender!.filter((event) => event.data.kind !== 'commit-phases') };
        expect(assess(toRecordedRun(track, (run) => ({ ...run, events })))).toEqual([
            `${KEY} sender's track: lost send 3: the origin stored no repair of it.`,
            `${KEY} sender's track: lost send 5: the origin stored no repair of it.`
        ]);
    });

    it('fails when the far receiver neither delivered the fifth nor gave it up', () => {
        const events = { ...track.events, receiver: track.events.receiver!.filter((event) => event.data.kind === 'admission-outcome') };
        expect(assess(toRecordedRun(track, (run) => ({ ...run, events })))).toEqual([
            `${KEY} sender's track: lost send 5: receiver neither delivered it nor gave it up and was told.`,
            `${KEY} sender's track: receiver received sends [1, 2, 3, 4, 6], not [1, 2, 3, 4, 5, 6] once each in order.`
        ]);
    });
});

describe('the recorded exposure job of run 49867042089, sender\'s track', () => {
    const track = RECORDED.exposure49867042089!;

    it('failed the old read on the fifth handle, which expired, and fails the new records: no repair of the fifth was stored', () => {
        expect(track.failed).toEqual([['sender-assert-reached-5', expect.any(Number)]]);
        expect(track.results['sender-observe-acknowledged-5']!.value).toEqual({ state: 'expired', failure: { kind: 'expired' } });
        expect(assess(toRecordedRun(track))).toEqual([`${KEY} sender's track: lost send 5: the origin stored no repair of it.`]);
    });
});

/**
 * The sender's track of `relayed-loss-repair` in the exposure job at ef1bd616b1 (1185-hosted-diagnosis-2.md), whose
 * after-run assessment failed: the origin's own retry stored the repair of the fifth 659 ms before it admitted the far
 * receiver's gap request through the relay, and both receivers delivered every send.
 */
describe('the recorded exposure job at ef1bd616b1, sender\'s track', () => {
    const track = RECORDED.exposureEf1bd616b1!;

    it('passes: the origin repaired the fifth before it admitted the relayed request, and both receivers delivered it', () => {
        const [repair, request] = track.events.sender!.filter((event) => event.data.msgId === track.msgIds[4] || event.data.targetMsgId === track.msgIds[5]);
        expect(request!.atEpochMs - repair!.atEpochMs).toBe(659);
        expect(track.arrivals).toEqual({ receiver: [1, 2, 3, 4, 5, 6], 'recipient-b': [1, 2, 3, 4, 5, 6] });
        expect(assess(toRecordedRun(track))).toEqual([]);
    });

    it('fails without a stored repair of the fifth', () => {
        const events = {
            ...track.events,
            sender: track.events.sender!.filter((event) => event.data.msgId !== track.msgIds[4])
        };
        expect(assess(toRecordedRun(track, (run) => ({ ...run, events }))))
            .toEqual([`${KEY} sender's track: lost send 5: the origin stored no repair of it.`]);
    });
});
