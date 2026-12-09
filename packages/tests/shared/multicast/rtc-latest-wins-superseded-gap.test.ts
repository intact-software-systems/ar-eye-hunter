import { describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALRepairControlMessage, parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALOutboundControlAdmissionResult } from '@shared/alm/outbound/control/read-al-outbound-recipient-proof.ts';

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
    type LayoutMesh,
    type SessionNextHops,
    type TransportCopy
} from './rtc-layout-mesh-fixture.ts';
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

describe('a latest-wins ordered track whose next sends to one first hop the carrier dropped while the other first hop got each', () => {
    useFakeClock();

    it('delivers the last replacement to the member behind the full channel: the superseded sequences are never owed to it', async () => {
        const mesh = createTreeMesh(STAR_TREE);
        const replaced = await sendBehindFullChannelToB(mesh);

        const carried = await exchangeOver(mesh, 10_000);

        expect(readControlEdges(carried)).toEqual([]);
        expect(readDelivered(mesh, 'b')).toEqual([1, replaced.at(-1)]);
        expect(readDelivered(mesh, 'c')).toEqual([1, 2, 3, 4]);
    });

    it('delivers the last replacement to a member below that first hop: it is served by the dropped send', async () => {
        const mesh = createTreeMesh(RELAY_TREE);
        const replaced = await sendBehindFullChannelToB(mesh);

        const carried = await exchangeOver(mesh, 10_000);

        expect(readControlEdges(carried)).toEqual([]);
        expect(readDelivered(mesh, 'b')).toEqual([1, replaced.at(-1)]);
        expect(readDelivered(mesh, 'd')).toEqual([1, replaced.at(-1)]);
        expect(readDelivered(mesh, 'c')).toEqual([1, 2, 3, 4]);
    });

    it('delivers a single replacement to the member behind the full channel while the other member got the superseded frame', async () => {
        const mesh = createTreeMesh(STAR_TREE);
        await enqueueAndDrain(mesh.origin.manager, createLatestWinsFrame(1));
        await exchangeUntilQuiet(mesh);
        const release = holdChannelFull(mesh, 'c');
        await enqueueAndDrain(mesh.origin.manager, createLatestWinsFrame(2));
        await exchangeUntilQuiet(mesh);
        await enqueueAndDrain(mesh.origin.manager, createLatestWinsFrame(3));
        release();
        await vi.advanceTimersByTimeAsync(5_000);

        const carried = await exchangeOver(mesh, 10_000);

        expect(readControlEdges(carried)).toEqual([]);
        expect(readDelivered(mesh, 'b')).toEqual([1, 2, 3]);
        expect(readDelivered(mesh, 'c')).toEqual([1, 3]);
    });
});

describe('a latest-wins ordered track whose superseded sequence a member asked repaired', () => {
    useFakeClock();

    it('names the other member past it: the targeted repair serves only the member that asked', async () => {
        const mesh = createTreeMesh(STAR_TREE);
        await enqueueAndDrain(mesh.origin.manager, createLatestWinsFrame(1));
        await exchangeUntilQuiet(mesh);
        const release = holdChannelFull(mesh, 'c');
        const superseded = createLatestWinsFrame(2);
        await enqueueAndDrain(mesh.origin.manager, superseded);
        await exchangeUntilQuiet(mesh);
        const copiesToB = readCopiesTo(mesh, 'b', superseded);
        expect((await requestRepairFromB(mesh, superseded)).kind).toBe('committed');
        await vi.advanceTimersByTimeAsync(200);
        expect(readCopiesTo(mesh, 'b', superseded)).toBe(copiesToB + 1);
        await exchangeUntilQuiet(mesh);
        await enqueueAndDrain(mesh.origin.manager, createLatestWinsFrame(3));
        release();
        await vi.advanceTimersByTimeAsync(5_000);

        const carried = await exchangeOver(mesh, 10_000);

        expect(readControlEdges(carried)).toEqual([]);
        expect(readDelivered(mesh, 'b')).toEqual([1, 2, 3]);
        expect(readDelivered(mesh, 'c')).toEqual([1, 3]);
    });
});

