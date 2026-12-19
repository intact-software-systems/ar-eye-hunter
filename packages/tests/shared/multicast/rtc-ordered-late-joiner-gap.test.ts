import { describe, expect, it, vi } from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import {
    acceptMeshLayout,
    createLayoutMesh,
    exchangeUntilQuiet,
    toOpenEdgePeerIds,
    toPromotedLayout,
    type LayoutMesh,
    type SessionNextHops,
    type TransportCopy
} from './rtc-layout-mesh-fixture.ts';
import { createOriginSnapshot, ORIGIN_ROOM, useFakeClock } from './rtc-origin-overlay-fixture.ts';

/**
 * F3j: `d` joins the room after seq 1, so seq 1's frozen audience leaves it out, and seq 2's names it while the
 * accepted layout has no row for it (D1118, F1: no copy goes toward it). Once a layout puts `d` below `b`, seq 3 is
 * `d`'s first copy. Its record names prior 2, so `d` opens the track at 0 and asks 1 to 2; the origin repairs seq 2,
 * whose record names prior 0 for `d`, and refuses seq 1, which was never `d`'s.
 */
const UNPLACING_D: SessionNextHops = { a: ['b', 'c'], b: ['a'], c: ['a'] };
const D_BELOW_B: SessionNextHops = { a: ['b', 'c'], b: ['a', 'd'], c: ['a'], d: ['b'] };
const SESSIONS = ['a', 'b', 'c', 'd'];

/** Well past the bounded hold's 7 to 10.5 s, and inside each send's 30 s deadline. */
const SETTLE_MS = 15_000;

describe('an ordered RTC late joiner placed below a relay after the sequence it missed', () => {
    useFakeClock();

    it('delivers the missed sequence in its audience and the next one promptly, without waiting on one it was never sent', async () => {
        const { mesh, joined } = createJoinMesh();
        const sent: TransportCopy[] = [];
        const first = await send(mesh, 1, sent);
        acceptJoin(mesh, joined);
        const second = await send(mesh, 2, sent);
        for (const sessionId of SESSIONS) {
            acceptMeshLayout({ ...mesh, snapshot: joined }, sessionId, toPromotedLayout(D_BELOW_B));
        }
        await exchangeFor(mesh, 200, sent);
        const thirdSentAtMs = Date.now();
        await send(mesh, 3, sent);
        const delivered = await exchangeUntilDelivered(mesh, sent);

        expect(resolveALFrozenMulticastAudience(first.targets)?.recipientPeerIds).toEqual(['b', 'c']);
        expect(resolveALFrozenMulticastAudience(second.targets)?.recipientPeerIds).toEqual(['b', 'c', 'd']);
        expect(readCopiesTo(sent, 'd', first)).toBe(0);
        expect(delivered.map((message) => message.ordering?.seq)).toEqual([2, 3]);
        // One gap round, as the pinned unplaced repair takes (about 600 ms), well under the bounded hold's 7 s floor,
        // which the joiner waits out on seq 1 when it holds for a sequence it was never sent.
        expect(Date.now() - thirdSentAtMs).toBeLessThanOrEqual(1_000);
    }, 60_000);
});

function createJoinMesh(): { mesh: LayoutMesh; joined: GroupSnapshot; } {
    const mesh = createLayoutMesh({
        snapshot: createOriginSnapshot(['a', 'b', 'c'], 4),
        initialTree: UNPLACING_D,
        sessionIds: SESSIONS,
        openEdgePeerIds: (sessionId) => toOpenEdgePeerIds(sessionId, [UNPLACING_D, D_BELOW_B]),
        copyBudget: 400
    });
    const snapshot = createOriginSnapshot(SESSIONS, 5);
    const joined = { ...snapshot, group: { ...snapshot.group, rosterVersion: 2, presenceVersion: 4 } };
    return { mesh, joined };
}

function acceptJoin(mesh: LayoutMesh, joined: GroupSnapshot): void {
    mesh.origin.groups.accept('room', joined);
    for (const peer of mesh.peers.values()) {
        peer.acceptSnapshot(joined);
    }
}

async function send(mesh: LayoutMesh, seq: number, sent: TransportCopy[]): Promise<ALMessage> {
    const admitted = await mesh.origin.manager.enqueueLegIfAbsent(createOrderedSend(seq), 'hold');
    expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
    await exchangeFor(mesh, 200, sent);
    return admitted.message;
}

async function exchangeFor(mesh: LayoutMesh, totalMs: number, sent: TransportCopy[]): Promise<void> {
    sent.push(...await exchangeUntilQuiet(mesh));
    for (let elapsedMs = 0; elapsedMs < totalMs; elapsedMs += 50) {
        await vi.advanceTimersByTimeAsync(50);
        sent.push(...await exchangeUntilQuiet(mesh));
    }
}

/** Exchanges until `d` delivered two messages, or the settle window ends. */
async function exchangeUntilDelivered(mesh: LayoutMesh, sent: TransportCopy[]): Promise<readonly ALMessage[]> {
    const d = mesh.peers.get('d')!;
    for (let elapsedMs = 0; elapsedMs < SETTLE_MS && d.delivered.length < 2; elapsedMs += 50) {
        await exchangeFor(mesh, 50, sent);
    }
    return d.delivered;
}

function readCopiesTo(sent: readonly TransportCopy[], peerId: string, message: ALMessage): number {
    return sent.filter((copy) => copy.toPeerId === peerId && copy.message.id.msgId === message.id.msgId).length;
}

function createOrderedSend(seq: number): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'chat', resourceId: `feed-${seq}`, contextId: ORIGIN_ROOM.groupId },
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: { seq },
        options: {
            ack: 'none',
            reliability: 'at-least-once',
            ttlMs: 30_000,
            traceId: `trace-feed-${seq}`,
            groupRef: ORIGIN_ROOM,
            ordering: { orderingKey: 'feed', seq }
        }
    });
}
