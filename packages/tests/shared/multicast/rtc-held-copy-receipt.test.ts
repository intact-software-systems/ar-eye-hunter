import { describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';

import {
    acceptMeshLayout,
    createLayoutMesh,
    DIAMOND_PREVIOUS,
    DIAMOND_PROMOTED,
    DIAMOND_SESSION_IDS,
    exchangeOver,
    exchangeUntilQuiet,
    toOpenEdgePeerIds,
    toPromotedLayout,
    type LayoutMesh
} from './rtc-layout-mesh-fixture.ts';
import { createOriginSnapshot, enqueueAndDrain, ORIGIN_ROOM, useFakeClock } from './rtc-origin-overlay-fixture.ts';

/**
 * The relay `d` holds number 2 of an ordered stream behind number 1, which it lost, and gets number 2 from both of its
 * parents during a layout change. The sender's `receiver` receipt confirms `d` only once `d` released it (D1372).
 */
describe('the receiver receipt of a message a relay holds behind a gap and gets from two parents', () => {
    useFakeClock();

    it('stays open while the relay holds it, and completes once the missing message arrived', async () => {
        const { mesh, second, deliverFirst } = await sendBehindLostFirst();
        expect({ acknowledged: isAcknowledged(mesh, second), got: readDeliveredSeqs(mesh) }).toEqual({ acknowledged: false, got: [] });

        await deliverFirst();
        await exchangeOver(mesh, 5_000);

        expect({ acknowledged: isAcknowledged(mesh, second), got: readDeliveredSeqs(mesh) }).toEqual({ acknowledged: true, got: [1, 2] });
    });

    it('is never acknowledged when the relay closes while it holds it', async () => {
        const { mesh, second } = await sendBehindLostFirst();
        await closeRelay(mesh);

        await exchangeOver(mesh, 40_000);

        expect({ acknowledged: isAcknowledged(mesh, second), got: readDeliveredSeqs(mesh) }).toEqual({ acknowledged: false, got: [] });
    });
});

interface HeldBehindLostFirst {
    readonly mesh: LayoutMesh;
    readonly second: ALMessage;
    deliverFirst(): Promise<void>;
}

async function sendBehindLostFirst(): Promise<HeldBehindLostFirst> {
    const trees = [DIAMOND_PREVIOUS, DIAMOND_PROMOTED];
    const mesh = createLayoutMesh({
        snapshot: createOriginSnapshot(DIAMOND_SESSION_IDS, 4),
        initialTree: DIAMOND_PREVIOUS,
        sessionIds: DIAMOND_SESSION_IDS,
        openEdgePeerIds: (sessionId) => toOpenEdgePeerIds(sessionId, trees),
        copyBudget: 600
    });
    for (const sessionId of DIAMOND_SESSION_IDS) {
        acceptMeshLayout(mesh, sessionId, toPromotedLayout(DIAMOND_PROMOTED));
    }
    const relay = mesh.peers.get('d')!;
    const receive = relay.receive.bind(relay);
    const [first, second] = [createOrderedMessage(1), createOrderedMessage(2)];
    vi.spyOn(relay, 'receive').mockImplementation(async (message, fromPeerId) => {
        if (message.id.msgId !== first.id.msgId) {
            await receive(message, fromPeerId);
        }
    });
    await enqueueAndDrain(mesh.origin.manager, first);
    const carried = await exchangeUntilQuiet(mesh);
    const lost = carried.find((copy) => copy.message.id.msgId === first.id.msgId && copy.toPeerId === 'd')!;
    // `e` is reached through `d` alone: with number 1 it holds nothing up itself.
    await mesh.peers.get('e')!.receive({ ...lost.message, forwarding: { nextHopPeerIds: ['e'] } }, 'd');
    await enqueueAndDrain(mesh.origin.manager, second);
    await exchangeUntilQuiet(mesh);
    return { mesh, second, deliverFirst: async () => await receive(lost.message, lost.fromPeerId) };
}

/** `d` takes no further frame, and sends none. */
async function closeRelay(mesh: LayoutMesh): Promise<void> {
    const relay = mesh.peers.get('d')!;
    await relay.dispose();
    vi.spyOn(relay, 'receive').mockResolvedValue(undefined);
    vi.spyOn(relay, 'readSent').mockResolvedValue([]);
}

function isAcknowledged(mesh: LayoutMesh, message: ALMessage): boolean {
    return mesh.origin.settlements.some((settlement) => settlement.kind === 'acknowledgement' && settlement.msgId === message.id.msgId && settlement.complete);
}

function readDeliveredSeqs(mesh: LayoutMesh): readonly (number | undefined)[] {
    return mesh.peers.get('d')!.delivered.map((message) => message.ordering?.seq);
}

function createOrderedMessage(seq: number): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'chat', resourceId: `held-${seq}`, contextId: ORIGIN_ROOM.groupId },
        groupRef: ORIGIN_ROOM,
        typeId: 'chat.message.v1',
        resource: { seq },
        options: { ack: 'all-logical-recipients', reliability: 'at-least-once', ttlMs: 30_000, seq, orderingKey: 'feed' }
    });
}
