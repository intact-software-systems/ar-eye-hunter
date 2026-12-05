import { describe, expect, it } from 'vitest';

import type {
    RallarRoomMessageChannelDefinition,
    RallarTypedMessageChannel,
    RallarTypedMessageSendOptions,
    RallarTypedPayloadHandler
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { createRallarFacade, type RallarDirectorStatus, type RallarMessage } from '@shared-web/browser/rallar.ts';
import type { RallarRoomMember } from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import {
    createRallarGameEnvelope,
    createRallarGameMatch,
    createRallarGameSequenceTracker,
    resolveRallarGameTypeIds,
    type RallarGameEnvelope,
    type RallarGameEnvelopeKind,
    type RallarGameMatchHandle,
    type RallarGameRallarFacade
} from '@shared-web/game/mod.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import type { ALPublicationPolicy } from '@shared/al-contracts/publication/al-publication-policy.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { RallarValidationError } from '@shared/api/rallar-validation.ts';

import { createMessageDelivery, type MessageDeliveryFixture } from './messages/test-message-delivery.ts';
import { createGameRoomStateFixture } from './rallar-game-room-state-fixture.ts';

const PROTOCOL = 'test.game.v1';
const TOPIC_ID = 'game.topic';
const LIVE_TYPE_ID = 'game.topic.live.v1';
const ROOM_REF: GroupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const OTHER_ROOM_REF: GroupRef = { ...ROOM_REF, groupId: 'room-2' };
const LOCAL_SESSION_ID = 'peer-a';
const LOCAL_SESSION: AuthSession = {
    clientId: 'principal-of-peer-a',
    sessionId: LOCAL_SESSION_ID,
    username: LOCAL_SESSION_ID,
    accessToken: 'token',
    expiresAtEpochMs: Number.MAX_SAFE_INTEGER
};
const LIVE_PUBLICATION: ALPublicationPolicy = { cadenceMs: 100, retainNewest: 1, drain: { messages: 1, bytes: 65_536 } };

interface Frame {
    readonly tick: number;
}

type LiveEnvelope = RallarGameEnvelope<Frame>;

type LiveMatch = RallarGameMatchHandle<never, never, never, never, never, Frame>;

/** Who the page reads as the room's director; absent, the room appoints none. */
interface DirectorView {
    readonly sessionId: string;
    readonly epoch: number;
    readonly isFresh: boolean;
}

/** One send the match made on its live channel, and the delivery handle the fake channel answered it with. */
interface LiveSend {
    readonly envelope: LiveEnvelope;
    readonly options: RallarTypedMessageSendOptions<LiveEnvelope> | undefined;
    readonly delivery: MessageDeliveryFixture;
}

/** What the fake publication stage has stated about a send by the time `send` returns, if anything. */
type StageAnswer = 'staged' | 'superseded' | 'refused' | 'held';

interface LiveArrival {
    readonly carrier: ALDeliveryCarrier;
    readonly envelope: LiveEnvelope;
    /** The session the carrier says sent it; absent, the envelope's own sender. */
    readonly transportSenderId?: string;
    /** The room the message targets; absent, the match's room. */
    readonly targetRoomRef?: GroupRef;
}

/** One page's match over a facade whose room channel is this test's owned port. */
interface LivePage {
    readonly match: LiveMatch;
    /** Every live channel the match opened, in order. */
    readonly channels: readonly RallarRoomMessageChannelDefinition[];
    readonly sends: readonly LiveSend[];
    /** What reached the match's `onLive`. */
    readonly received: readonly LiveEnvelope[];
    /** How the fake publication stage answers the sends from now on. */
    answerSendsWith(answer: StageAnswer): void;
    deliver(arrival: LiveArrival): Promise<void>;
    /** The receive handlers the match's open channels hold. */
    handlerCount(): number;
}

interface LivePageInput {
    readonly director: DirectorView | undefined;
    readonly livePublication?: ALPublicationPolicy;
    readonly localRole?: RallarRoomMember['role'];
}

/** The fake room channel's records: what the match opened and sent, and the receive handlers it holds. */
interface LiveChannelPort {
    readonly channels: RallarRoomMessageChannelDefinition[];
    readonly sends: LiveSend[];
    /** Each takes an arrival as its carrier hands it over, whatever payload type its channel was opened for. */
    readonly handlers: Record<ALDeliveryCarrier, Set<(arrival: LiveArrival) => Promise<void>>>;
    stageAnswer: StageAnswer;
}

function createLivePage(input: LivePageInput): LivePage {
    const port: LiveChannelPort = { channels: [], sends: [], handlers: { rtc: new Set(), ws: new Set() }, stageAnswer: 'staged' };
    const received: LiveEnvelope[] = [];
    const match = createRallarGameMatch<never, never, never, never, never, Frame>({
        rallar: createLiveFacade(input, port),
        protocol: PROTOCOL,
        topicId: TOPIC_ID,
        roomRef: ROOM_REF,
        livePublication: input.livePublication,
        onLive: (envelope) => {
            received.push(envelope);
        }
    });
    return {
        match,
        channels: port.channels,
        sends: port.sends,
        received,
        answerSendsWith: (answer) => {
            port.stageAnswer = answer;
        },
        deliver: async (arrival) => {
            for (const handler of port.handlers[arrival.carrier]) {
                await handler(arrival);
            }
        },
        handlerCount: () => port.handlers.rtc.size + port.handlers.ws.size
    };
}

/** The room channel the match opens; what it sends is recorded as the wire carries it, as JSON. */
function openLiveChannel<T>(
    port: LiveChannelPort,
    definition: RallarRoomMessageChannelDefinition
): RallarTypedMessageChannel<T> {
    port.channels.push(definition);
    return {
        send: async (payload, options) => {
            const delivery = createMessageDelivery('rtc', undefined);
            port.sends.push({ envelope: toWireValue(payload), options: toWireValue(options), delivery });
            if (port.stageAnswer !== 'held') {
                settleLiveSend(delivery, port.stageAnswer);
            }
            return await Promise.resolve(delivery.handle);
        },
        sendRtc: () => Promise.reject(new Error('The match sends its live values through send().')),
        sendWs: () => Promise.reject(new Error('The match sends its live values through send().')),
        onRtc: (handler) => subscribe(port.handlers.rtc, toArrivalHandler(handler)),
        onWs: (handler) => subscribe(port.handlers.ws, toArrivalHandler(handler)),
        subscribe: () => {
            throw new Error('A members channel holds no election.');
        }
    };
}

function toArrivalHandler<T>(handler: RallarTypedPayloadHandler<T>): (arrival: LiveArrival) => Promise<void> {
    return async (arrival) => {
        const message = toLiveMessage<T>(arrival);
        await handler(message.payload, message);
    };
}

/** A value after a JSON round trip, which is how a send's payload and options leave the page. */
function toWireValue<T>(value: T): T {
    return JSON.parse(JSON.stringify(value ?? null)) as T;
}

function subscribe<T>(handlers: Set<T>, handler: T): () => void {
    handlers.add(handler);
    return () => handlers.delete(handler);
}

/** The match's view of the page: the room state and director this test fixes, and the live channel port above. */
function createLiveFacade(input: LivePageInput, port: LiveChannelPort): RallarGameRallarFacade {
    const base = createRallarFacade();
    const subscribeNone = () => () => {};
    const roomState = createGameRoomStateFixture(ROOM_REF, [
        toMember(LOCAL_SESSION_ID, input.localRole ?? 'member'),
        toMember('peer-b', 'member'),
        toMember('peer-c', 'member')
    ]);
    const directorStatus = toDirectorStatus(input.director);
    const refuseRelaySend = () => Promise.reject(new Error('No test here sends on the director relay.'));
    return {
        session: () => LOCAL_SESSION,
        subscriptions: base.subscriptions,
        rooms: {
            ...base.rooms,
            state: () => roomState,
            onChange: subscribeNone,
            waitForPresence: () => Promise.reject(new Error('No page in this test waits for presence.'))
        },
        people: { ...base.people, onChange: subscribeNone },
        director: {
            ...base.director,
            status: () => directorStatus,
            onStatus: subscribeNone,
            createRelay: () => ({
                status: () => directorStatus,
                sendIntent: refuseRelaySend,
                sendOutput: refuseRelaySend,
                sendHeartbeat: refuseRelaySend,
                sendSnapshot: refuseRelaySend,
                requestSync: refuseRelaySend,
                stop: () => {}
            })
        },
        rtc: { ...base.rtc, onStatus: subscribeNone },
        realtime: { ...base.realtime, onJson: subscribeNone },
        messages: {
            ...base.messages,
            ws: { ...base.messages.ws, onMessage: subscribeNone },
            room: <T>(definition: RallarRoomMessageChannelDefinition) => openLiveChannel<T>(port, definition)
        },
        ws: base.ws
    };
}

function toMember(sessionId: string, role: RallarRoomMember['role']): RallarRoomMember {
    return {
        principalId: toPrincipalId(sessionId),
        username: sessionId,
        role,
        status: 'active',
        isOwner: false,
        isOnline: true,
        sessionIds: [sessionId],
        topicGrants: {}
    };
}

/** Each test session signs in as a principal of its own. */
function toPrincipalId(sessionId: string): string {
    return `principal-of-${sessionId}`;
}

function toDirectorStatus(director: DirectorView | undefined): RallarDirectorStatus {
    const appointment = director && {
        version: 1 as const,
        mode: 'appointed-spa' as const,
        sessionId: director.sessionId,
        principalId: toPrincipalId(director.sessionId),
        epoch: director.epoch,
        appointedAtEpochMs: 1_000,
        heartbeatTtlMs: 10_000
    };
    const isDirector = director?.sessionId === LOCAL_SESSION_ID;
    const freshness = !director ? 'none' : director.isFresh ? 'fresh' : 'stale';
    return {
        roomId: ROOM_REF.groupId,
        roomRef: ROOM_REF,
        role: !director ? 'none' : isDirector ? 'director' : 'client',
        state: freshness,
        appointment,
        isDirector,
        isFresh: director?.isFresh ?? false,
        active: director !== undefined,
        freshness,
        nowEpochMs: Date.now()
    };
}

/** A live envelope as the director's match stamps it. */
interface LiveEnvelopeInput {
    readonly senderId: string;
    readonly seq: number;
    readonly directorEpoch?: number;
    readonly protocol?: string;
    readonly kind?: RallarGameEnvelopeKind;
}

function toLiveEnvelope(input: LiveEnvelopeInput): LiveEnvelope {
    return createRallarGameEnvelope({
        protocol: input.protocol ?? PROTOCOL,
        kind: input.kind ?? 'live',
        roomRef: ROOM_REF,
        senderId: input.senderId,
        senderGenerationId: `generation-${input.senderId}`,
        seq: input.seq,
        directorEpoch: input.directorEpoch ?? 1,
        sentAtEpochMs: 1_000 + input.seq,
        payload: { tick: input.seq }
    });
}

/** The live message as a carrier hands it to a room channel's handler: the envelope travelled as JSON. */
function toLiveMessage<T>(arrival: LiveArrival): RallarMessage<T> {
    const senderId = arrival.transportSenderId ?? arrival.envelope.senderId;
    const resource = JSON.stringify(arrival.envelope);
    const raw: ALMessage = {
        id: { v: 4, msgId: crypto.randomUUID(), ts: Date.now(), senderId, traceId: 'trace-live-channel' },
        route: { topicId: TOPIC_ID, resourceId: 'live', contextId: ROOM_REF.groupId },
        payload: { typeId: LIVE_TYPE_ID, contentType: 'application/json', resource },
        targets: { mode: 'broadcast', scope: 'room', groupRef: arrival.targetRoomRef ?? ROOM_REF }
    };
    return {
        transport: arrival.carrier,
        typeId: LIVE_TYPE_ID,
        topicId: TOPIC_ID,
        contextId: ROOM_REF.groupId,
        resourceId: 'live',
        senderId,
        traceId: raw.id.traceId,
        payload: JSON.parse(resource) as T,
        raw,
        receivedAtEpochMs: Date.now(),
        reply: () => Promise.reject(new Error('No test here replies.'))
    };
}

/** What the publication stage states about a send: staged, staged then replaced by a newer value, or refused. */
function settleLiveSend(delivery: MessageDeliveryFixture, answer: Exclude<StageAnswer, 'held'>): void {
    const { handle, registry } = delivery;
    const fact = { msgId: handle.msgId, carrier: 'rtc' as const, atMs: Date.now(), traceId: 'trace-test-message-delivery' };
    if (answer === 'refused') {
        registry.record({
            ...fact,
            kind: 'admission',
            verdict: { kind: 'refused', reason: 'oversized', detail: 'Payload exceeds 65536 bytes.' },
            trackedReceiptAlgo: 'none'
        });
        return;
    }
    registry.record({ ...fact, kind: 'staged' });
    if (answer === 'superseded') {
        registry.record({ ...fact, kind: 'superseded', replacementMsgId: 'newer-frame', detail: 'A newer frame replaced it.' });
    }
}

const FRESH_LOCAL_DIRECTOR: DirectorView = { sessionId: LOCAL_SESSION_ID, epoch: 1, isFresh: true };
const FRESH_REMOTE_DIRECTOR: DirectorView = { sessionId: 'peer-b', epoch: 1, isFresh: true };

describe('a Rallar Game match\'s live channel: the director\'s page', () => {
    it('names the live type beside the match\'s other types', () => {
        expect(resolveRallarGameTypeIds(TOPIC_ID).live).toBe(LIVE_TYPE_ID);
    });

    it('opens the channel once per start with the declared publication, and sends each value on one stream', async () => {
        const page = createLivePage({ director: FRESH_LOCAL_DIRECTOR, livePublication: LIVE_PUBLICATION });
        await page.match.start();

        const results = [await page.match.publishLive({ tick: 1 }), await page.match.publishLive({ tick: 2 })];

        expect(results).toEqual([{ status: 'sent' }, { status: 'sent' }]);
        expect(page.channels).toEqual([{
            topicId: TOPIC_ID,
            typeId: LIVE_TYPE_ID,
            purpose: 'live',
            access: 'members',
            publication: LIVE_PUBLICATION
        }]);
        const [first, second] = page.sends;
        expect(first.options).toEqual({ roomRef: ROOM_REF, resourceId: expect.any(String), strategy: 'rtc-with-ws-fallback' });
        expect(second.options).toEqual(first.options);
        expect([first.envelope, second.envelope]).toMatchObject([
            { protocol: PROTOCOL, kind: 'live', roomRef: ROOM_REF, senderId: LOCAL_SESSION_ID, directorEpoch: 1, payload: { tick: 1 } },
            { kind: 'live', payload: { tick: 2 } }
        ]);
        page.match.stop();
    });

    it('opens the channel again on the next start, not on each send', async () => {
        const page = createLivePage({ director: FRESH_LOCAL_DIRECTOR, livePublication: LIVE_PUBLICATION });
        await page.match.start();
        await page.match.publishLive({ tick: 1 });
        page.match.stop();
        expect(page.channels).toHaveLength(1);

        await page.match.start();
        await page.match.publishLive({ tick: 2 });

        expect(page.channels).toHaveLength(2);
        expect(page.sends).toHaveLength(2);
        page.match.stop();
    });

    it('answers sent only once the publication stage has staged the value', async () => {
        const page = createLivePage({ director: FRESH_LOCAL_DIRECTOR, livePublication: LIVE_PUBLICATION });
        await page.match.start();
        page.answerSendsWith('held');
        let answered = false;

        const publishing = page.match.publishLive({ tick: 1 }).then((result) => {
            answered = true;
            return result;
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(page.sends).toHaveLength(1);
        expect(answered).toBe(false);
        settleLiveSend(page.sends[0].delivery, 'staged');

        await expect(publishing).resolves.toEqual({ status: 'sent' });
        page.match.stop();
    });

    it('answers a value a newer one already replaced on the stage as sent, and a refused value as failed with its reason', async () => {
        const page = createLivePage({ director: FRESH_LOCAL_DIRECTOR, livePublication: LIVE_PUBLICATION });
        await page.match.start();

        page.answerSendsWith('superseded');
        const superseded = await page.match.publishLive({ tick: 1 });
        page.answerSendsWith('refused');
        const refused = await page.match.publishLive({ tick: 2 });

        expect(superseded).toEqual({ status: 'sent' });
        expect(refused).toEqual({ status: 'failed', reason: 'Payload exceeds 65536 bytes.' });
        page.match.stop();
    });

    it('refuses an invalid live publication when the match is created, not when it starts', () => {
        const invalid: ALPublicationPolicy = { ...LIVE_PUBLICATION, cadenceMs: -1 };

        expect(() => createLivePage({ director: FRESH_LOCAL_DIRECTOR, livePublication: invalid }))
            .toThrow(RallarValidationError);
    });

    it('answers not-ready before the match starts, sending nothing', async () => {
        const page = createLivePage({ director: FRESH_LOCAL_DIRECTOR, livePublication: LIVE_PUBLICATION });

        expect(await page.match.publishLive({ tick: 1 })).toEqual({
            status: 'not-ready',
            reason: 'The live channel opens when the match starts.'
        });
        expect(page.channels).toEqual([]);
        expect(page.sends).toEqual([]);
    });

    it('skips a value when the match declares no live channel, and opens none', async () => {
        const page = createLivePage({ director: FRESH_LOCAL_DIRECTOR });
        await page.match.start();

        expect(await page.match.publishLive({ tick: 1 })).toEqual({
            status: 'skipped',
            reason: 'This match declares no live channel.'
        });
        expect(page.channels).toEqual([]);
        page.match.stop();
    });

    it('refuses a value on a page that is not the fresh director, or when no director is fresh', async () => {
        const client = createLivePage({ director: FRESH_REMOTE_DIRECTOR, livePublication: LIVE_PUBLICATION });
        const stale = createLivePage({ director: { ...FRESH_LOCAL_DIRECTOR, isFresh: false }, livePublication: LIVE_PUBLICATION });
        await client.match.start();
        await stale.match.start();

        expect(await client.match.publishLive({ tick: 1 })).toMatchObject({ status: 'not-director' });
        expect(await stale.match.publishLive({ tick: 1 })).toMatchObject({ status: 'no-director' });
        expect([...client.sends, ...stale.sends]).toEqual([]);
        client.match.stop();
        stale.match.stop();
    });

    it('answers a spectator and a stopped match as their other writes do, sending nothing', async () => {
        const spectator = createLivePage({ director: FRESH_LOCAL_DIRECTOR, livePublication: LIVE_PUBLICATION, localRole: 'spectator' });
        const stopped = createLivePage({ director: FRESH_LOCAL_DIRECTOR, livePublication: LIVE_PUBLICATION });
        await spectator.match.start();
        await stopped.match.start();
        stopped.match.stop();

        expect(await spectator.match.publishLive({ tick: 1 })).toEqual({ status: 'skipped', reason: 'Spectators cannot change the game.' });
        expect(await stopped.match.publishLive({ tick: 1 })).toMatchObject({ status: 'stopped' });
        expect([...spectator.sends, ...stopped.sends]).toEqual([]);
        spectator.match.stop();
    });
});

describe('a Rallar Game match\'s live channel: a receiving page', () => {
    it('hands the fresh director\'s live values to onLive, over either carrier', async () => {
        const page = createLivePage({ director: FRESH_REMOTE_DIRECTOR, livePublication: LIVE_PUBLICATION });
        await page.match.start();

        await page.deliver({ carrier: 'rtc', envelope: toLiveEnvelope({ senderId: 'peer-b', seq: 1 }) });
        await page.deliver({ carrier: 'ws', envelope: toLiveEnvelope({ senderId: 'peer-b', seq: 2 }) });

        expect(page.received.map((envelope) => envelope.payload)).toEqual([{ tick: 1 }, { tick: 2 }]);
        page.match.stop();
    });

    it.each<{ readonly name: string; readonly director: DirectorView; readonly arrival: LiveArrival; }>([
        {
            name: 'another member',
            director: FRESH_REMOTE_DIRECTOR,
            arrival: { carrier: 'rtc', envelope: toLiveEnvelope({ senderId: 'peer-c', seq: 1 }) }
        },
        {
            name: 'another member naming the director as its sender',
            director: FRESH_REMOTE_DIRECTOR,
            arrival: { carrier: 'rtc', envelope: toLiveEnvelope({ senderId: 'peer-b', seq: 1 }), transportSenderId: 'peer-c' }
        },
        {
            name: 'a director that is not fresh',
            director: { ...FRESH_REMOTE_DIRECTOR, isFresh: false },
            arrival: { carrier: 'rtc', envelope: toLiveEnvelope({ senderId: 'peer-b', seq: 1 }) }
        },
        {
            name: 'an earlier director epoch',
            director: { ...FRESH_REMOTE_DIRECTOR, epoch: 2 },
            arrival: { carrier: 'rtc', envelope: toLiveEnvelope({ senderId: 'peer-b', seq: 1, directorEpoch: 1 }) }
        },
        {
            name: 'another room',
            director: FRESH_REMOTE_DIRECTOR,
            arrival: { carrier: 'ws', envelope: toLiveEnvelope({ senderId: 'peer-b', seq: 1 }), targetRoomRef: OTHER_ROOM_REF }
        },
        {
            name: 'another protocol',
            director: FRESH_REMOTE_DIRECTOR,
            arrival: { carrier: 'rtc', envelope: toLiveEnvelope({ senderId: 'peer-b', seq: 1, protocol: 'other.game.v1' }) }
        },
        {
            name: 'another envelope kind',
            director: FRESH_REMOTE_DIRECTOR,
            arrival: { carrier: 'rtc', envelope: toLiveEnvelope({ senderId: 'peer-b', seq: 1, kind: 'event' }) }
        }
    ])('drops a live value from $name', async ({ director, arrival }) => {
        const page = createLivePage({ director, livePublication: LIVE_PUBLICATION });
        await page.match.start();

        await page.deliver(arrival);

        expect(page.received).toEqual([]);
        page.match.stop();
    });

    it('drops a live value no newer than one it already handed over', async () => {
        const page = createLivePage({ director: FRESH_REMOTE_DIRECTOR, livePublication: LIVE_PUBLICATION });
        await page.match.start();

        for (const seq of [5, 4, 5, 6]) {
            await page.deliver({ carrier: 'rtc', envelope: toLiveEnvelope({ senderId: 'peer-b', seq }) });
        }

        expect(page.received.map((envelope) => envelope.seq)).toEqual([5, 6]);
        page.match.stop();
    });

    it('ends its receivers with the match\'s stop', async () => {
        const page = createLivePage({ director: FRESH_REMOTE_DIRECTOR, livePublication: LIVE_PUBLICATION });
        await page.match.start();
        expect(page.handlerCount()).toBe(2);

        page.match.stop();
        await page.deliver({ carrier: 'rtc', envelope: toLiveEnvelope({ senderId: 'peer-b', seq: 1 }) });

        expect(page.handlerCount()).toBe(0);
        expect(page.received).toEqual([]);
    });
});

describe('a Rallar Game sequence tracker beside live values', () => {
    it('keeps a live value\'s sequence apart from the events, snapshots and intents that arrive after it', () => {
        const tracker = createRallarGameSequenceTracker();
        const stamp = (kind: RallarGameEnvelope<object>['kind'], seq: number) =>
            createRallarGameEnvelope({ ...toLiveEnvelope({ senderId: 'peer-b', seq }), kind });

        expect([
            tracker.accept(stamp('live', 9)),
            tracker.accept(stamp('event', 3)),
            tracker.accept(stamp('snapshot', 2)),
            tracker.accept(stamp('intent', 1)),
            tracker.accept(stamp('live', 8))
        ]).toMatchObject([
            { accepted: true },
            { accepted: true },
            { accepted: true },
            { accepted: true },
            { accepted: false, reason: 'stale-sequence' }
        ]);
    });
});
