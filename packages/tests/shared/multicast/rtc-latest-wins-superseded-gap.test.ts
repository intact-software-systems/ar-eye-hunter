import { describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';

import { createLayoutMesh, exchangeOver, exchangeUntilQuiet, type LayoutMesh, type TransportCopy } from './rtc-layout-mesh-fixture.ts';
import { createOriginOverlay, createOriginSnapshot, enqueueAndDrain, useFakeClock } from './rtc-origin-overlay-fixture.ts';

/** The origin `a` and the member `b`, one edge between them. */
const PAIR_TREE = { a: ['b'], b: ['a'] } as const;

const EXCHANGE_COPY_BUDGET = 120;

describe('a member holding a position on a latest-wins ordered track whose next sequence was superseded unsent', () => {
    useFakeClock();

    it('delivers the replacement: the superseded sequence is never owed to it', async () => {
        const mesh = createPairMesh();
        const first = createLatestWinsFrame(1);
        await enqueueAndDrain(mesh.origin.manager, first);
        await exchangeUntilQuiet(mesh);
        const member = mesh.peers.get('b')!;
        expect(member.delivered.map((message) => message.id.msgId)).toEqual([first.id.msgId]);

        // The overlay is gone, so seq 2 is held; seq 3 replaces it before any carrier ran for it.
        mesh.origin.overlays.delete('room');
        const superseded = createLatestWinsFrame(2);
        const replacement = createLatestWinsFrame(3);
        expect((await mesh.origin.manager.enqueueLegIfAbsent(superseded, 'hold')).verdict.kind).toBe('admitted');
        expect((await mesh.origin.manager.enqueueLegIfAbsent(replacement, 'hold')).verdict.kind).toBe('admitted');
        mesh.origin.acceptOverlay(createOriginOverlay(PAIR_TREE.a, PAIR_TREE));
        await vi.advanceTimersByTimeAsync(200);

        const carried = await exchangeOver(mesh, 10_000);

        expect(readOriginCopies(mesh, superseded)).toBe(0);
        expect(readControlEdges(carried)).toEqual([]);
        expect(member.delivered.map((message) => message.id.msgId)).toEqual([first.id.msgId, replacement.id.msgId]);
    });

    it('delivers the last of a chain of replacements held behind the gap: none of the superseded is owed', async () => {
        const mesh = createPairMesh();
        const first = createLatestWinsFrame(1);
        await enqueueAndDrain(mesh.origin.manager, first);
        await exchangeUntilQuiet(mesh);
        const member = mesh.peers.get('b')!;

        mesh.origin.overlays.delete('room');
        const held = [createLatestWinsFrame(2), createLatestWinsFrame(3), createLatestWinsFrame(4)];
        for (const frame of held) {
            expect((await mesh.origin.manager.enqueueLegIfAbsent(frame, 'hold')).verdict.kind).toBe('admitted');
        }
        mesh.origin.acceptOverlay(createOriginOverlay(PAIR_TREE.a, PAIR_TREE));
        await vi.advanceTimersByTimeAsync(200);

        const carried = await exchangeOver(mesh, 10_000);

        expect(readControlEdges(carried)).toEqual([]);
        expect(member.delivered.map((message) => message.id.msgId)).toEqual([first.id.msgId, held[2]!.id.msgId]);
    });
});

describe('a member holding a position on a latest-wins ordered track whose next sends the carrier dropped under back pressure', () => {
    useFakeClock();

    it('delivers the last replacement: the dropped sequences it superseded are never owed to it', async () => {
        const mesh = createPairMesh();
        const first = createLatestWinsFrame(1);
        await enqueueAndDrain(mesh.origin.manager, first);
        await exchangeUntilQuiet(mesh);
        const member = mesh.peers.get('b')!;

        // The channel is at its high watermark: each send is dropped and retried, and each frame replaces the one before.
        const channel = mesh.origin.channels.b!.channel;
        const health = channel.readHealth();
        const full = vi.spyOn(channel, 'readHealth').mockReturnValue({
            ...health,
            readyState: 'open',
            bufferedAmount: health.flowControl.highWatermarkBytes
        });
        const replaced = [createLatestWinsFrame(2), createLatestWinsFrame(3), createLatestWinsFrame(4)];
        for (const frame of replaced) {
            expect((await enqueueAndDrain(mesh.origin.manager, frame)).verdict.kind).toBe('admitted');
        }
        full.mockReturnValue({ ...health, readyState: 'open', bufferedAmount: 0 });
        await vi.advanceTimersByTimeAsync(5_000);

        const carried = await exchangeOver(mesh, 10_000);

        expect(readControlEdges(carried)).toEqual([]);
        expect(member.delivered.map((message) => message.id.msgId)).toEqual([first.id.msgId, replaced[2]!.id.msgId]);
    });
});

function createPairMesh(): LayoutMesh {
    return createLayoutMesh({
        snapshot: createOriginSnapshot(['a', 'b'], 4),
        initialTree: PAIR_TREE,
        sessionIds: ['a', 'b'],
        openEdgePeerIds: (sessionId) => PAIR_TREE[sessionId as keyof typeof PAIR_TREE] ?? [],
        copyBudget: EXCHANGE_COPY_BUDGET
    });
}

/** Sequence `seq` of the origin's durable pose track: every frame replaces the one before it (one supersedence key). */
function createLatestWinsFrame(seq: number): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: { topicId: 'position', resourceId: 'pose', contextId: 'room' },
            groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
            typeId: 'position.frame.v1',
            resource: { seq },
            options: {
                reliability: 'at-least-once',
                ack: 'none',
                ttlMs: 30_000,
                seq,
                orderingKey: 'pose-track',
                qos: { durability: { algo: 'local-outbox' }, supersedence: { algo: 'latest-wins' } }
            }
        }
    );
}

function readOriginCopies(mesh: LayoutMesh, message: ALMessage): number {
    return mesh.origin.channels.b!.sent.filter((sent) => sent.id.msgId === message.id.msgId).length;
}

/** Each NACK the exchange carried, as its edge, its reason and the ranges it names. */
function readControlEdges(carried: readonly TransportCopy[]): readonly string[] {
    return carried.flatMap((copy) => {
        const control = parseALControlMessage(copy.message);
        if (control?.type !== 'nack') {
            return [];
        }
        const ranges = (control.payload.missingRanges ?? []).map((range) => `${range.from}-${range.to}`).join(',');
        return [`${copy.fromPeerId}>${copy.toPeerId} nack ${control.payload.reason} ${ranges}`];
    });
}
