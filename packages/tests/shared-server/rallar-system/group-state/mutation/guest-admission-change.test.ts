import { expect, it } from 'vitest';

import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import type { GroupMutationComputedWrite } from '@shared-server/rallar-system/group-state/mutation/group-mutation-contracts.ts';
import { toGroupGuestAdmissionCommand } from '@shared-server/rallar-system/group-state/mutation/membership/group-guest-admission.ts';
import {
    computeGuestAdmissionChange,
    readGuestAdmissionChange,
    type GuestAdmissionChange
} from '@shared-server/rallar-system/group-state/mutation/membership/guest-admission-change.ts';
import { transitionGroupMemberLifecycle } from '@shared-server/rallar-system/group-state/mutation/membership/transition-group-member-lifecycle.ts';
import { computeGroupMembershipWrite } from '@shared-server/rallar-system/group-state/mutation/write/compute-group-membership-write.ts';
import { GroupPresenceSummaryWork } from '@shared-server/rallar-system/group-state/presence/group-presence-summary-worker.ts';
import { GROUP_GUEST_SEAT_DEADLINE_TOPIC } from '@shared-server/rallar-system/group-state/schedule/group-guest-seat-deadline.ts';
import { RuntimeStateWriteConflictError } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';
import { decodeViewInvalidationMessage } from '@shared/api/views/view-invalidation.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { decodeCanonicalGroupPresenceSummaryEntry, GROUP_PRESENCE_SUMMARY_TOPIC } from '@shared/queuebox/GroupPresenceSummaryEntryContract.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { decideGroupSnapshotCausalRevision } from '@shared/repository/group-state-snapshot-revision.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';

import { createNearbyRoom, joinNearbyRoom, nearbyGuestSession } from '../../nearby/create-nearby-room.ts';
import { decodeGroupStateDeltaRow, readSummaryWork, toSummaryExpansion } from '../presence/group-presence-test-runtime.ts';
import {
    commitMutation,
    createRetentionDatabaseFixture,
    requireMutationWrite,
    RETENTION_REF,
    retryMutation,
    type RetentionDatabaseFixture
} from '../retention/group-retention-database-fixture.ts';

async function visitor(fixture: RetentionDatabaseFixture, kind: 'room' | 'event' = 'room', player = 'b') {
    const { issuer, dependencies } = await createNearbyRoom(fixture, RETENTION_REF, kind);
    const guest = await nearbyGuestSession(RETENTION_REF, player, fixture.nowEpochMs);
    const principalId = guest.clientId;
    const guestTransport = { sessionId: guest.sessionId, accessTokenDigest: await hashAuthSecret(guest.accessToken) };
    const expiresAtEpochMs = fixture.nowEpochMs + 30_000;
    const read = (action: GuestAdmissionChange.Input['action'], requestId: string = action) =>
        readGuestAdmissionChange(fixture.repository, {
            action,
            requestId,
            roomRef: RETENTION_REF,
            actor: action === 'approve' || action === 'decline' ? issuer : null,
            principalId,
            displayName: 'Visitor',
            guestTransport,
            expiresAtEpochMs,
            nowEpochMs: fixture.nowEpochMs,
            serviceId: 'guest-test',
            finishedRetentionMs: 3600000,
            traceId: 'trace'
        });
    async function prepare(action: GuestAdmissionChange.Input['action'], requestId?: string) {
        const result = computeGuestAdmissionChange(await read(action, requestId));
        if (typeof result === 'string') {
            throw new Error(result);
        }
        return result;
    }
    const session = () => dependencies.authSessions.findSessionBySessionIdEntry(guest.sessionId);
    return { read, prepare, session, guestTransport, principalId, expiresAtEpochMs, host: issuer.principalId };
}

function admissionNotices(write: GroupMutationComputedWrite) {
    return write.outboxWrites
        .filter(({ entry }) => entry.key.topicId === AppTopics.viewInvalidated)
        .map(({ entry }) => decodeViewInvalidationMessage(decodePersistedALMessage(entry.resource)))
        .filter(({ resource }) => resource === 'room-access' || resource === 'room-event-organizer');
}

