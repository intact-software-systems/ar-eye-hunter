import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import {
    newALBroadcastMessage,
    newALMulticastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { signPublication } from './multicast/rtc-publication-proof-fixtures.ts';
import { room, RtcEndpointFixture } from './rtc-endpoint-fixture.ts';
import { ROOM_PUBLICATION_CRYPTO } from './signature/publication-crypto-fixtures.ts';

const endpoints: RtcEndpointFixture[] = [];

afterEach(async () => {
    const outcomes = await Promise.allSettled(endpoints.splice(0).map((endpoint) => endpoint.close()));
    vi.restoreAllMocks();
    const failure = outcomes.find((outcome) => outcome.status === 'rejected');
    if (failure?.status === 'rejected') {
        throw toError(failure.reason);
    }
});

describe('RTC scoped snapshot-floor admission', () => {
    it('sends a receiver floor through actual origin admission and receives a NACK before receiver catch-up', async () => {
        const sender = new RtcEndpointFixture('sender', 'receiver');
        const receiver = new RtcEndpointFixture('receiver', 'sender');
        endpoints.push(sender, receiver);
        sender.connect(receiver);
        receiver.connect(sender);
        for (const endpoint of [sender, receiver]) {
            endpoint.observe(1);
            endpoint.observeOverlay(1);
        }
        const message = roomMessage(2);
        const result = await sender.multicast.enqueueIfAbsent(message);
        expect(result.verdict).toMatchObject({ kind: 'admitted', durable: false });
        await expect.poll(() => sender.nacks(message)).toEqual([expect.objectContaining({
            msgId: message.id.msgId,
            fromPeerId: 'receiver',
            toPeerId: 'sender',
            reason: 'not-yet-in-sync'
        })]);
        expect(sender.sent.find((sent) => sent.id.msgId === message.id.msgId)?.targets).toEqual(message.targets);
        expect(receiver.delivered).toEqual([]);
    });

    it.each(['missing-room', 'expired-session', 'removed-overlay'] as const)(
        'classifies origin %s authority before applying the receiver floor',
        async (failure) => {
            const sender = new RtcEndpointFixture('sender', 'receiver');
            endpoints.push(sender);
            if (failure !== 'missing-room') {
                sender.observe(1);
            }
            sender.observeOverlay(1);
            const key = toScopedOverlayId(room);
            if (failure === 'expired-session') {
                const snapshot = sender.groups.read(key)!;
                sender.groups.set(key, {
                    ...snapshot,
                    activeSessions: snapshot.activeSessions.map((session) =>
                        session.sessionId === 'sender' ? { ...session, expiresAtEpochMs: Date.now() } : session
                    )
                });
            }
            if (failure === 'removed-overlay') {
                sender.overlays.set(key, { ...sender.overlays.read(key)!, state: 'removed' });
            }
            expect((await sender.multicast.enqueueIfAbsent(roomMessage(2))).verdict).toMatchObject(
                failure === 'missing-room'
                    ? { kind: 'unroutable', reason: 'no-route' }
                    : { kind: 'refused', reason: 'unauthorized' }
            );
            expect(sender.sent).toEqual([]);
        }
    );

    it.each([undefined, 1, 2, 3])('checks receiver snapshot %s before delivery without an overlay', async (version) => {
        const sender = new RtcEndpointFixture('sender', 'receiver');
        const receiver = new RtcEndpointFixture('receiver', 'sender');
        endpoints.push(sender, receiver);
        sender.connect(receiver);
        receiver.connect(sender);
        if (version !== undefined) {
            receiver.observe(version);
        }
        const message = await signedRoomMessage(2);

        await sender.sendAndWaitForDelivery(message);

        if (version === undefined || version < 2) {
            expect(receiver.delivered).toEqual([]);
            await expect.poll(() => sender.nacks(message)).toEqual([expect.objectContaining({
                msgId: message.id.msgId,
                fromPeerId: 'receiver',
                toPeerId: 'sender',
                reason: 'not-yet-in-sync'
            })]);
            expect(receiver.sent).toHaveLength(1);
        }
        else {
            expect(receiver.delivered.map((entry) => entry.id.msgId)).toEqual([message.id.msgId]);
            expect(await sender.nacks(message)).toEqual([]);
        }
    });

    it('does not admit another scope or confuse overlay version with snapshot version', async () => {
        const sender = new RtcEndpointFixture('sender', 'receiver');
        const receiver = new RtcEndpointFixture('receiver', 'sender');
        endpoints.push(sender, receiver);
        sender.connect(receiver);
        receiver.connect(sender);
        receiver.observe(99, { ...room, workspaceId: 'elsewhere' });
        receiver.observe(1);
        receiver.observeOverlay(99);
        const message = await signedRoomMessage(2);

        await sender.sendAndWaitForDelivery(message);

        expect(receiver.delivered).toEqual([]);
        await expect.poll(() => sender.nacks(message)).toEqual([expect.objectContaining({ reason: 'not-yet-in-sync' })]);
    });

    it('admits the same message after snapshot advancement without dedup poisoning', async () => {
        const sender = new RtcEndpointFixture('sender', 'receiver');
        const receiver = new RtcEndpointFixture('receiver', 'sender');
        endpoints.push(sender, receiver);
        sender.connect(receiver);
        receiver.connect(sender);
        receiver.observe(1);
        const message = await signedRoomMessage(2);
        await sender.sendAndWaitForDelivery(message);
        expect(receiver.delivered).toEqual([]);

        receiver.observe(2);
        await sender.sendAndWaitForDelivery(message);
        await sender.sendAndWaitForDelivery(message);

        expect(receiver.delivered.map((entry) => entry.id.msgId)).toEqual([message.id.msgId]);
        await expect.poll(() => sender.nacks(message)).toEqual([expect.objectContaining({ reason: 'not-yet-in-sync' })]);
    });

    it('holds a room broadcast below its floor, and refuses it once the exact scope advances: no origin sends one unfrozen', async () => {
        const sender = new RtcEndpointFixture('sender', 'receiver');
        const receiver = new RtcEndpointFixture('receiver', 'sender');
        endpoints.push(sender, receiver);
        sender.connect(receiver);
        receiver.connect(sender);
        const message = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'data', contextId: 'room', resourceId: 'broadcast' },
            scope: 'room',
            typeId: 'data',
            resource: { value: 1 },
            options: {
                groupRef: room,
                minSnapshotVersion: 2,
                qos: { durability: { algo: 'volatile' } }
            }
        });
        receiver.observe(1);
        await sender.sendAndWaitForDelivery(message);
        expect(receiver.delivered).toEqual([]);
        await expect.poll(() => sender.nacks(message)).toEqual([expect.objectContaining({ fromPeerId: 'receiver', msgId: message.id.msgId })]);
        receiver.observe(2);
        await sender.sendAndWaitForDelivery(message);
        expect(receiver.delivered).toEqual([]);
        expect(await sender.nacks(message)).toHaveLength(1);
    });

    it('correlates rejection to the immediate forwarding peer while preserving original message identity', async () => {
        const forwarder = new RtcEndpointFixture('forwarder', 'receiver');
        const receiver = new RtcEndpointFixture('receiver', 'forwarder');
        endpoints.push(forwarder, receiver);
        forwarder.connect(receiver);
        receiver.connect(forwarder);
        const message = await signedRoomMessage(2);
        await forwarder.sendAndWaitForDelivery(message);
        expect(receiver.delivered).toEqual([]);
        await expect.poll(() => forwarder.nacks(message)).toEqual([expect.objectContaining({
            fromPeerId: 'receiver',
            toPeerId: 'forwarder',
            msgId: message.id.msgId,
            reason: 'not-yet-in-sync'
        })]);
        expect(receiver.sent).toHaveLength(1);
    });

    it('waits for no-floor room authority and then admits the same message', async () => {
        const sender = new RtcEndpointFixture('sender', 'receiver');
        const receiver = new RtcEndpointFixture('receiver', 'sender');
        endpoints.push(sender, receiver);
        sender.connect(receiver);
        receiver.connect(sender);
        const message = await signedRoomMessage(undefined);
        await sender.sendAndWaitForDelivery(message);
        expect(receiver.delivered).toEqual([]);
        receiver.observe(1);
        await sender.sendAndWaitForDelivery(message);
        expect(receiver.delivered.map((entry) => entry.id.msgId)).toEqual([message.id.msgId]);
    });

    it('forwards origin to relay to recipient through authorized server edges', async () => {
        const sender = new RtcEndpointFixture('sender', 'relay');
        const relay = new RtcEndpointFixture('relay', ['sender', 'receiver']);
        const receiver = new RtcEndpointFixture('receiver', 'relay');
        endpoints.push(sender, relay, receiver);
        sender.connect(relay);
        relay.connect(sender);
        relay.connect(receiver);
        receiver.connect(relay);
        for (const endpoint of [sender, relay, receiver]) {
            endpoint.observe(1, room, ['sender', 'relay', 'receiver']);
            endpoint.observeOverlay(1);
        }
        const message = roomMessage(undefined);
        const accepted = await sender.multicast.enqueueIfAbsent(message);
        expect(accepted.verdict).toMatchObject({ kind: 'admitted', durable: false });
        await expect.poll(() => receiver.delivered.map((entry) => entry.id.msgId)).toEqual([message.id.msgId]);
        expect(relay.delivered.map((entry) => entry.id.msgId)).toEqual([message.id.msgId]);
        expect(receiver.delivered[0].id.senderId).toBe('sender');
        expect(relay.sent.find((entry) => entry.id.msgId === message.id.msgId)?.forwarding?.nextHopPeerIds).toEqual(['receiver']);
    });

    it.each(['expired-session', 'foreign-overlay'] as const)(
        'rejects proven %s authority before delivery or control response',
        async (failure) => {
            const sender = new RtcEndpointFixture('sender', 'receiver');
            const receiver = new RtcEndpointFixture('receiver', 'sender');
            endpoints.push(sender, receiver);
            sender.connect(receiver);
            receiver.connect(sender);
            receiver.observe(1);
            receiver.observeOverlay(1);
            const key = toScopedOverlayId(room);
            const current = receiver.groups.read(key)!;
            receiver.groups.set(key, {
                ...current,
                activeSessions: current.activeSessions.map((session) =>
                    failure === 'expired-session' && session.sessionId === 'sender'
                        ? { ...session, expiresAtEpochMs: Date.now() }
                        : session
                )
            });
            if (failure === 'foreign-overlay') {
                const overlay = receiver.overlays.readAllValues()[0];
                receiver.overlays.set(overlay.overlayId, { ...overlay, groupRef: { ...room, workspaceId: 'elsewhere' } });
            }
            await sender.sendAndWaitForDelivery(await signedRoomMessage(undefined));
            expect(receiver.delivered).toEqual([]);
            expect(receiver.sent).toEqual([]);
        }
    );

    it('holds a copy behind the roster it was stamped with, then delivers it once the receiver reaches that roster', async () => {
        const { sender, receiver } = connectSenderAndReceiver();
        receiver.observe(1);
        const message = await signedRoomMessage(1, 2);

        await sender.sendAndWaitForDelivery(message);
        expect(receiver.delivered).toEqual([]);
        await expect.poll(() => sender.nacks(message)).toEqual([expect.objectContaining({ fromPeerId: 'receiver', reason: 'not-yet-in-sync' })]);

        observeRoster(receiver, 2, (snapshot) => snapshot);
        await sender.sendAndWaitForDelivery(message);
        expect(receiver.delivered.map((entry) => entry.id.msgId)).toEqual([message.id.msgId]);
    });

    it.each([
        {
            label: 'at the stamped roster with the sender member removed',
            held: 2,
            toSnapshot: (snapshot: GroupSnapshot) => withSenderRemoved(snapshot)
        },
        {
            label: 'beyond the stamped roster with no sender session',
            held: 3,
            toSnapshot: (snapshot: GroupSnapshot) => ({
                ...withSenderRemoved(snapshot),
                activeSessions: snapshot.activeSessions.filter((session) => session.sessionId !== 'sender')
            })
        }
    ])('NACKs a fenced sender $label and delivers nothing', async ({ held, toSnapshot }) => {
        const { sender, receiver } = connectSenderAndReceiver();
        observeRoster(receiver, held, toSnapshot);
        const message = await signedRoomMessage(2, 2);

        await sender.sendAndWaitForDelivery(message);

        expect(receiver.delivered).toEqual([]);
        await expect.poll(() => sender.nacks(message)).toEqual([expect.objectContaining({
            msgId: message.id.msgId,
            fromPeerId: 'receiver',
            toPeerId: 'sender',
            reason: 'membership-fenced'
        })]);
        expect(receiver.sent).toHaveLength(1);
    });

    it('does not use forged visit diagnostics to authorize a relay', async () => {
        const relay = new RtcEndpointFixture('relay', 'receiver');
        const receiver = new RtcEndpointFixture('receiver', 'relay');
        endpoints.push(relay, receiver);
        relay.connect(receiver);
        receiver.connect(relay);
        receiver.observe(1, room, ['sender', 'relay', 'receiver']);
        receiver.observeOverlay(1);
        const current = receiver.overlays.readAllValues()[0];
        receiver.overlays.set(current.overlayId, { ...current, nextHopSessionIds: ['sender'], overlayVersion: 2 });
        const message = await signPublication(ROOM_PUBLICATION_CRYPTO, { ...roomMessage(undefined), diagnostics: { visitedPeerIds: ['sender', 'relay'] } });
        await relay.sendAndWaitForDelivery(message);
        expect(receiver.delivered).toEqual([]);
        expect(receiver.sent).toEqual([]);
    });
});

