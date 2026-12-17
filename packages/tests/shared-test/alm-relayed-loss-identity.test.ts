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
const NO_LOSS = `${KEY}: no relay's release read more rewrites than its arm, so no relay lost a forward.`;

/**
 * One origin's track of `relayed-loss-repair` in a hosted job: the cue peer ids, the track's message ids, the origin's
 * reads of the lost sends' handles, the commands that failed, each page's arm and release counts of its loss for the
 * track (`null` where the cancelled page never read its release), the events the records read on each page, and each
 * receiver's arrivals of the track by sequence. The relay loss of a page that never read its release is its far
 * receiver's `missing-proof` refusal of a forward from it.
 */
interface RecordedTrack {
    readonly origin: AlmConformanceRole;
    readonly peers: Readonly<Record<string, string>>;
    readonly msgIds: readonly string[];
    readonly results: Readonly<Record<string, { readonly status: string; readonly value: ApiJsonObject; }>>;
    readonly failed: readonly (readonly [string, number])[];
    readonly losses: Readonly<Record<string, { readonly arm: number; readonly release: number | null; }>>;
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
    run: TrackRun
): object {
    if (record.kind !== 'parallel') {
        throw new Error(`${record.commandId} is no record.`);
    }
    const cache = Object.fromEntries(run.msgIds.map((msgId, index) => {
        const commandId = `${PREFIX}-${run.origin}-send-${index + 1}`;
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

/** What each page's run of one origin's track gives the assessment. */
interface TrackRun {
    readonly origin: AlmConformanceRole;
    readonly msgIds: readonly string[];
    /** Each lost send's handle, by sequence. */
    readonly handles: Readonly<Record<number, object>>;
    /** Each page's rewrite counts at the arm and at the release of its loss for this track. */
    readonly losses: Readonly<Record<string, { readonly arm: number; readonly release: number; }>>;
    readonly events: Readonly<Record<string, readonly RecordedEvent[]>>;
    readonly arrivals: Readonly<Record<string, readonly number[]>>;
}

/** The values every page's commands read for one track. */
function toTrackValues(run: TrackRun, role: AlmConformanceRole, recipe: RallarBlackBoxTestRecipe): readonly [string, object][] {
    const id = (name: string) => `${PREFIX}-${role}-${name}`;
    const loss = run.losses[role] ?? { arm: 0, release: 0 };
    const [arm, release] = role === run.origin ? ['origin-loss', 'origin-loss-release'] : [`relay-loss-${run.origin}`, `relay-loss-${run.origin}-release`];
    const acted = (rewrite: number) => ({ acted: { rewrite } });
    if (role === run.origin) {
        return [
            ...run.msgIds.map((msgId, index): [string, object] => [id(`send-${index + 1}`), { msgId }]),
            ...Object.entries(run.handles).map(([seq, value]): [string, object] => [id(`observe-acknowledged-${seq}`), value]),
            [id(arm), acted(loss.arm)],
            [id(release), acted(loss.release)],
            [id('lost-record'), toRecordValue(toCommand(recipe, role, 'lost-record'), run.events[role] ?? [], run)]
        ];
    }
    return [
        [id(arm), acted(loss.arm)],
        [id(release), acted(loss.release)],
        [id(`skip-record-${run.origin}`), toRecordValue(toCommand(recipe, role, `skip-record-${run.origin}`), run.events[role] ?? [], run)]
    ];
}

/** Every page's recorded run of the given tracks; the pin names those tracks alone. */
function toParticipants(runs: readonly TrackRun[]): readonly RecordedAlmConformanceParticipant[] {
    const recipes = toRecipes();
    const origins = runs.map((run) => run.origin);
    return ROLES.map((role) => {
        const recipe = role === 'sender' ? toTrackRecipe(recipes.sender, origins) : recipes[role];
        const arrivals = runs.flatMap((run) => (run.arrivals[role] ?? []).map((seq) => ({ msgId: run.msgIds[seq - 1] })));
        const values = new Map<string, object>([
            ...runs.flatMap((run) => toTrackValues(run, role, recipes[role])),
            [`${PREFIX}-${role}-received-${role === 'recipient-b' ? 13 : 7}`, { received: arrivals }]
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

function toTrackRecipe(sender: RallarBlackBoxTestRecipe, origins: readonly AlmConformanceRole[]): RallarBlackBoxTestRecipe {
    const pin = sender.metadata?.almRelayedLoss as { readonly tracks: readonly { readonly origin: AlmConformanceRole; }[]; };
    return { ...sender, metadata: { ...sender.metadata, almRelayedLoss: { tracks: pin.tracks.filter((track) => origins.includes(track.origin)) } } };
}

function assess(...runs: readonly TrackRun[]): readonly string[] {
    const participants = toParticipants(runs);
    return assessAlmRelayedLoss({ sender: participants[0]!, participants });
}

const MSG_IDS = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'];

function toEvent(atEpochMs: number, topic: string, data: ApiJsonObject): RecordedEvent {
    return { atEpochMs, topic, data };
}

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

/** Both losses repaired: the receiver, relaying, lost recipient-b's forward of the fifth, which the origin repaired. */
const REPAIRED: TrackRun = {
    origin: 'sender',
    msgIds: MSG_IDS,
    handles: { 3: { state: 'acknowledged' }, 5: { state: 'acknowledged' } },
    losses: { sender: { arm: 0, release: 1 }, receiver: { arm: 0, release: 1 }, 'recipient-b': { arm: 0, release: 0 } },
    events: { sender: [toRepair(5, 'm3'), toRepair(11, 'm5')] },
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
    it('names, for each origin\'s track, its sends, both losses\' arms and releases, the lost sends\' handles and every page\'s records', () => {
        const id = (role: string, name: string) => `${PREFIX}-${role}-${name}`;
        expect(toRecipes().sender.metadata?.almRelayedLoss).toEqual({
            tracks: [['sender', 'receiver', 'recipient-b'], ['receiver', 'sender', 'recipient-b']].map(([origin, ...hops]) => ({
                origin,
                sends: [1, 2, 3, 4, 5, 6].map((seq) => id(origin!, `send-${seq}`)),
                originLoss: { seq: 3, arm: id(origin!, 'origin-loss'), release: id(origin!, 'origin-loss-release') },
                relayLoss: {
                    seq: 5,
                    losses: hops.map((role) => ({ role, arm: id(role, `relay-loss-${origin}`), release: id(role, `relay-loss-${origin}-release`) }))
                },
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
        ['acknowledged', { state: 'acknowledged' }],
        ['failed with its receipt exhausted', { state: 'failed', failure: { kind: 'receipt-exhausted' } }]
    ])('records, without judging it, which end the relayed loss took: repaired, its handle %s', (_name, handle) => {
        expect(assess({ ...REPAIRED, handles: { ...REPAIRED.handles, 5: handle } })).toEqual([]);
    });

    it.each([
        ['failed with its receipt exhausted', { state: 'failed', failure: { kind: 'receipt-exhausted' } }],
        ['expired', { state: 'expired', failure: { kind: 'expired' } }]
    ])('records, without judging it, which end the relayed loss took: given up and told, its handle %s', (_name, handle) => {
        expect(assess({ ...GIVEN_UP, handles: { ...GIVEN_UP.handles, 5: handle } })).toEqual([]);
    });

    // a: a relay really lost a forward in some track.
    it('fails when no relay\'s loss rewrote a frame, though the origin lost its own', () => {
        expect(assess({ ...REPAIRED, losses: { ...REPAIRED.losses, receiver: { arm: 0, release: 0 } } })).toEqual([NO_LOSS]);
    });

    it('fails when a relay\'s release reads only a rewrite its arm already read, from an earlier loss under the same id', () => {
        expect(assess({ ...REPAIRED, losses: { ...REPAIRED.losses, receiver: { arm: 1, release: 1 } } })).toEqual([NO_LOSS]);
    });

    // b: each send delivered once or given up and told, never both, never neither.
    it('fails when a receiver neither delivered the lost send nor was told it gave it up', () => {
        expect(assess({ ...GIVEN_UP, events: { ...GIVEN_UP.events, 'recipient-b': toSkip(5).slice(0, 1) } }))
            .toEqual([`${KEY} sender's track: recipient-b delivered send 5 0 times and was not told it was given up.`]);
    });

    it('fails when a receiver delivered the lost send and was told it gave it up', () => {
        expect(assess({ ...GIVEN_UP, arrivals: REPAIRED.arrivals }))
            .toEqual([`${KEY} sender's track: recipient-b delivered send 5 1 times and was told it was given up.`]);
    });

    it.each([
        ['missing a send', [1, 2, 3, 5, 6], 4, 0],
        ['twice', [1, 2, 3, 4, 4, 5, 6], 4, 2]
    ])('fails when a receiver received the other sends %s', (_name, arrivals, seq, times) => {
        expect(assess({ ...REPAIRED, arrivals: { ...REPAIRED.arrivals, receiver: arrivals } }))
            .toEqual([`${KEY} sender's track: receiver delivered send ${seq} ${times} times and was not told it was given up.`]);
    });

    // c: in order.
    it('fails when a receiver delivered the sends out of order', () => {
        expect(assess({ ...REPAIRED, arrivals: { ...REPAIRED.arrivals, receiver: [1, 2, 4, 3, 5, 6] } }))
            .toEqual([`${KEY} sender's track: receiver delivered sends [1, 2, 4, 3, 5, 6], not in order.`]);
    });

    // d: the last send reached every receiver.
    it('fails when a receiver did not deliver the last send', () => {
        expect(assess({ ...REPAIRED, arrivals: { ...REPAIRED.arrivals, receiver: [1, 2, 3, 4, 5] } })).toEqual([
            `${KEY} sender's track: receiver delivered send 6 0 times and was not told it was given up.`,
            `${KEY} sender's track: receiver did not deliver the last send.`
        ]);
    });

    // e: a given-up send's handle never reads acknowledged.
    it('fails when a receiver gave the lost send up and the origin\'s handle still read acknowledged', () => {
        expect(assess({ ...GIVEN_UP, handles: REPAIRED.handles }))
            .toEqual([`${KEY} sender's track: send 5's handle read acknowledged after a receiver gave it up.`]);
    });

    // f: the origin stored a repair of each send really lost.
    it.each([
        ['the relayed loss', [toRepair(5, 'm3')], 5],
        ['its own loss', [toRepair(11, 'm5')], 3]
    ])('fails when the origin stored no repair of %s', (_name, events, seq) => {
        expect(assess({ ...REPAIRED, events: { sender: events } }))
            .toEqual([`${KEY} sender's track: lost send ${seq}: the origin stored no repair of it.`]);
    });

    it('asks no repair of a send no loss took', () => {
        expect(assess({ ...REPAIRED, losses: { ...REPAIRED.losses, sender: { arm: 1, release: 1 } }, events: { sender: [toRepair(11, 'm5')] } }))
            .toEqual([]);
    });
});

/** A recorded track: a page that never read its release lost its forward when its far receiver refused one from it. */
function toRecordedRun(track: RecordedTrack, change: (run: TrackRun) => TrackRun = (run) => run): TrackRun {
    const refusedFrom = (role: string) =>
        Object.values(track.events).some((events) =>
            events.some((event) =>
                event.data.kind === 'admission-outcome' && event.data.msgId === track.msgIds[4] &&
                event.data.fromPeerId === track.peers[role]
            )
        );
    const losses = Object.fromEntries(
        Object.entries(track.losses).map(([role, loss]) => [
            role,
            { arm: loss.arm, release: loss.release ?? loss.arm + (refusedFrom(role) ? 1 : 0) }
        ])
    );
    const handle = (seq: number) => track.results[`${track.origin}-observe-acknowledged-${seq}`]!.value;
    return change({
        origin: track.origin,
        msgIds: track.msgIds,
        handles: { 3: handle(3), 5: handle(5) },
        losses,
        events: track.events,
        arrivals: track.arrivals
    });
}

describe('the recorded rtc-with-ws-fallback job of run 49943124345 at 97d4c695dd', () => {
    const sender = RECORDED.fallbackSender49943124345!;
    const receiver = RECORDED.fallbackReceiver49943124345!;

    it('passes: no loss took the fifth in the receiver\'s track, though the sender\'s count there already read the loss it took in its own', () => {
        expect(sender.losses.receiver).toEqual({ arm: 0, release: 1 });
        expect(receiver.losses.sender).toEqual({ arm: 1, release: 1 });
        expect(receiver.arrivals).toEqual({ sender: [1, 2, 3, 4, 5, 6], 'recipient-b': [1, 2, 3, 4, 5, 6] });
        expect(assess(toRecordedRun(sender), toRecordedRun(receiver))).toEqual([]);
    });

    it('fails when the receiver\'s own loss of the third took no frame and so no repair is owed, yet a relay\'s did not either', () => {
        expect(assess(toRecordedRun(receiver))).toEqual([NO_LOSS]);
    });
});

describe('the recorded rtc job of run 49867042089 at f65d490874, sender\'s track', () => {
    const track = RECORDED.rtc49867042089!;

    it('passes: the relay lost the fifth, the origin repaired it, and the far receiver gave it up and was told', () => {
        expect(track.failed).toEqual([['sender-assert-lost-5-repaired-before-a-receiver-gave-it-up', expect.any(Number)]]);
        expect(track.arrivals.receiver).toEqual([1, 2, 3, 4, 6]);
        expect(assess(toRecordedRun(track))).toEqual([]);
    });

    it('fails without the relay\'s loss', () => {
        const losses = { sender: track.losses.sender!, receiver: { arm: 0, release: 0 }, 'recipient-b': { arm: 0, release: 0 } };
        expect(assess(toRecordedRun(track, (run) => ({ ...run, losses })))).toEqual([NO_LOSS]);
    });

    it('fails when no repair is stored', () => {
        const events = { ...track.events, sender: track.events.sender!.filter((event) => event.data.kind !== 'commit-phases') };
        expect(assess(toRecordedRun(track, (run) => ({ ...run, events })))).toEqual([
            `${KEY} sender's track: lost send 3: the origin stored no repair of it.`,
            `${KEY} sender's track: lost send 5: the origin stored no repair of it.`
        ]);
    });
});

/**
 * The origin's repair of a really lost send is the one demand a correct run can miss: on the slow exposure runner of
 * run 49867042089 the origin admitted the relayed gap request 13.1 s after the lost send and stored no repair before
 * the send's 30 s lifetime ended, its repair claim running only at page teardown.
 */
describe('the recorded exposure job of run 49867042089 at f65d490874, sender\'s track', () => {
    const track = RECORDED.exposure49867042089!;

    it('fails only for the repair of the fifth, which the slow origin never stored', () => {
        expect(track.results['sender-observe-acknowledged-5']!.value).toEqual({ state: 'expired', failure: { kind: 'expired' } });
        expect(assess(toRecordedRun(track))).toEqual([`${KEY} sender's track: lost send 5: the origin stored no repair of it.`]);
    });
});

describe('the recorded exposure job at ef1bd616b1, sender\'s track', () => {
    const track = RECORDED.exposureEf1bd616b1!;

    it('passes: the origin repaired the fifth and both receivers delivered it', () => {
        expect(track.arrivals).toEqual({ receiver: [1, 2, 3, 4, 5, 6], 'recipient-b': [1, 2, 3, 4, 5, 6] });
        expect(assess(toRecordedRun(track))).toEqual([]);
    });
});