async function publishedDelta(fixture: RetentionDatabaseFixture, change: GroupMutationComputedWrite) {
    const worker = new GroupPresenceSummaryWork({
        outboxQueueReader: new OutboxQueueReader(new InMemoryQueueBox()),
        recomputeDebounceMs: 0,
        recomputeMaxWaitMs: 0,
        runtimeRepository: fixture.runtime,
        now: () => fixture.nowEpochMs,
        serviceId: 'summary-worker',
        senderPeerId: 'ws-service'
    });
    const row = change.outboxWrites.find(({ entry }) => entry.key.topicId === GROUP_PRESENCE_SUMMARY_TOPIC);
    if (!row) {
        throw new Error('Missing group summary');
    }
    const command = decodeCanonicalGroupPresenceSummaryEntry(row.entry);
    const read = await readSummaryWork(worker, command, fixture.nowEpochMs);
    const computed = worker.compute(toSummaryExpansion(command, read));
    return decodeGroupStateDeltaRow(computed.downstreamOutboxWrites[0].entry);
}

it.each(['request', 'cancel', 'decline'] as const)('keeps the public roster stable as a guest %s expires', async (action) => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const guest = await visitor(fixture);
        const room = await fixture.repository.readSnapshot(RETENTION_REF);
        if (action !== 'request') {
            await commitMutation(fixture, await guest.prepare('request'));
        }
        const stamp = action + '-' + 'a'.repeat(64);
        const change = await guest.prepare(action, stamp);
        await commitMutation(fixture, change);
        const before = await fixture.repository.readSnapshot(RETENTION_REF);
        const after = await fixture.repository.readVersionedSnapshot(fixture.runtime, RETENTION_REF, guest.expiresAtEpochMs);
        if (!before || !after.snapshot) {
            throw new Error('Missing room snapshot');
        }
        expect(after.snapshot.causalRevision).toEqual(before.causalRevision);
        expect(before.group.rosterVersion).toEqual(room?.group.rosterVersion);
        const delta = await publishedDelta(fixture, change);
        expect(delta.event).toMatchObject({ eventType: 'group-updated', requestId: null, actor: { kind: 'service' } });
        expect(delta.members).toEqual([]);
        expect(JSON.stringify(delta)).not.toContain(guest.principalId);
        expect(JSON.stringify(delta)).not.toContain(stamp);
        expect(before.members.map((member) => member.principalId)).toEqual([guest.host]);
        expect(JSON.stringify(before)).not.toContain(stamp);
        expect(decideGroupSnapshotCausalRevision(before, after.snapshot)).toBe('duplicate');
    }
    finally {
        await fixture.storage.close();
    }
});

it.each(['room', 'event'] as const)('notifies only the %s owner once per pending guest change until approval', async (kind) => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const guest = await visitor(fixture, kind);
        const owner = { resource: 'room-access', groupId: RETENTION_REF.groupId, principalId: guest.host };
        for (const [index, action] of (['request', 'cancel', 'request', 'decline', 'request'] as const).entries()) {
            const change = await guest.prepare(action, action + index);
            expect(admissionNotices(change)).toMatchObject([owner]);
            await commitMutation(fixture, change);
        }
        const approval = await guest.prepare('approve');
        const expected = [owner, { ...owner, principalId: guest.principalId }];
        if (kind === 'event') {
            expected.push({ ...owner, resource: 'room-event-organizer' });
        }
        const notices = admissionNotices(approval);
        expect(notices).toHaveLength(expected.length);
        for (const notice of expected) {
            expect(notices).toContainEqual(expect.objectContaining(notice));
        }
    }
    finally {
        await fixture.storage.close();
    }
});

