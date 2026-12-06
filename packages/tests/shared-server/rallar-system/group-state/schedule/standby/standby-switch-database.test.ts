import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import { decodeViewInvalidationMessage } from '@shared/api/views/view-invalidation.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { GuestTransferCommand } from '@shared/api/room-guests/guest-transfer-command.ts';
import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { decodeGroupSessionDeadline, toSessionSeatSettlement } from '@shared-server/rallar-system/group-state/schedule/group-session-deadline.ts';
import { toGuestBookingCommand } from '@shared-server/rallar-system/group-state/schedule/reservations/guest-booking-command.ts';
import { RuntimeStateWriteConflictError } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import { expect, it } from 'vitest';
import { commitMutation, prepareMutation, requireMutationWrite, retryMutation, seedRetentionRoom } from '../../retention/group-retention-database-fixture.ts';
import { createScheduledFixture, prepareForAccount, ref } from '../group-session-database-fixture.ts';

it('commits a reviewed standby queue switch across two rooms and rolls the losing destination back', async () => {
    const fixture = await createScheduledFixture(120_000, false, false, { liveStandby: true });
    const destination = { ...ref, groupId: 'second-session' };
    const player = 'traveller';
    try {
        const create = await prepareMutation(fixture, mutationDescriptor({
            operation: 'createGroup', scope: destination, groupId: destination.groupId, request: {
                requestId: 'create-second-session', groupId: destination.groupId, displayName: 'Second session',
                kind: 'room', joinMode: 'open', maxMembers: 2, createdByPrincipalId: 'owner', actorPrincipalId: 'owner',
                retention: { mode: 'temporary' }, scheduledStartAtEpochMs: fixture.nowEpochMs + 120_000, liveStandby: true
            }
        }));
        await commitMutation(fixture, requireMutationWrite(create.computed));
        const confirm = (room: GroupRef, requestId: string, previousStandbyRoom?: GroupRef) => prepareForAccount(fixture, player, mutationDescriptor({
            operation: 'changeGroupSession', scope: room, groupId: room.groupId, request: {
                requestId, actorPrincipalId: player, action: 'confirm-standby', expectedScheduleRevision: 1,
                startsAtEpochMs: null, ...(previousStandbyRoom && { previousStandbyRoom })
            }
        }));
        const first = await confirm(ref, 'first-queue');
        const racing = await confirm(destination, 'racing-queue');
        await commitMutation(fixture, requireMutationWrite(first.computed));
        await expect(commitMutation(fixture, requireMutationWrite(racing.computed))).rejects.toThrow();
        expect((await fixture.repository.findSessionReservationsEntry(destination))?.value.waitlist).toBeUndefined();
        const switched = await confirm(destination, 'reviewed-queue', ref);
        await commitMutation(fixture, requireMutationWrite(switched.computed));
        expect((await fixture.repository.findSessionReservationsEntry(ref))?.value.waitlist ?? []).toEqual([]);
        expect((await fixture.repository.findSessionReservationsEntry(destination))?.value.waitlist)
            .toContainEqual(expect.objectContaining({ principalId: player, state: 'standby-offered' }));
        expect((await fixture.repository.readStandbySlots(ref, [player]))[0]?.stored?.value.queue).toEqual(destination);
        // The deadline worker has not cleaned the offered row in the second room.
        fixture.nowEpochMs += 180_000;
        const next = await confirm(ref, 'switch-after-expiry');
        await commitMutation(fixture, requireMutationWrite(next.computed));
        expect((await fixture.repository.readStandbySlots(ref, [player]))[0]?.stored?.value.queue).toEqual(ref);
    } finally {
        await fixture.storage.close();
    }
});

