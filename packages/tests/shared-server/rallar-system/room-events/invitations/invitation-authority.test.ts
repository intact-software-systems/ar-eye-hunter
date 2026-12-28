import { expect, it } from 'vitest';

import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { readGuestParty, readInvitationEvent } from '@shared-server/rallar-system/room-events/invitations/invitation-authority.ts';
import type { RoomEventActor } from '@shared-server/rallar-system/room-events/room-event-command.ts';
import { RoomEventRepository } from '@shared-server/rallar-system/room-events/room-event-repository.ts';
import { changeRoomEvent } from '@shared/api/room-events/room-event.ts';

import {
    commitMutation,
    createRetentionDatabaseFixture,
    requireMutationWrite,
    RETENTION_REF,
    retryMutation,
    type RetentionDatabaseFixture
} from '../../group-state/retention/group-retention-database-fixture.ts';
import { createNearbyRoom, disconnectNearbyHost, joinNearbyRoom, nearbyGuestSession } from '../../nearby/create-nearby-room.ts';
import { commitEventChange } from '../commit-event-change.ts';
import { openAccountEvent } from './open-account-event.ts';

it('binds guest consent to the ordinary room roster, independent of presence and transaction fences', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const { issuer, dependencies } = await createNearbyRoom(fixture);
        const now = fixture.nowEpochMs;
        const first = await readGuestParty(dependencies, RETENTION_REF, now);
        expect(first).toMatchObject({ leader: issuer.principalId, members: [issuer.principalId], label: 'Private game' });
        expect(first?.fences).toHaveLength(1);
        expect(await readInvitationEvent(dependencies, RETENTION_REF, now)).toBeNull();
        const read = await fixture.repository.readSnapshotWithAuthorityGuard(RETENTION_REF);
        if (!read) {
            throw new Error('Expected the guest room');
        }
        await fixture.repository.advanceAuthorityFence(read.authorityGuard);
        await disconnectNearbyHost(fixture);
        expect((await readGuestParty(dependencies, RETENTION_REF, now))?.revision).toBe(first?.revision);
        expect(await readGuestParty(dependencies, RETENTION_REF, now + 30_000)).toBeNull();
        const visitor = await joinNearbyRoom(fixture, RETENTION_REF);
        const joined = await readGuestParty(dependencies, RETENTION_REF, now);
        expect(joined?.members).toEqual([issuer.principalId, visitor.principalId].sort());
        expect(joined?.revision).not.toBe(first?.revision);
        expect(await readGuestParty(dependencies, RETENTION_REF, now + 120_000)).toBeNull();
    }
    finally {
        await fixture.storage.close();
    }
});

it('does not restore prior consent when a join and departure produce the same guest roster', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const { dependencies } = await createNearbyRoom(fixture);
        const now = fixture.nowEpochMs;
        const initial = await readGuestParty(dependencies, RETENTION_REF, now);
        const guest = await joinNearbyRoom(fixture, RETENTION_REF);
        const departure = await fixture.mutations.captureMutationIngress(
            mutationDescriptor({
                scope: RETENTION_REF,
                groupId: RETENTION_REF.groupId,
                operation: 'upsertMember',
                targetPrincipalId: guest.principalId,
                request: { requestId: 'leave', actorPrincipalId: guest.principalId, status: 'left' }
            }),
            await nearbyGuestSession(RETENTION_REF, 'b', now)
        );
        await commitMutation(fixture, requireMutationWrite(await retryMutation(fixture, departure)));
        const current = await readGuestParty(dependencies, RETENTION_REF, now);
        expect(current?.members).toEqual(initial?.members);
        expect(current?.revision).not.toBe(initial?.revision);
    }
    finally {
        await fixture.storage.close();
    }
});