describe('a latest-wins ordered track whose relay tree changed between a superseded send and its replacement', () => {
    useFakeClock();

    it('names the members the dropped send served past it, though the new tree routes them through the first hop that got it', async () => {
        const mesh = createTreeMesh(DIAMOND_PREVIOUS, [DIAMOND_PREVIOUS, DIAMOND_PROMOTED]);
        await enqueueAndDrain(mesh.origin.manager, createLatestWinsFrame(1));
        await exchangeUntilQuiet(mesh);
        // Sequence 2 goes out over the old tree: its send to `b` serves `b`, `d` and `e`, and waits behind the full channel.
        const release = holdChannelFull(mesh, 'b');
        await enqueueAndDrain(mesh.origin.manager, createLatestWinsFrame(2));
        await exchangeUntilQuiet(mesh);
        // The new tree hangs `d` and `e` below `c`, whose send of sequence 2 completed.
        for (const sessionId of DIAMOND_SESSION_IDS) {
            acceptMeshLayout(mesh, sessionId, toPromotedLayout(DIAMOND_PROMOTED));
        }
        await enqueueAndDrain(mesh.origin.manager, createLatestWinsFrame(3));
        release();
        await vi.advanceTimersByTimeAsync(5_000);

        const carried = await exchangeOver(mesh, 10_000);

        expect(readControlEdges(carried)).toEqual([]);
        expect(readDelivered(mesh, 'b')).toEqual([1, 3]);
        expect(readDelivered(mesh, 'd')).toEqual([1, 3]);
        expect(readDelivered(mesh, 'e')).toEqual([1, 3]);
        expect(readDelivered(mesh, 'c')).toEqual([1, 2, 3]);
    });
});

/** The origin `a` with two first hops, `b` and `c`. */
const STAR_TREE = { a: ['b', 'c'], b: ['a'], c: ['a'] } as const;

/** The origin `a` with two first hops, `b` and `c`; `b` relays to `d`. */
const RELAY_TREE = { a: ['b', 'c'], b: ['a', 'd'], c: ['a'], d: ['b'] } as const;

/** Every session starts on `tree`; each edge of `openTrees` is open. */
function createTreeMesh(tree: SessionNextHops, openTrees: readonly SessionNextHops[] = [tree]): LayoutMesh {
    const sessionIds = Object.keys(tree);
    return createLayoutMesh({
        snapshot: createOriginSnapshot(sessionIds, 4),
        initialTree: tree,
        sessionIds,
        openEdgePeerIds: (sessionId) => toOpenEdgePeerIds(sessionId, openTrees),
        copyBudget: EXCHANGE_COPY_BUDGET
    });
}

/** Holds the origin's channel to `peerId` at its high watermark, so each send to it is dropped and retried. */
function holdChannelFull(mesh: LayoutMesh, peerId: string): () => void {
    const channel = mesh.origin.channels[peerId]!.channel;
    const health = channel.readHealth();
    const full = vi.spyOn(channel, 'readHealth').mockReturnValue({
        ...health,
        readyState: 'open',
        bufferedAmount: health.flowControl.highWatermarkBytes
    });
    return () => full.mockReturnValue({ ...health, readyState: 'open', bufferedAmount: 0 });
}

/**
 * Sequence 1 reaches everyone; then the channel to `b` is at its high watermark while sequences 2 to 4 go, each
 * replacing the one before, so each has a completed send to `c` and a retrying one to `b`. Returns those sequences.
 */
async function sendBehindFullChannelToB(mesh: LayoutMesh): Promise<readonly number[]> {
    await enqueueAndDrain(mesh.origin.manager, createLatestWinsFrame(1));
    await exchangeUntilQuiet(mesh);
    const release = holdChannelFull(mesh, 'b');
    const replaced = [2, 3, 4];
    for (const seq of replaced) {
        expect((await enqueueAndDrain(mesh.origin.manager, createLatestWinsFrame(seq))).verdict.kind).toBe('admitted');
        await exchangeUntilQuiet(mesh);
    }
    release();
    await vi.advanceTimersByTimeAsync(5_000);
    return replaced;
}

/** `b` asks the origin to send `message` again. */
async function requestRepairFromB(mesh: LayoutMesh, message: ALMessage): Promise<ALOutboundControlAdmissionResult> {
    return await mesh.origin.manager.acceptControlMessage(newALRepairControlMessage(
        { v: 4, msgId: `repair-${message.id.msgId}`, ts: Date.now(), senderId: 'b', traceId: message.id.traceId },
        { msgId: message.id.msgId, fromPeerId: 'b', toPeerId: 'a', reason: 'retransmit', observedAtEpochMs: Date.now() }
    ));
}

function readCopiesTo(mesh: LayoutMesh, peerId: string, message: ALMessage): number {
    return mesh.origin.channels[peerId]!.sent.filter((sent) => sent.id.msgId === message.id.msgId).length;
}

/** The sequences a member delivered, in order. */
function readDelivered(mesh: LayoutMesh, peerId: string): readonly (number | undefined)[] {
    return mesh.peers.get(peerId)!.delivered.map((message) => message.ordering?.seq);
}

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