it.each(['archived','deleted'] as const)('recovers standby from a %s source without asking the player to release it', async state => {
    const fixture = await createScheduledFixture(120_000,false,false,{liveStandby:true});
    const player = 'standby-traveller';
    try {
        const confirm = (room:GroupRef) => prepareForAccount(fixture,player,mutationDescriptor({
            operation:'changeGroupSession',scope:room,groupId:room.groupId,request:{
                actorPrincipalId:player,action:'confirm-standby',expectedScheduleRevision:1,startsAtEpochMs:null,requestId:crypto.randomUUID()
            }
        }));
        await commitMutation(fixture,requireMutationWrite((await confirm(ref)).computed));
        const archive = await prepareMutation(fixture,mutationDescriptor({operation:'updateGroup',scope:ref,groupId:ref.groupId,
            request:{requestId:'archive-standby',actorPrincipalId:'owner',status:'archived'}}));
        await commitMutation(fixture,requireMutationWrite(archive.computed));
        if (state==='deleted') {
            fixture.nowEpochMs += 604_800_000;
            const ingress = fixture.retention.capture({groupRef:ref,requestId:'remove-standby',observedAtEpochMs:fixture.nowEpochMs});
            const read = await fixture.retention.read(ingress,{attemptCount:1,traceId:'standby-retirement'});
            await fixture.storage.sql.begin(sql=>fixture.retention.write(sql,fixture.retention.compute(read)));
        }
        const next = {...ref,groupId:'next-standby'};
        const created = await prepareMutation(fixture,mutationDescriptor({operation:'createGroup',scope:next,groupId:next.groupId,request:{
            requestId:'create-next',groupId:next.groupId,displayName:'Next',createdByPrincipalId:'owner',actorPrincipalId:'owner',
            maxMembers:2,joinMode:'open',kind:'room',retention:{mode:'temporary'},scheduledStartAtEpochMs:fixture.nowEpochMs+120_000,liveStandby:true
        }}));
        await commitMutation(fixture,requireMutationWrite(created.computed));
        expect((await fixture.mutations.sessionDirectory.read(next,player))?.previousStandbyRoom).toBeUndefined();
        const planned = requireMutationWrite((await confirm(next)).computed);
        if (state === 'archived') {
            // A concurrent deletion changes the observed source before the proposed switch commits.
            const remove = await prepareMutation(fixture,mutationDescriptor({operation:'updateGroup',scope:ref,groupId:ref.groupId,
                request:{requestId:'delete-archived-source',actorPrincipalId:'owner',status:'deleted'}}));
            await commitMutation(fixture,requireMutationWrite(remove.computed));
            await expect(commitMutation(fixture,planned)).rejects.toThrow(RuntimeStateWriteConflictError);
            expect((await fixture.repository.findSessionReservationsEntry(next))?.value.waitlist).toBeUndefined();
            await commitMutation(fixture,requireMutationWrite((await confirm(next)).computed));
        } else {
            await commitMutation(fixture,planned);
        }
        expect((await fixture.repository.readStandbySlots(next,[player]))[0]?.stored?.value.queue).toEqual(next);
    } finally {
        await fixture.storage.close();
    }
});

