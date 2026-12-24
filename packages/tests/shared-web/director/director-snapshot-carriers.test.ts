import type { RallarDirectorRelayEnvelope, RallarDirectorRelaySendResult } from '@shared-web/browser/director/rallar-director-facade.ts';
import { readALTargetGroupRef, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    createOriginOverlay,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    toOriginDirectedSnapshot
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import {
    createRallarTestFacade,
    getRallarFacadeMocks,
    resetRallarFacadeTestRuntime,
    setRallarFacadeRoomSnapshots
} from '../messages/rallar-facade-test-runtime.ts';

/** `no-connection`: the page holds no connection to the member at all; the others are its lane's state. */
type MemberLane = 'open' | 'connecting' | 'closed' | 'no-connection';

interface DirectorSnapshot {
    readonly revision: number;
}

const DIRECTOR_SESSION_ID = 'a';
const SNAPSHOT_TYPE_ID = 'room.director.snapshot.v1';
const SNAPSHOT_LIFETIME_MS = 5_000;

const mocks = getRallarFacadeMocks();

/** What the director's page put on each carrier for one snapshot, by the end of the snapshot's lifetime. */
interface SentSnapshot {
    readonly result: RallarDirectorRelaySendResult;
    readonly ws: readonly ALMessage[];
    /** The snapshots each member's own lane carried. */
    readonly rtc: Readonly<Record<string, readonly ALMessage[]>>;
}

/** Sends one snapshot from the director's page over its real relay, sender and RTC carrier; the socket only records. */
async function sendSnapshot(lanes: Readonly<Record<string, MemberLane>>, snapshot: DirectorSnapshot): Promise<SentSnapshot> {
    const memberIds = Object.keys(lanes);
    const room = toOriginDirectedSnapshot(
        createOriginSnapshot([DIRECTOR_SESSION_ID, ...memberIds], 4),
        DIRECTOR_SESSION_ID,
        Date.now()
    );
    const origin = createRtcOriginOverlayFixture({
        snapshot: room,
        nextHopPeerIds: memberIds.filter((memberId) => lanes[memberId] === 'open'),
        connectedPeerIds: memberIds.filter((memberId) => lanes[memberId] !== 'no-connection'),
        onSettlement: (settlement) => mocks.deliverySettlements?.rtc(settlement)
    });
    const overlayId = toScopedOverlayId(ORIGIN_ROOM);
    origin.groups.accept(overlayId, room);
    origin.overlays.accept(overlayId, { ...createOriginOverlay(memberIds), overlayId });
    for (const [memberId, lane] of Object.entries(lanes)) {
        const { channel } = origin.channels[memberId];
        if (lane === 'connecting' || lane === 'closed') {
            vi.mocked(channel.readHealth).mockReturnValue({ ...channel.readHealth(), readyState: lane });
        }
    }
    const ws: ALMessage[] = [];
    const session = { ...mocks.apiMiddleware.session, sessionId: DIRECTOR_SESSION_ID, clientId: room.activeSessions[0].principalId };
    mocks.apiMiddleware = createDefaultApiMiddlewareTestDouble({
        session,
        middleware: {
            rtcRxStreamer: { enqueueOutboxIfAbsent: async (message, gap) => await origin.manager.enqueueLegIfAbsent(message, gap) },
            webSocketQueueBox: {
                enqueueOutboxIfAbsent: async (message) => {
                    ws.push(message);
                    return {
                        verdict: { kind: 'admitted', durable: false, queuedAttempts: 1 },
                        message,
                        entries: [],
                        trackedReceiptAlgo: 'none'
                    };
                }
            }
        }
    });
    setRallarFacadeRoomSnapshots([room]);
    const relay = createRallarTestFacade().director.createRelay<never, never, DirectorSnapshot>({
        roomRef: ORIGIN_ROOM,
        topicId: 'room.director',
        intentTypeId: 'room.director.intent.v1',
        outputTypeId: 'room.director.output.v1',
        snapshotTypeId: SNAPSHOT_TYPE_ID,
        heartbeatIntervalMs: 60_000
    });

    const result = await relay.sendSnapshot(snapshot);
    await vi.advanceTimersByTimeAsync(SNAPSHOT_LIFETIME_MS + 1_000);
    relay.stop();

    const isSnapshot = (message: ALMessage) => message.payload.typeId === SNAPSHOT_TYPE_ID;
    return {
        result,
        ws: ws.filter(isSnapshot),
        rtc: Object.fromEntries(memberIds.map((memberId) => [memberId, origin.channels[memberId].sent.filter(isSnapshot)]))
    };
}

/** What a member's page reads of a snapshot sent to its room. */
function toRoomSnapshot(message: ALMessage) {
    const envelope: RallarDirectorRelayEnvelope<DirectorSnapshot> = JSON.parse(message.payload.resource);
    return {
        roomRef: readALTargetGroupRef(message),
        snapshot: envelope.payload,
        delivery: message.delivery,
        lifetimeMs: (message.constraints?.expiresAtMs ?? Number.NaN) - message.id.ts
    };
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    resetRallarFacadeTestRuntime();
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('the director\'s snapshot and the lanes to its members', () => {
    it.each(['connecting', 'closed', 'no-connection'] as const)(
        'goes to the room once over the WebSocket when the only member\'s lane is %s',
        async (lane) => {
            const sent = await sendSnapshot({ b: lane }, { revision: 7 });

            expect(sent.ws.map(toRoomSnapshot)).toEqual([{
                roomRef: ORIGIN_ROOM,
                snapshot: { revision: 7 },
                delivery: { reliability: 'best-effort', ownership: 'shared', ack: 'none' },
                lifetimeMs: SNAPSHOT_LIFETIME_MS
            }]);
            expect(sent.rtc.b).toEqual([]);
            expect(sent.result.status).toBe('sent');
        }
    );

    it('goes over the open lanes alone when every member has one', async () => {
        const sent = await sendSnapshot({ b: 'open', c: 'open' }, { revision: 7 });

        expect([sent.rtc.b.length, sent.rtc.c.length]).toEqual([1, 1]);
        expect(sent.ws).toEqual([]);
        expect(sent.result.status).toBe('sent');
    });

    it.each(['connecting', 'closed'] as const)(
        'reaches the member with an open lane and skips one whose lane is %s, which no carrier covers',
        async (lane) => {
            const sent = await sendSnapshot({ b: 'open', c: lane }, { revision: 7 });

            expect([sent.rtc.b.length, sent.rtc.c.length]).toEqual([1, 0]);
            expect(sent.ws).toEqual([]);
            expect(sent.result.status).toBe('sent');
        }
    );

    it('is refused, not cut or sent, when it is over the page\'s payload limit', async () => {
        const oversized = { revision: 7, arena: 'x'.repeat(AL_MESSAGE_RESOURCE_LIMITS.payloadBytes) };

        const sent = await sendSnapshot({ b: 'closed' }, oversized);

        expect(sent.result.status).toBe('failed');
        expect(sent.ws).toEqual([]);
        expect(sent.rtc.b).toEqual([]);
    });
});
