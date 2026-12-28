import type { RallarMessageHandle, RallarRoomMessageChannelDefinition } from '@shared-web/browser/rallar-messages.ts';
import type { RallarFacade } from '@shared-web/browser/rallar.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_DELIVERY_ADMITTED_STATES } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupPublicationGrant } from '@shared/api/group-publication/group-publication-grants.ts';
import { RallarValidationError } from '@shared/api/rallar-validation.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createRtcGrantedTopicsFixture } from '../../shared/multicast/rtc-granted-topic-reader-fixtures.ts';
import {
    createOriginOverlay,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { createAuditStampFixture } from '../authoritative-group-fixtures.ts';
import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';
import {
    createRallarTestFacade,
    getRallarFacadeMocks,
    resetRallarFacadeTestRuntime,
    setRallarFacadeRoomSnapshots
} from './rallar-facade-test-runtime.ts';

/** What untyped code states: the RTC send types name no `peerId`. */
interface UntypedPeerSend {
    readonly peerId?: string | null;
    readonly resourceId: string;
    readonly ttlHops?: number;
}

interface RtcSendSurface {
    readonly surface: string;
    send(facade: RallarFacade, options: UntypedPeerSend): Promise<RallarMessageHandle>;
}

const TOPIC_ID = 'room.pickup';
const GRANTED_TOPIC_ID = 'room.granted-pickup';
const PAYLOAD = { item: 'key' };
const TO_B: UntypedPeerSend = { peerId: 'b', resourceId: 'key-1' };
const REFUSAL = {
    path: '$.peerId',
    code: 'unsupported',
    message: 'An RTC send goes to its room, never to one session: use the send of a channel, messages.room(...).send(payload, { peerId, strategy: \'rtc\' }).'
};

const MEMBERS: RallarRoomMessageChannelDefinition = {
    topicId: TOPIC_ID,
    typeId: 'room.pickup.v1',
    roomRef: ORIGIN_ROOM,
    purpose: 'command',
    access: 'members'
};
const LIVE: RallarRoomMessageChannelDefinition = {
    ...MEMBERS,
    purpose: 'live',
    publication: { cadenceMs: 50, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } }
};
const GRANTED: RallarRoomMessageChannelDefinition = { ...MEMBERS, topicId: GRANTED_TOPIC_ID, access: 'granted' };
const ROOM_CHANNELS: readonly (readonly [string, RallarRoomMessageChannelDefinition])[] = [
    ['members', MEMBERS],
    ['granted', GRANTED],
    ['live', LIVE],
    ['edge-ordered', { ...MEMBERS, order: 'edge' }],
    ['live edge-ordered', { ...LIVE, order: 'edge' }]
];

const SURFACES: readonly RtcSendSurface[] = [
    {
        surface: 'messages.rtc.send',
        send: (facade, options) => facade.messages.rtc.send({ topicId: TOPIC_ID, typeId: MEMBERS.typeId, payload: PAYLOAD, roomRef: ORIGIN_ROOM, ...options })
    },
    ...([['members', MEMBERS], ['granted', GRANTED], ['live', LIVE]] as const).map(([kind, { roomRef, ...definition }]): RtcSendSurface => ({
        surface: `messages.channel(...).sendRtc, ${kind}`,
        send: (facade, options) => facade.messages.channel(definition).sendRtc(PAYLOAD, { roomRef, ...options })
    })),
    ...ROOM_CHANNELS.map(([kind, definition]): RtcSendSurface => ({
        surface: `messages.room(...).sendRtc, ${kind}`,
        send: (facade, options) => facade.messages.room(definition).sendRtc(PAYLOAD, { ...options })
    }))
];

/** Both other sessions hang below the page, so a copy on a lane is for the session at its end alone. */
const LAYOUT = { a: ['b', 'c'], b: ['a'], c: ['a'] };

const mocks = getRallarFacadeMocks();
/** The envelopes that reached a carrier's admission port, and the copies the RTC origin put on its lanes to `b` and `c`. */
let offered: ALMessage[] = [];
let readLaneCopies: () => readonly string[];

installFakeBroadcastChannelPerTest();