it('protects a concurrently acquired managed-lobby seat until the player reviews and accepts its release', async () => {
    const fixture = await createScheduledFixture(120_000, false, false, { liveStandby: true });
    const previousRoom = { ...ref, groupId: 'other-lobby' };
    const player = 'standby-holder';
    try {
        await seedRetentionRoom(fixture, previousRoom, { returnWindowMs: 120_000, claimWindowMs: 60_000 });
        const prepareSeat = (requestId: string, action: 'confirm-standby' | 'accept-standby', offerRevision?: number, previousSeatRoom?: typeof ref) =>
            prepareForAccount(fixture, player, mutationDescriptor({
                operation: 'changeGroupSession', scope: ref, groupId: ref.groupId,
                request: { requestId, actorPrincipalId: player, action, expectedScheduleRevision: 1, startsAtEpochMs: null,
                    ...(offerRevision && { offerRevision }), ...(previousSeatRoom && { previousSeatRoom }) }
            }));
        const commit = async (prepared: Awaited<ReturnType<typeof prepareSeat>>) => commitMutation(fixture, requireMutationWrite(prepared.computed));
        await commit(await prepareSeat('confirm', 'confirm-standby'));
        const offer = await fixture.mutations.sessionDirectory.read(ref, player);
        expect(offer?.participation).toBe('standby-offered');
        const stale = await prepareSeat('accept-old-view', 'accept-standby', offer?.offer?.revision);
        await commit(await prepareForAccount(fixture, player, mutationDescriptor({ operation: 'joinGroup',
            groupId: previousRoom.groupId, scope: previousRoom, request: { requestId: 'arrive-old', actorPrincipalId: player } })));
        await expect(commit(stale)).rejects.toThrow(RuntimeStateWriteConflictError);
        expect((await fixture.repository.findLobbyCommitmentEntry(ref, player))?.value.seat?.roomRef).toEqual(previousRoom);
        expect((await fixture.mutations.sessionDirectory.read(ref, player))?.previousSeatRoom).toEqual(previousRoom);
        await commit(await prepareSeat('accept-new-view', 'accept-standby', offer?.offer?.revision, previousRoom));
        expect((await fixture.repository.findGroupLobbyEntry(previousRoom))?.value.seats.map(row => row.principalId)).not.toContain(player);
        const accepted = await fixture.mutations.sessionDirectory.read(ref, player);
        expect(accepted?.participation).toBe('standby-accepted');
        expect((await fixture.repository.findLobbyCommitmentEntry(ref, player))?.value.seat).toMatchObject({
            roomRef: ref, deadlineEpochMs: accepted?.entryByEpochMs
        });
        const rejoin = mutationDescriptor({ operation: 'joinGroup' as const, groupId: previousRoom.groupId,
            scope: previousRoom, request: { requestId: 'try-another-seat', actorPrincipalId: player } });
        await expect(prepareForAccount(fixture, player, rejoin)).rejects.toThrow('Release the existing lobby seat');
        expect((await fixture.repository.findLobbyCommitmentEntry(ref, player))?.value.seat?.roomRef).toEqual(ref);
    } finally { await fixture.storage.close(); }
});

it('offers the vacated managed seat to the waiting standby player in the source session', async () => {
    const fixture = await createScheduledFixture(120_000, true, false, { liveStandby: true });
    const destination = { ...ref, groupId: 'destination' };
    const prepare = (room: GroupRef, player: string, action: 'confirm-standby' | 'accept-standby',
        offerRevision?: number, previousSeatRoom?: GroupRef) =>
        prepareForAccount(fixture, player, mutationDescriptor({
            operation: 'changeGroupSession', scope: room, groupId: room.groupId, request: {
                requestId: crypto.randomUUID(), actorPrincipalId: player, expectedScheduleRevision: 1,
                startsAtEpochMs: null, action, offerRevision, previousSeatRoom
            }
        }));
    const commit = async (prepared: Awaited<ReturnType<typeof prepare>>) =>
        commitMutation(fixture, requireMutationWrite(prepared.computed));
    const sessionNotices = async () => {
        const rows = await fixture.storage.sql<{ ri_resource: string; }[]>`
            select ri_resource from resource_inbox where ri_topic_id = ${AppTopics.viewInvalidated}
        `;
        return rows.map(row => decodeViewInvalidationMessage(decodePersistedALMessage(row.ri_resource)))
            .filter(notice => notice.resource === 'sessions' && notice.principalId === 'bob');
    };
    try {
        const created = await prepareMutation(fixture, mutationDescriptor({
            operation: 'createGroup', scope: destination, groupId: destination.groupId, request: {
                requestId: 'create-destination', groupId: destination.groupId, displayName: 'Destination',
                createdByPrincipalId: 'owner', actorPrincipalId: 'owner', maxMembers: 2, joinMode: 'open',
                kind: 'room', retention: { mode: 'temporary' }, scheduledStartAtEpochMs: fixture.nowEpochMs + 120_000,
                liveStandby: true
            }
        }));
        await commitMutation(fixture, requireMutationWrite(created.computed));
        const joined = await prepareForAccount(fixture, 'alice', mutationDescriptor({
            operation: 'joinGroup', scope: ref, groupId: ref.groupId, request: { requestId: 'join', actorPrincipalId: 'alice' }
        }));
        await commitMutation(fixture, requireMutationWrite(joined.computed));
        await commit(await prepare(ref, 'bob', 'confirm-standby'));
        expect((await fixture.mutations.sessionDirectory.read(ref, 'bob'))?.participation).toBe('standby-waiting');
        await commit(await prepare(destination, 'alice', 'confirm-standby'));
        const offered = await fixture.mutations.sessionDirectory.read(destination, 'alice');
        if (!offered?.offer) throw new Error('Destination must offer Alice its free place.');
        const acceptance = await prepare(destination, 'alice', 'accept-standby', offered.offer.revision, ref);
        await commit(await prepare(ref, 'charlie', 'confirm-standby'));
        const previousNotices = new Set((await sessionNotices()).map(notice => notice.changeId));
        await expect(commit(acceptance)).rejects.toThrow(RuntimeStateWriteConflictError);
        expect((await fixture.mutations.sessionDirectory.read(destination, 'alice'))?.participation).toBe('standby-offered');
        await commitMutation(fixture, requireMutationWrite(await retryMutation(fixture, acceptance.ingress)));
        expect((await fixture.repository.findGroupLobbyEntry(ref))?.value.seats.map(row => row.principalId)).not.toContain('alice');
        expect((await fixture.mutations.sessionDirectory.read(ref, 'bob'))?.participation).toBe('standby-offered');
        expect((await fixture.mutations.sessionDirectory.read(ref, 'charlie'))?.participation).toBe('standby-waiting');
        expect((await sessionNotices()).some(notice => !previousNotices.has(notice.changeId))).toBe(true);
        expect(await fixture.mutations.sessionDirectory.read(ref, 'alice')).toMatchObject({ participation: 'none', canEnter: false });
        await commit(await prepare(ref, 'alice', 'confirm-standby'));
        expect(await fixture.mutations.sessionDirectory.read(ref, 'alice')).toMatchObject({ participation: 'standby-waiting', canEnter: false });
        expect((await retryMutation(fixture, acceptance.ingress)).outcome).toBe('replay');
    } finally {
        await fixture.storage.close();
    }
});