it.each(['room', 'event'] as const)('parks without granting access, then commits the lease, seat and transport in a guest %s', async (kind) => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const guest = await visitor(fixture, kind);
        const pending = await guest.prepare('request');
        expect(pending.event).toMatchObject({ eventType: 'group-updated', requestId: null, payload: {} });
        expect(pending.presenceAdmission).toBeNull();
        await commitMutation(fixture, pending);
        const parked = (await guest.read('approve')).read;
        expect(parked.targetMember).toMatchObject({ status: 'pending', joined: null, updated: { requestId: 'request' } });
        expect(parked.targetMemberEntry?.entry.expireAtTimestamp).toBe(guest.expiresAtEpochMs);
        expect(parked.targetMember?.guestLease).toBeUndefined();
        expect(parked.targetAdmission).toBeNull();
        expect(parked.group?.value.activeMemberCount).toBe(1);
        expect(await guest.session()).toBeUndefined();
        expect(JSON.stringify(await fixture.repository.readSnapshot(RETENTION_REF))).not.toContain(guest.guestTransport.accessTokenDigest);
        fixture.nowEpochMs += 100;
        const approval = await guest.prepare('approve');
        await commitMutation(fixture, approval);
        const delta = await publishedDelta(fixture, approval);
        expect(delta.members).toMatchObject([{ principalId: guest.principalId, status: 'active' }]);
        expect((await fixture.repository.readSnapshot(RETENTION_REF))?.members).toContainEqual(delta.members[0]);
        const admitted = (await guest.read('cancel')).read;
        const expiresAtEpochMs = fixture.nowEpochMs + ROOM_GUEST_LIFETIME_MS;
        expect(admitted.group?.value.activeMemberCount).toBe(2);
        expect(admitted.targetMemberEntry?.entry.expireAtTimestamp).toBe(NEVER_EXPIRE_AT_TIMESTAMP);
        expect(admitted.targetMember).toMatchObject({
            status: 'active',
            updated: { requestId: 'approve' },
            guestLease: { displayName: 'Visitor', admittedAtEpochMs: fixture.nowEpochMs, expiresAtEpochMs }
        });
        expect((await guest.session())?.value).toMatchObject({ ...guest.guestTransport, guestRoom: RETENTION_REF, expiresAtEpochMs });
        expect(approval.outboxWrites.some((write) => write.entry.key.topicId === GROUP_GUEST_SEAT_DEADLINE_TOPIC)).toBe(true);
        expect(computeGuestAdmissionChange(await guest.read('request', 'next'))).toBe('unavailable');
    }
    finally {
        await fixture.storage.close();
    }
});

it('withdraws or declines the same pending row, allows fresh consent and refuses expired approval', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const guest = await visitor(fixture);
        await commitMutation(fixture, await guest.prepare('request'));
        for (const action of ['decline', 'cancel'] as const) {
            await commitMutation(fixture, await guest.prepare(action));
            const decision = await guest.read('approve');
            expect(decision.read.targetMember?.status).toBe('left');
            expect(decision.read.targetMemberEntry?.entry.expireAtTimestamp).toBe(guest.expiresAtEpochMs);
            expect(computeGuestAdmissionChange(decision)).toBe('unavailable');
            await commitMutation(fixture, await guest.prepare('request', 'after-' + action));
        }
        const stale = await guest.prepare('approve');
        await commitMutation(fixture, await guest.prepare('request', 'fresh'));
        await expect(commitMutation(fixture, stale)).rejects.toBeInstanceOf(RuntimeStateWriteConflictError);
        fixture.nowEpochMs = guest.expiresAtEpochMs;
        expect(computeGuestAdmissionChange(await guest.read('approve'))).toBe('unavailable');
        expect(await guest.session()).toBeUndefined();
    }
    finally {
        await fixture.storage.close();
    }
});

it.each(
    [
        ['room', 'pending'],
        ['room', 'cancelled'],
        ['event', 'pending'],
        ['event', 'cancelled']
    ] as const
)('honours a private %s invitation with the same guest proof after a %s request', async (kind, status) => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const guest = await visitor(fixture, kind);
        await commitMutation(fixture, await guest.prepare('request'));
        if (status === 'cancelled') {
            await commitMutation(fixture, await guest.prepare('cancel'));
        }
        const joined = await joinNearbyRoom(fixture, RETENTION_REF);
        expect(joined.principalId).toBe(guest.principalId);
        const decision = await guest.read('approve');
        expect(decision.read.targetMember).toMatchObject({ status: 'active', invitationExpiresAtEpochMs: null });
        expect(decision.read.targetMemberEntry?.entry.expireAtTimestamp).toBe(NEVER_EXPIRE_AT_TIMESTAMP);
        expect(decision.read.group?.value.activeMemberCount).toBe(2);
        expect((await guest.session())?.value).toMatchObject(guest.guestTransport);
        expect(computeGuestAdmissionChange(decision)).toBe('unavailable');
    }
    finally {
        await fixture.storage.close();
    }
});

it('still requires a valid private invitation when the same guest already requested admission', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const guest = await visitor(fixture);
        await commitMutation(fixture, await guest.prepare('request'));
        const ingress = await fixture.mutations.captureGuestMembershipMutationIngress(
            toGroupGuestAdmissionCommand({
                roomRef: RETENTION_REF,
                principalId: guest.principalId,
                guestTransport: guest.guestTransport,
                requestId: 'invalid-invite',
                invitationVerifier: '2'.repeat(64)
            }),
            fixture.nowEpochMs
        );
        await expect(retryMutation(fixture, ingress)).rejects.toThrow(/invitation is unavailable/);
        expect(await guest.session()).toBeUndefined();
    }
    finally {
        await fixture.storage.close();
    }
});

