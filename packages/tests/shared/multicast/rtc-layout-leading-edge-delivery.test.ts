import { describe, expect, it } from 'vitest';

import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import { RTC_ROOM_LAYOUT_PROMOTION_AWAITED_REASON } from '@shared/multicast/room-authority/resolve-rtc-room-edge-denial.ts';

import {
    acceptMeshLayout,
    createLayoutMesh,
    DIAMOND_PREVIOUS,
    DIAMOND_PROMOTED,
    DIAMOND_SESSION_IDS,
    exchangeOver,
    exchangeUntilQuiet,
    readAdmissionReasons,
    toAcceptedLayout,
    toOpenEdgePeerIds,
    toPromotedLayout,
    type LayoutMesh,
    type TransportCopy
} from './rtc-layout-mesh-fixture.ts';
import { createOriginFrame, createOriginSnapshot, enqueueAndDrain, readCopies, useFakeClock } from './rtc-origin-overlay-fixture.ts';

/**
 * At the leading edge of a promotion a sender that promoted first may send over a new edge that is already open
 * (early dial) to a receiver that has not promoted yet. These tests pin what that receiver answers and what the
 * sender, the relays above it and the origin do with the answer.
 */

interface LeadingEdgeMesh extends LayoutMesh {
    /** Promotes the lagging receiver `d`: its accepted layout becomes the promoted one. */
    promoteReceiver(): void;
}

/** Every copy one exchange may carry before the test fails: a loop that does not stop exceeds it. */
const EXCHANGE_COPY_BUDGET = 120;

const PROMOTED = toPromotedLayout(DIAMOND_PROMOTED);

/**
 * Every session but `d` promoted now; `d` still holds the previous layout accepted and, when `plannedHeld`, the
 * promoted layout planned. Every edge of both layouts is open, as early dial leaves them. The exchange carries the
 * relays' frames in `relayOrder`.
 */
function createLeadingEdgeMesh(plannedHeld: boolean, relayOrder: readonly string[] = ['b', 'c', 'd', 'e']): LeadingEdgeMesh {
    const sessionIds = ['a', ...relayOrder];
    const mesh = createLayoutMesh({
        snapshot: createOriginSnapshot(DIAMOND_SESSION_IDS, 4),
        initialTree: DIAMOND_PREVIOUS,
        sessionIds,
        openEdgePeerIds: (sessionId) => toOpenEdgePeerIds(sessionId, [DIAMOND_PREVIOUS, DIAMOND_PROMOTED]),
        copyBudget: EXCHANGE_COPY_BUDGET
    });
    for (const sessionId of sessionIds.filter((peerId) => peerId !== 'd')) {
        acceptMeshLayout(mesh, sessionId, PROMOTED);
    }
    const receiver = mesh.peers.get('d')!;
    const plannedOverlay = toAcceptedLayout(mesh.snapshot, PROMOTED, 'd').overlay;
    if (plannedHeld) {
        receiver.acceptPlannedOverlay(plannedOverlay);
    }
    return {
        ...mesh,
        promoteReceiver: () => {
            acceptMeshLayout(mesh, 'd', PROMOTED);
            receiver.acceptPlannedOverlay(plannedOverlay);
        }
    };
}

function readEdgeCounts(carried: readonly TransportCopy[]): Readonly<Record<string, number>> {
    const counts: Record<string, number> = {};
    for (const copy of carried) {
        const control = parseALControlMessage(copy.message);
        const label = control === undefined
            ? `${copy.fromPeerId}>${copy.toPeerId} data`
            : control.type === 'ack'
            ? `${copy.fromPeerId}>${copy.toPeerId} ack ${control.payload.logicalRecipientPeerId} ${control.payload.status}`
            : control.type === 'nack'
            ? `${copy.fromPeerId}>${copy.toPeerId} nack ${control.payload.reason}`
            : `${copy.fromPeerId}>${copy.toPeerId} ${control.type}`;
        counts[label] = (counts[label] ?? 0) + 1;
    }
    return counts;
}

const AWAITED = `not-yet-in-sync: ${RTC_ROOM_LAYOUT_PROMOTION_AWAITED_REASON}`;