it('replaces a reviewed ordinary seat while settling an earlier standby seat whose worker is delayed', async () => {
    const fixture = await createScheduledFixture(120_000, false, false, { liveStandby: true });
    const expiredRoom = { ...ref, groupId: 'earlier-session' };
    const ordinaryRoom = { ...ref, groupId: 'ordinary-lobby' };
    const player = 'traveller';
    const submit = async (room: GroupRef, action: 'confirm-standby' | 'accept-standby', offerRevision?: number, previousSeatRoom?: GroupRef) => {
        const prepared = await prepareForAccount(fixture, player, mutationDescriptor({
            operation: 'changeGroupSession', scope: room, groupId: room.groupId, request: {
                requestId: crypto.randomUUID(), actorPrincipalId: player, action, expectedScheduleRevision: 1,
                startsAtEpochMs: null, offerRevision, previousSeatRoom
            }
        }));
        const write = requireMutationWrite(prepared.computed);
        await commitMutation(fixture, write);
        return write;
    };
    try {
        // SQL uses wall time for visibility. Issue the earlier seat in the past so that its
        // ephemeral account lease expires while its durable scheduled row still awaits settlement.
        const now = fixture.nowEpochMs;
        fixture.nowEpochMs -= 120_000;
        const created = await prepareMutation(fixture, mutationDescriptor({
            operation: 'createGroup', scope: expiredRoom, groupId: expiredRoom.groupId, request: {
                requestId: 'create-earlier', groupId: expiredRoom.groupId, displayName: 'Earlier session',
                createdByPrincipalId: 'owner', actorPrincipalId: 'owner', maxMembers: 3, joinMode: 'open',
                kind: 'room', retention: { mode: 'temporary' }, scheduledStartAtEpochMs: now, liveStandby: true
            }
        }));
        await commitMutation(fixture, requireMutationWrite(created.computed));
        await submit(expiredRoom, 'confirm-standby');
        const earlier = await fixture.mutations.sessionDirectory.read(expiredRoom, player);
        const accepted = await submit(expiredRoom, 'accept-standby', earlier?.offer?.revision);
        const notice = accepted.outboxWrites.map(row => JSON.parse(JSON.parse(row.entry.resource).payload.resource))
            .find(payload => payload.kind === 'seat-settlement');
        const deadline = decodeGroupSessionDeadline(notice);
        if (deadline.kind !== 'seat-settlement') throw new Error('Accepted seat must schedule entry expiry.');
        fixture.nowEpochMs = now;
        const ingress = await fixture.mutations.captureSessionSeatDeadlineMutationIngress(toSessionSeatSettlement(deadline), now);
        const delayed = requireMutationWrite(await retryMutation(fixture, ingress));
        expect((await fixture.repository.findSessionReservationsEntry(expiredRoom))?.value.waitlist)
            .toContainEqual(expect.objectContaining({ principalId: player, state: 'standby-accepted', expiresAtEpochMs: expect.any(Number) }));
        await seedRetentionRoom(fixture, ordinaryRoom, { returnWindowMs: 120_000, claimWindowMs: 60_000 });
        const joined = await prepareForAccount(fixture, player, mutationDescriptor({
            operation: 'joinGroup', scope: ordinaryRoom, groupId: ordinaryRoom.groupId,
            request: { requestId: 'join-ordinary', actorPrincipalId: player }
        }));
        await commitMutation(fixture, requireMutationWrite(joined.computed));
        await submit(ref, 'confirm-standby');
        const offer = await fixture.mutations.sessionDirectory.read(ref, player);
        expect(offer?.previousSeatRoom).toEqual(ordinaryRoom);
        await submit(ref, 'accept-standby', offer?.offer?.revision, ordinaryRoom);
        await expect(commitMutation(fixture, delayed)).rejects.toThrow(RuntimeStateWriteConflictError);
        const refreshed = await retryMutation(fixture, ingress);
        if (refreshed.outcome === 'write') await commitMutation(fixture, refreshed);
        expect((await fixture.repository.readStandbySlots(ref, [player]))[0]?.stored?.value).toMatchObject({ queue: null, seat: ref });
        expect((await fixture.repository.findGroupLobbyEntry(ordinaryRoom))?.value.seats.map(row => row.principalId)).not.toContain(player);
        expect((await fixture.repository.findSessionReservationsEntry(expiredRoom))?.value.waitlist ?? [])
            .not.toContainEqual(expect.objectContaining({ principalId: player, state: 'standby-accepted' }));
        expect((await fixture.repository.findLobbyCommitmentEntry(ref, player))?.value.seat?.roomRef).toEqual(ref);
    } finally {
        await fixture.storage.close();
    }
});