interface ConnectedEndpoints {
    readonly sender: RtcEndpointFixture;
    readonly receiver: RtcEndpointFixture;
}

function connectSenderAndReceiver(): ConnectedEndpoints {
    const sender = new RtcEndpointFixture('sender', 'receiver');
    const receiver = new RtcEndpointFixture('receiver', 'sender');
    endpoints.push(sender, receiver);
    sender.connect(receiver);
    receiver.connect(sender);
    return { sender, receiver };
}

/** Within one group incarnation every roster change is also a snapshot change. */
function observeRoster(endpoint: RtcEndpointFixture, rosterVersion: number, toSnapshot: (snapshot: GroupSnapshot) => GroupSnapshot): void {
    endpoint.observe(rosterVersion);
    const key = toScopedOverlayId(room);
    const current = endpoint.groups.read(key)!;
    endpoint.groups.set(key, toSnapshot({ ...current, group: { ...current.group, rosterVersion } }));
}

function withSenderRemoved(snapshot: GroupSnapshot): GroupSnapshot {
    return {
        ...snapshot,
        members: snapshot.members.map((member) =>
            member.principalId === 'sender' && member.status === 'active' ? { ...member, status: 'removed', removed: member.updated } : member
        )
    };
}

/** An origin's room multicast as its RTC copies carry it: with the audience it froze at admission. */
/** The origin's room multicast as its RTC copies carry it: frozen at admission, bound to its expiry and signed. */
async function signedRoomMessage(minSnapshotVersion: number | undefined, rosterVersion?: number): Promise<ALMessage> {
    return await signPublication(ROOM_PUBLICATION_CRYPTO, roomMessage(minSnapshotVersion, rosterVersion));
}

function roomMessage(minSnapshotVersion: number | undefined, rosterVersion?: number): ALMessage {
    const message = newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'sender',
        route: { topicId: 'data', contextId: 'room', resourceId: 'record' },
        groupRef: room,
        typeId: 'data',
        resource: { value: 1 },
        options: {
            minSnapshotVersion,
            rosterVersion,
            qos: { durability: { algo: 'volatile' } }
        }
    });
    return toALFrozenMulticastMessage(
        { ...message, constraints: { ...message.constraints, expiresAtMs: message.id.ts + 30_000 } },
        { recipientPeerIds: ['relay', 'receiver'], snapshotVersion: 1 }
    );
}