describe('a sender that promoted before its receiver, over an edge early dial opened', () => {
    useFakeClock();

    // At least once, the relay re-sends over the new edge on its receipt schedule until the receiver promotes; best
    // effort, it re-sends nothing.
    it.each(
        [
            ['at-least-once', ['admitted', AWAITED, AWAITED, 'duplicate']],
            ['best-effort', ['admitted', AWAITED]]
        ] as const
    )(
        'delivers every %s frame once and the receiver records no unauthorized refusal',
        async (reliability, admissionReasons) => {
            const mesh = createLeadingEdgeMesh(true);
            const frame = createOriginFrame(reliability, 'leading-edge');
            await enqueueAndDrain(mesh.origin.manager, frame);

            await exchangeOver(mesh, 2_000);
            mesh.promoteReceiver();
            await exchangeOver(mesh, 2_000);

            const d = mesh.peers.get('d')!;
            // The copy over the previous edge is delivered; the copy over the new edge is answered not yet in sync.
            expect(readAdmissionReasons(d, frame)).toEqual(admissionReasons);
            for (const peer of mesh.peers.values()) {
                expect(readCopies(peer.delivered, frame)).toBe(1);
            }
        }
    );

    it('a best-effort relay re-sends nothing over the new edge after its receiver promotes', async () => {
        const mesh = createLeadingEdgeMesh(true);
        const frame = createOriginFrame('best-effort', 'leading-edge-best-effort');
        await enqueueAndDrain(mesh.origin.manager, frame);

        const beforePromotion = await exchangeOver(mesh, 2_000);
        mesh.promoteReceiver();
        const afterPromotion = await exchangeOver(mesh, 2_000);

        expect(readEdgeCounts(beforePromotion)).toMatchObject({ 'c>d data': 1, 'd>c nack not-yet-in-sync': 1 });
        expect(readEdgeCounts(afterPromotion)['c>d data']).toBeUndefined();
    });

    it('an at-least-once relay re-sends over the new edge on its receipt schedule, and once the receiver promotes the origin confirms that hop', async () => {
        const mesh = createLeadingEdgeMesh(true);
        const frame = createOriginFrame('at-least-once', 'leading-edge-resend');
        await enqueueAndDrain(mesh.origin.manager, frame);

        const beforePromotion = await exchangeOver(mesh, 2_000);
        mesh.promoteReceiver();
        const afterPromotion = await exchangeOver(mesh, 2_000);

        expect(readEdgeCounts(beforePromotion)).toMatchObject({ 'c>d data': 2, 'd>c nack not-yet-in-sync': 2 });
        // The receiver holds the frame from the previous edge already, so it answers the promoted re-send as a duplicate.
        expect(readEdgeCounts(afterPromotion)).toEqual({
            'c>d data': 1,
            'd>c ack d subtree-complete': 1,
            'c>a ack d subtree-complete': 1,
            'c>a ack c subtree-complete': 1
        });
        expect(readAdmissionReasons(mesh.peers.get('d')!, frame)).toEqual(['admitted', AWAITED, AWAITED, 'duplicate']);
        expect(mesh.origin.settlements.filter((settlement) => settlement.kind === 'acknowledgement').at(-1))
            .toMatchObject({ complete: true, confirmedHopPeerIds: ['b', 'c'], unconfirmedHopPeerIds: [] });
    });

    it('a relay re-sends to a receiver that never promotes only within its bounded receipt schedule, and the origin reports that hop unconfirmed', async () => {
        const mesh = createLeadingEdgeMesh(true);
        const frame = createOriginFrame('at-least-once', 'leading-edge-row');
        await enqueueAndDrain(mesh.origin.manager, frame);

        const carried = await exchangeOver(mesh, 45_000);

        const counts = readEdgeCounts(carried);
        // The first copy and one re-send at each of the receipt's three retry deadlines.
        expect(counts['c>d data']).toBe(4);
        expect(counts['d>c nack not-yet-in-sync']).toBe(4);
        expect(Object.keys(counts).filter((edge) => edge.startsWith('c>a') || edge.startsWith('d>c'))).toEqual([
            'c>a ack c accepted',
            'd>c nack not-yet-in-sync'
        ]);
        expect(mesh.peers.get('c')!.outboundSettlements.filter((settlement) => settlement.kind === 'receipt-exhausted'))
            .toHaveLength(1);
        expect(mesh.origin.settlements.filter((settlement) => settlement.kind === 'acknowledgement').at(-1))
            .toMatchObject({ complete: true, unconfirmedRecipientPeerIds: [], unconfirmedHopPeerIds: ['c'] });
    });

    it('a receiver whose planned layout is replaced before promotion refuses the former planned neighbour\'s copy as unauthorized', async () => {
        const mesh = createLeadingEdgeMesh(true);
        const d = mesh.peers.get('d')!;
        d.acceptPlannedOverlay({ ...toAcceptedLayout(mesh.snapshot, PROMOTED, 'd').overlay, overlayVersion: 3, nextHopSessionIds: ['b', 'e'] });
        const frame = createOriginFrame('at-least-once', 'replanned');
        await enqueueAndDrain(mesh.origin.manager, frame);

        const carried = await exchangeUntilQuiet(mesh);

        const copy = carried.find((sent) => sent.fromPeerId === 'c' && sent.toPeerId === 'd')!.message;
        expect(d.readRoomAdmission(copy, 'c')).toMatchObject({ kind: 'unauthorized', cause: 'edge-unavailable' });
        expect(readAdmissionReasons(d, frame)).toEqual(['admitted', 'unauthorized']);
        expect(readEdgeCounts(carried)['d>c nack not-yet-in-sync']).toBeUndefined();
    });

    it.each(['at-least-once', 'best-effort'] as const)(
        'a %s copy over the new edge that arrives first is answered not yet in sync, and the previous edge delivers the frame once',
        async (reliability) => {
            const mesh = createLeadingEdgeMesh(true, ['c', 'b', 'd', 'e']);
            const frame = createOriginFrame(reliability, 'new-edge-first');
            await enqueueAndDrain(mesh.origin.manager, frame);

            const carried = await exchangeUntilQuiet(mesh);

            const d = mesh.peers.get('d')!;
            const edgesIntoD = carried
                .filter((copy) => copy.toPeerId === 'd' && copy.message.id.msgId === frame.id.msgId)
                .map((copy) => `${copy.fromPeerId}>d`);
            expect(edgesIntoD).toEqual(['c>d', 'b>d']);
            expect(readAdmissionReasons(d, frame)).toEqual([AWAITED, 'admitted']);
            expect(readCopies(d.delivered, frame)).toBe(1);
            expect(readCopies(mesh.peers.get('e')!.delivered, frame)).toBe(1);
        }
    );

    it('with no planned layout held the receiver refuses the new edge\'s copy as unauthorized and answers it with nothing', async () => {
        const mesh = createLeadingEdgeMesh(false);
        const d = mesh.peers.get('d')!;
        const frame = createOriginFrame('at-least-once', 'unplanned');
        await enqueueAndDrain(mesh.origin.manager, frame);

        const carried = await exchangeUntilQuiet(mesh);

        const copy = carried.find((sent) => sent.fromPeerId === 'c' && sent.toPeerId === 'd')!.message;
        expect(d.readRoomAdmission(copy, 'c')).toMatchObject({ kind: 'unauthorized', cause: 'edge-unavailable' });
        expect(readAdmissionReasons(d, frame)).toEqual(['admitted', 'unauthorized']);
        expect(readCopies(d.delivered, frame)).toBe(1);
        expect(Object.keys(readEdgeCounts(carried)).filter((edge) => edge.startsWith('d>c'))).toEqual([]);
    });

    it('right after its own promotion the receiver admits the new edge, since its planned slot equals its accepted layout', async () => {
        const mesh = createLeadingEdgeMesh(true);
        mesh.promoteReceiver();
        const d = mesh.peers.get('d')!;
        const frame = createOriginFrame('at-least-once', 'promoted');
        await enqueueAndDrain(mesh.origin.manager, frame);

        const carried = await exchangeUntilQuiet(mesh);

        const copy = carried.find((sent) => sent.fromPeerId === 'c' && sent.toPeerId === 'd')!.message;
        expect(d.readRoomAdmission(copy, 'c')).toMatchObject({ kind: 'authorized' });
        expect(readAdmissionReasons(d, frame)).not.toContain(AWAITED);
        expect(readCopies(d.delivered, frame)).toBe(1);
    });
});