it('moves a held standby seat and its commitment to the new device without extending the entry deadline', async () => {
    const fixture = await createScheduledFixture(120_000, false, true, { liveStandby: true });
    const sender = 'guest-' + '1'.repeat(64);
    const recipient = 'guest-' + '2'.repeat(64);
    const digest = '9'.repeat(64);
    const mutate = async (principalId: string, decision: GuestTransferCommand | { action: 'confirm-standby' } |
        { action: 'accept-standby'; offerRevision: number } | { action: 'claim'; guestTransport: { sessionId: string; accessTokenDigest: string } }) => {
        const command = toGuestBookingCommand({ ...decision, principalId, roomRef: ref, requestId: crypto.randomUUID(), expectedScheduleRevision: 1 });
        const ingress = await fixture.mutations.captureGuestMembershipMutationIngress(command, fixture.nowEpochMs);
        return commitMutation(fixture, requireMutationWrite(await retryMutation(fixture, ingress)));
    };
    try {
        await mutate(sender, { action: 'confirm-standby' });
        const offered = await fixture.mutations.sessionDirectory.read(ref, sender, 'guest-booking');
        if (!offered?.offer) throw new Error('The free seat should be offered immediately.');
        await mutate(sender, { action: 'accept-standby', offerRevision: offered.offer.revision });
        const accepted = await fixture.mutations.sessionDirectory.read(ref, sender, 'guest-booking');
        expect(accepted?.entryByEpochMs).toBeGreaterThan(fixture.nowEpochMs);
        await mutate(sender, { action: 'issue-transfer', transferDigest: digest, windowMs: 300_000 });
        fixture.nowEpochMs += 20_000;
        await mutate(recipient, { action: 'redeem-transfer', transferDigest: digest });
        const moved = await fixture.mutations.sessionDirectory.read(ref, recipient, 'guest-booking');
        expect(moved?.entryByEpochMs).toBe(accepted?.entryByEpochMs);
        expect(await fixture.repository.findLobbyCommitmentEntry(ref, sender)).toBeUndefined();
        expect((await fixture.mutations.sessionDirectory.read(ref, sender, 'guest-booking'))?.participation).toBe('transferred');
        expect((await fixture.repository.findLobbyCommitmentEntry(ref, recipient))?.value.seat).toMatchObject({ roomRef: ref, deadlineEpochMs: accepted?.entryByEpochMs });
        const entered = { action: 'claim' as const, guestTransport: { sessionId: 'guest-session-' + '6'.repeat(64), accessTokenDigest: 'A'.repeat(43) } };
        await expect(mutate(sender, entered)).rejects.toThrow();
        await mutate(recipient, entered);
        const member = (await fixture.repository.readSnapshot(ref))?.members.find(row => row.principalId === recipient);
        expect(member?.guestLease?.bookingSessionId).toBe(entered.guestTransport.sessionId);
    } finally { await fixture.storage.close(); }
});

