import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALMissingRecipientsMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { toALNarrowResendMessage } from '@shared/al-contracts/narrow-resend/al-narrow-resend.ts';
import type { NarrowResendSetting } from '@shared/alm/outbound/narrow-resend/narrow-resend-setting.ts';

import {
    acceptMeshLayout,
    createLayoutMesh,
    exchangeInto,
    LATE_PLACED_U_SESSION_IDS,
    toOpenEdgePeerIds,
    toPromotedLayout,
    type LayoutMesh,
    type SessionNextHops,
    type TransportCopy
} from './rtc-layout-mesh-fixture.ts';
import { createOriginSnapshot, ORIGIN_ROOM, useFakeClock } from './rtc-origin-overlay-fixture.ts';

const trial = vi.hoisted(() => ({ narrowResend: undefined as NarrowResendSetting | undefined }));

vi.mock('@shared/alm/outbound/narrow-resend/narrow-resend-setting.ts', () => ({
    get NARROW_RESEND() {
        return trial.narrowResend;
    }
}));

const M: NarrowResendSetting = { wait: undefined };
const M2: NarrowResendSetting = { wait: { initialMs: 500, minMs: 500, maxMs: 8_000, endsAfterMs: 8_000 } };
const SETTLE_MS = 12_000;
const EVERYBODY = ['b', 'c', 'd', 'u'];

const C_BELOW_B: SessionNextHops = { a: ['b', 'd'], b: ['a', 'c'], c: ['b'], d: ['a'] };
const U_BELOW_C: SessionNextHops = { ...C_BELOW_B, c: ['b', 'u'], u: ['c'] };

describe('the narrow resend of a room message that a newcomer misses', () => {
    useFakeClock();
    beforeEach(() => {
        trial.narrowResend = undefined;
    });

    it('as shipped, a newcomer below a confirmed relay gets no resend', async () => {
        const { mesh } = await sendBeforeUIsPlaced();

        expect(readDelivered(mesh, 'u')).toEqual([]);
        expect(readLastReceipt(mesh)).toMatchObject({ complete: false, unconfirmedRecipientPeerIds: ['u'] });
    }, 60_000);

    it.each([{ name: 'M', setting: M, atMs: 2_000 }, { name: 'M2', setting: M2, atMs: 500 }])(
        '$name: it gets the message once along one path, the receipt completes, and no other page gets a copy',
        async ({ setting, atMs }) => {
            trial.narrowResend = setting;
            const { mesh, sent, message, sentAtMs } = await sendBeforeUIsPlaced();

            expect(readDelivered(mesh, 'u')).toEqual([message.id.msgId]);
            expect(EVERYBODY.map((peerId) => readDelivered(mesh, peerId).length)).toEqual([1, 1, 1, 1]);
            const resends = sent.filter(({ message: { id } }) => id.resendsMsgId === message.id.msgId);
            expect(resends.map(({ fromPeerId, toPeerId }) => `${fromPeerId}>${toPeerId}`)).toEqual(['a>b', 'b>c', 'c>u']);
            expect(resends[0]!.carriedAtMs - sentAtMs).toBeGreaterThanOrEqual(atMs);
            expect(resends[0]!.carriedAtMs - sentAtMs).toBeLessThan(atMs + 400);
            expect(readLastReceipt(mesh)).toMatchObject({ complete: true, unconfirmedRecipientPeerIds: [] });
            expect(mesh.origin.settlements.filter(({ kind }) => kind === 'receipt-exhausted')).toEqual([]);
        },
        60_000
    );
});

async function sendBeforeUIsPlaced() {
    const mesh = createLayoutMesh({
        snapshot: createOriginSnapshot(LATE_PLACED_U_SESSION_IDS, 4),
        initialTree: C_BELOW_B,
        sessionIds: LATE_PLACED_U_SESSION_IDS,
        openEdgePeerIds: (sessionId) => toOpenEdgePeerIds(sessionId, [C_BELOW_B, U_BELOW_C]),
        copyBudget: 400
    });
    const sent: TransportCopy[] = [];
    const sentAtMs = Date.now();
    const { message, verdict } = await mesh.origin.manager.enqueueLegIfAbsent(createReceiverSend(), 'hold');
    expect(verdict.kind).toBe('admitted');
    await exchangeInto(mesh, { totalMs: 200, stepMs: 50, carried: sent });
    for (const sessionId of LATE_PLACED_U_SESSION_IDS) {
        acceptMeshLayout(mesh, sessionId, toPromotedLayout(U_BELOW_C));
    }
    await exchangeInto(mesh, { totalMs: SETTLE_MS, stepMs: 50, carried: sent });
    return { mesh, sent, message, sentAtMs };
}

function readDelivered(mesh: LayoutMesh, peerId: string): readonly string[] {
    return mesh.peers.get(peerId)!.delivered.map(({ id }) => id.msgId);
}

function readLastReceipt(mesh: LayoutMesh) {
    return mesh.origin.settlements.findLast(({ kind }) => kind === 'acknowledgement');
}

function createReceiverSend(): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'chat', resourceId: 'feed-1', contextId: ORIGIN_ROOM.groupId },
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: {},
        options: {
            ack: 'all-logical-recipients',
            reliability: 'at-least-once',
            ttlMs: 30_000,
            traceId: 'trace-feed-1',
            groupRef: ORIGIN_ROOM,
            recipientPeerIds: EVERYBODY
        }
    });
}