it('updates guest event capacity without changing consent until the organizer term changes', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const { issuer, dependencies } = await createNearbyRoom(fixture, RETENTION_REF, 'event');
        const now = fixture.nowEpochMs;
        const first = await readInvitationEvent(dependencies, RETENTION_REF, now);
        expect(first).toMatchObject({ organizer: issuer.principalId, title: 'Private game', available: 1, guestHosted: true, removed: [] });
        expect(first?.fences).toHaveLength(2);
        expect(await readGuestParty(dependencies, RETENTION_REF, now)).toBeNull();
        const visitor = await joinNearbyRoom(fixture, RETENTION_REF);
        expect(await readInvitationEvent(dependencies, RETENTION_REF, now)).toMatchObject({ revision: first?.revision, available: 0 });
        await handover(fixture, issuer, visitor);
        expect((await readInvitationEvent(dependencies, RETENTION_REF, now))?.organizer).toBe(visitor.principalId);
        await handover(fixture, visitor, issuer);
        const returned = await readInvitationEvent(dependencies, RETENTION_REF, now);
        expect(returned?.organizer).toBe(issuer.principalId);
        expect(returned?.revision).not.toBe(first?.revision);
    }
    finally {
        await fixture.storage.close();
    }
});

it('shares an account event without requiring organizer presence and rejects courts or expired lobbies', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        await openAccountEvent(fixture);
        const dependencies = { groups: fixture.repository, events: new RoomEventRepository(fixture.runtime) };
        const now = fixture.nowEpochMs;
        expect(await readInvitationEvent(dependencies, RETENTION_REF, now)).toMatchObject({
            organizer: fixture.owner.clientId,
            guestHosted: false,
            title: 'Private event',
            available: 1
        });
        expect(await readGuestParty(dependencies, RETENTION_REF, now)).toBeNull();
        expect(await readInvitationEvent(dependencies, { ...RETENTION_REF, groupId: 'court' }, now)).toBeNull();
        expect(await readInvitationEvent(dependencies, RETENTION_REF, now + 30_000)).toBeNull();
    }
    finally {
        await fixture.storage.close();
    }
});

it('returns the current moderation list even when removing a visitor makes space available again', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const { issuer, dependencies } = await createNearbyRoom(fixture, RETENTION_REF, 'event');
        const visitor = await joinNearbyRoom(fixture, RETENTION_REF);
        const before = (await dependencies.events.read(RETENTION_REF))?.value;
        if (!before) {
            throw new Error('Expected the guest event');
        }
        const command = { action: 'remove', targetId: visitor.principalId, rotateVerifier: '2'.repeat(64) } as const;
        const after = changeRoomEvent({ event: before, command, principalId: issuer.principalId, nowEpochMs: fixture.nowEpochMs });
        await commitEventChange(fixture, { before, after, command, actor: issuer });
        expect(await readInvitationEvent(dependencies, RETENTION_REF, fixture.nowEpochMs)).toMatchObject({
            available: 1,
            removed: [visitor.principalId]
        });
    }
    finally {
        await fixture.storage.close();
    }
});

async function handover(fixture: RetentionDatabaseFixture, organizer: RoomEventActor, recipient: RoomEventActor) {
    const events = new RoomEventRepository(fixture.runtime);
    const before = await events.read(RETENTION_REF);
    if (!before) {
        throw new Error('Expected the event');
    }
    const nowEpochMs = fixture.nowEpochMs;
    const offer = { action: 'offer-handover', recipientId: recipient.principalId } as const;
    const offered = changeRoomEvent({ event: before.value, principalId: organizer.principalId, command: offer, nowEpochMs, handoverWindowMs: 1000 });
    if (!offered.handover) {
        throw new Error('Expected an organizer offer');
    }
    await commitEventChange(fixture, { before: before.value, after: offered, actor: organizer, command: offer });
    const accept = { action: 'accept-handover', offerId: offered.handover.offerId } as const;
    const after = changeRoomEvent({ event: offered, principalId: recipient.principalId, command: accept, nowEpochMs });
    await commitEventChange(fixture, { before: offered, after, actor: recipient, command: accept });
}