it('redeems a standby transfer when the recipient’s previous queue offer expired before its worker ran', async () => {
    const fixture = await createScheduledFixture(120_000, false, true, { liveStandby: true });
    const previous = { ...ref, groupId: 'earlier-queue' };
    const sender = 'guest-' + '4'.repeat(64);
    const recipient = 'guest-' + '5'.repeat(64);
    const code = '7'.repeat(64);
    const submit = async (roomRef: GroupRef, principalId: string, decision: GuestTransferCommand | { action: 'confirm-standby' }) => {
        const command = toGuestBookingCommand({ roomRef, principalId, requestId: crypto.randomUUID(), expectedScheduleRevision: 1, ...decision });
        const ingress = await fixture.mutations.captureGuestMembershipMutationIngress(command, fixture.nowEpochMs);
        return commitMutation(fixture, requireMutationWrite(await retryMutation(fixture, ingress)));
    };
    try {
        const created = await prepareMutation(fixture, mutationDescriptor({
            operation: 'createGroup', scope: previous, groupId: previous.groupId, request: {
                requestId: 'create-old-queue', groupId: previous.groupId, displayName: 'Old queue',
                createdByPrincipalId: 'owner', actorPrincipalId: 'owner', maxMembers: 2, joinMode: 'open',
                kind: 'room', retention: { mode: 'temporary' }, scheduledStartAtEpochMs: fixture.nowEpochMs + 120_000,
                liveStandby: true, guestBooking: true
            }
        }));
        await commitMutation(fixture, requireMutationWrite(created.computed));
        await submit(previous, recipient, { action: 'confirm-standby' });
        await submit(previous, recipient, { action: 'issue-transfer', transferDigest: '9'.repeat(64), windowMs: 300_000 });
        const older = await fixture.mutations.sessionDirectory.read(previous, recipient, 'guest-booking');
        if (!older?.offer) throw new Error('Previous room must publish an offer.');
        fixture.nowEpochMs = older.offer.expiresAtEpochMs - 1_000;
        await submit(ref, sender, { action: 'confirm-standby' });
        await submit(ref, sender, { action: 'issue-transfer', transferDigest: code, windowMs: 300_000 });
        await expect(submit(ref, recipient, { action: 'redeem-transfer', transferDigest: code })).rejects.toThrow();
        fixture.nowEpochMs = older.offer.expiresAtEpochMs;
        await submit(ref, recipient, { action: 'redeem-transfer', transferDigest: code });
        expect((await fixture.repository.readStandbySlots(ref, [recipient]))[0]?.stored?.value.queue).toEqual(ref);
        expect((await fixture.repository.readStandbySlots(ref, [sender]))[0]?.stored).toBeNull();
        const released = (await fixture.repository.findSessionReservationsEntry(previous))?.value;
        expect(released?.pendingTransfers ?? []).toEqual([]);
        expect(released?.waitlist ?? []).not.toContainEqual(expect.objectContaining({ principalId: recipient, state: 'standby-offered' }));
    } finally {
        await fixture.storage.close();
    }
});