it('accepts a verified voluntary invitation while a guest request is pending', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const guest = await visitor(fixture);
        await commitMutation(fixture, await guest.prepare('request'));
        await commitMutation(fixture, await guest.prepare('invite'));
        expect((await guest.session())?.value).toMatchObject(guest.guestTransport);
        expect(computeGuestAdmissionChange(await guest.read('approve'))).toBe('unavailable');
    }
    finally {
        await fixture.storage.close();
    }
});

it('fences the final seat against a competing manual admission', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const guest = await visitor(fixture, 'room', 'c');
        await commitMutation(fixture, await guest.prepare('request'));
        const approval = await guest.prepare('approve');
        await joinNearbyRoom(fixture, RETENTION_REF);
        await expect(commitMutation(fixture, approval)).rejects.toBeInstanceOf(RuntimeStateWriteConflictError);
        expect(computeGuestAdmissionChange(await guest.read('approve'))).toBe('full');
        expect(await guest.session()).toBeUndefined();
    }
    finally {
        await fixture.storage.close();
    }
});

it('rejects an ordinary membership grant that would activate a pending guest without its transport', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const guest = await visitor(fixture);
        await commitMutation(fixture, await guest.prepare('request'));
        const { command, read, facts } = await guest.read('decline');
        const pending = read.targetMember;
        if (!pending) {
            throw new Error('Expected pending guest');
        }
        expect(() =>
            computeGroupMembershipWrite({
                command: { ...command, operation: 'grantGroupAdmission' },
                read,
                facts,
                members: [transitionGroupMemberLifecycle(pending, 'active', pending.updated)],
                eventType: 'member-joined',
                publicationGrantEffects: [],
                subscriptionEffects: []
            })
        ).toThrow(/guest/i);
    }
    finally {
        await fixture.storage.close();
    }
});

it('keeps a ban on a pending guest after the request expires', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const guest = await visitor(fixture);
        await commitMutation(fixture, await guest.prepare('request'));
        const { command, read, facts } = await guest.read('decline', 'ban');
        const pending = read.targetMember;
        if (!pending) {
            throw new Error('Expected pending guest');
        }
        const ban = computeGroupMembershipWrite({
            command: { ...command, operation: 'banGroupMember' },
            read,
            facts,
            members: [transitionGroupMemberLifecycle(pending, 'banned', pending.updated)],
            eventType: 'member-banned',
            publicationGrantEffects: [],
            subscriptionEffects: []
        });
        await commitMutation(fixture, requireMutationWrite(ban));
        fixture.nowEpochMs = guest.expiresAtEpochMs;
        const next = await guest.read('request', 'fresh');
        expect(next.read.targetMemberEntry?.entry.expireAtTimestamp).toBe(NEVER_EXPIRE_AT_TIMESTAMP);
        await expect(joinNearbyRoom(fixture, RETENTION_REF)).rejects.toThrow(/banned/);
        expect(computeGuestAdmissionChange({
            ...next,
            input: { ...next.input, expiresAtEpochMs: fixture.nowEpochMs + 30_000 }
        })).toBe('unavailable');
        expect(await guest.session()).toBeUndefined();
    }
    finally {
        await fixture.storage.close();
    }
});

it('joins with prior consent and respects subsequent owner removal', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const guest = await visitor(fixture);
        await commitMutation(fixture, await guest.prepare('invite'));
        expect((await guest.session())?.value.clientId).toBe(guest.principalId);
        const owner = await nearbyGuestSession(RETENTION_REF, 'a', fixture.nowEpochMs);
        const remove = await fixture.mutations.captureMutationIngress(
            mutationDescriptor({
                operation: 'removeGroupMember',
                scope: RETENTION_REF,
                groupId: RETENTION_REF.groupId,
                targetPrincipalId: guest.principalId,
                request: { actorPrincipalId: owner.clientId, requestId: 'remove' }
            }),
            owner
        );
        await commitMutation(fixture, requireMutationWrite(await retryMutation(fixture, remove)));
        expect(await guest.session()).toBeUndefined();
        await expect(joinNearbyRoom(fixture, RETENTION_REF)).rejects.toThrow(/removed/);
        for (const action of ['request', 'approve', 'invite'] as const) {
            expect(computeGuestAdmissionChange(await guest.read(action, 'again-' + action))).toBe('unavailable');
        }
    }
    finally {
        await fixture.storage.close();
    }
});