describe('an RTC send that names one session', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetRallarFacadeTestRuntime();
        mocks.apiMiddleware = createDefaultApiMiddlewareTestDouble({
            session: { sessionId: 'a', clientId: 'a' },
            middleware: {
                qboxEngine: new InboxOutboxEngine(),
                wsTopicPolicy: { topics: [{ topicId: GRANTED_TOPIC_ID, participation: 'granted', fanout: 'live-only' }] }
            }
        });
        offered = [];
        readLaneCopies = wireRoomOfThree();
    });

    it.each(SURFACES)('is refused at the call and reaches nobody: $surface', async ({ send }) => {
        const facade = createRallarTestFacade();

        for (const options of [TO_B, { ...TO_B, ttlHops: 0 }, { ...TO_B, peerId: null }]) {
            expect(await readRefusal(send(facade, options)), JSON.stringify(options)).toEqual([REFUSAL]);
        }
        expect(offered).toEqual([]);
        expect(readLaneCopies()).toEqual([]);
    });

    it('is refused in the world too, where RTC has no room to reach', async () => {
        const send = { ...TO_B, topicId: 'app.pickup', typeId: 'app.pickup.v1', payload: PAYLOAD, scope: 'world' } as const;

        expect(await readRefusal(createRallarTestFacade().messages.rtc.send(send))).toEqual([REFUSAL]);
        expect(offered).toEqual([]);
    });

    it.each(SURFACES)('but goes to the whole room without one, also when it is stated undefined: $surface', async ({ send }) => {
        const handle = await send(createRallarTestFacade(), { peerId: undefined, resourceId: 'key-1' });

        await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES, timeoutMs: 2_000 });
        await vi.waitFor(() => expect(readLaneCopies()).toEqual(['b for b, c', 'c for b, c']));
    });

    it.each(ROOM_CHANNELS)('and the send the refusal names reaches that session alone on a %s channel', async (_kind, definition) => {
        const channel = createRallarTestFacade().messages.room(definition);

        await channel.send(PAYLOAD, { peerId: 'b', strategy: 'rtc', resourceId: 'key-1' });

        await vi.waitFor(() => expect(readLaneCopies()).toEqual(['b for b']));
        expect(offered.map(({ targets }) => targets)).toEqual([{ mode: 'unicast', toPeerId: 'b', groupRef: ORIGIN_ROOM }]);
    });

    it('takes no position in an edge-ordered stream, so the next send leaves no gap', async () => {
        const channel = createRallarTestFacade().messages.room({ ...MEMBERS, order: 'edge' });

        await readRefusal(channel.sendRtc(PAYLOAD, { ...TO_B }));
        await channel.sendRtc(PAYLOAD);

        await vi.waitFor(() => expect(offered).toHaveLength(1));
        expect(JSON.parse(offered[0]!.payload.resource)).toMatchObject({ edgeOrder: { position: 1, lowestOpenPosition: 1 } });
    });
});

/** The issues a send is refused with at its call; a send the page takes answers its handle instead. */
async function readRefusal(sending: Promise<RallarMessageHandle>) {
    return await sending.then(
        (handle) => ({ taken: handle.typeId }),
        (error) => error instanceof RallarValidationError ? error.issues : Promise.reject(error)
    );
}

/** The page `a` of the room of `a`, `b` and `c` over the real RTC origin; answers a read of the copies on its lanes. */
function wireRoomOfThree(): () => readonly string[] {
    const snapshot = { ...createOriginSnapshot(['a', 'b', 'c'], 4), publicationGrants: ['a', 'b', 'c'].map(toGrantRow) };
    setRallarFacadeRoomSnapshots([snapshot]);
    const origin = createRtcOriginOverlayFixture({
        snapshot,
        nextHopPeerIds: ['b', 'c'],
        nextHopsBySessionId: LAYOUT,
        grantedTopics: createRtcGrantedTopicsFixture([GRANTED_TOPIC_ID])
    });
    const overlayId = toScopedOverlayId(ORIGIN_ROOM);
    origin.overlays.accept(overlayId, { ...createOriginOverlay(['b', 'c'], LAYOUT), overlayId });
    const { rtcRxStreamer, webSocketQueueBox } = mocks.apiMiddleware.middleware;
    rtcRxStreamer.enqueueOutboxIfAbsent = async (message, carrierGap) => {
        offered.push(message);
        return await origin.manager.enqueueLegIfAbsent(message, carrierGap);
    };
    const admitOnWs = webSocketQueueBox.enqueueOutboxIfAbsent;
    webSocketQueueBox.enqueueOutboxIfAbsent = async (message) => {
        offered.push(message);
        return await admitOnWs(message);
    };
    return () => ['b', 'c'].flatMap((peerId) => origin.channels[peerId]!.sent.map(({ targets }) => `${peerId} for ${toAddressees(targets).join(', ')}`));
}

function toAddressees(targets: ALMessage['targets']): readonly string[] {
    return targets?.mode === 'unicast' ? [targets.toPeerId] : targets?.recipientPeerIds ?? [];
}

function toGrantRow(principalId: string): GroupPublicationGrant {
    return {
        ...ORIGIN_ROOM,
        principalId,
        topics: { [GRANTED_TOPIC_ID]: { publish: true, subscribe: true } },
        updated: createAuditStampFixture(2, 'creator')
    };
}
