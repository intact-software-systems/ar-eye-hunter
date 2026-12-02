import type { GroupRef } from "@shared/api/group-types.ts";
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import type { GroupMutationDescriptor } from '@shared-server/rallar-system/group-state/group-state-service-contracts.ts';
import { decodeGroupSessionDeadline, toSessionSeatSettlement } from '@shared-server/rallar-system/group-state/schedule/group-session-deadline.ts';
import { GROUP_SESSION_INTENTS_NAMESPACE, groupSessionIntentKey } from '@shared-server/rallar-system/group-state/schedule/group-session-intent-storage.ts';
import { toGuestBookingCommand } from '@shared-server/rallar-system/group-state/schedule/reservations/guest-booking-command.ts';
import { registerScheduledDeviceRetirement } from '@shared-server/rallar-system/group-state/schedule/seat-alerts/register-scheduled-device-retirement.ts';
import { RuntimeStateWriteConflictError } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { EventPushSubscription } from '@shared/api/room-events/room-event-alerts.ts';
import type { GuestTransferCommand } from '@shared/api/room-guests/guest-transfer-command.ts';
import { decodeViewInvalidationMessage } from '@shared/api/views/view-invalidation.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { SessionViewObservers } from '@shared/services/ws-queue-box-server/session-view-observers.ts';
import { describe, expect, it } from 'vitest';
import { createSqlServerAppInbox } from '../../../rallar-server/create-test-server-app-inbox.ts';
import { createAppInboxTestResilience } from '../../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { createTestAuthSession } from '../group-state-test-runtime.ts';
import {
    commitMutation,
    createRetentionDatabaseFixture,
    prepareMutation,
    requireMutationWrite,
    retryMutation,
    type RetentionDatabaseFixture
} from '../retention/group-retention-database-fixture.ts';

const ref = { applicationId: 'scheduled-tests', workspaceId: 'default', groupId: 'last-seat' };

async function createScheduledFixture(
    startOffsetMs = 3_600_000,
    managed = false,
    guestBooking = false,
    options: { joinMode?: 'open' | 'invite-only'; seatAlerts?: boolean; liveStandby?: boolean; } = {}
) {
    const fixture = await createRetentionDatabaseFixture({ capacity: { defaultMaxMembers: null, scheduledSeatAlertsEnabled: options.seatAlerts === true } });
    const create = await prepareMutation(
        fixture,
        mutationDescriptor({
            operation: 'createGroup',
            scope: ref,
            groupId: ref.groupId,
            request: {
                requestId: 'create-session',
                groupId: ref.groupId,
                displayName: 'Last seat',
                kind: 'room',
                joinMode: options.joinMode ?? 'open',
                maxMembers: 2,
                ...(managed ? { roomLobby: { returnWindowMs: 5000, claimWindowMs: 10000 } } : {}),
                createdByPrincipalId: 'owner',
                actorPrincipalId: 'owner',
                retention: { mode: 'temporary' },
                scheduledStartAtEpochMs: fixture.nowEpochMs + startOffsetMs,
                ...(guestBooking && { guestBooking: true }),
                ...(options.liveStandby && {liveStandby:true})
            }
        })
    );
    await commitMutation(fixture, requireMutationWrite(create.computed));
    return fixture;
}

async function prepareForAccount(fixture: RetentionDatabaseFixture, principalId: string, descriptor: GroupMutationDescriptor) {
    const session = createTestAuthSession(principalId);
    await new AuthSessionRepository(fixture.runtime).putSession(session);
    const ingress = await fixture.mutations.captureMutationIngress(descriptor, session);
    return { ingress, computed: await retryMutation(fixture, ingress) };
}

function reservation(principalId: string, requestId: string) {
    return mutationDescriptor({
        operation: 'changeGroupSession',
        scope: ref,
        groupId: ref.groupId,
        request: { requestId, actorPrincipalId: principalId, action: 'reserve', expectedScheduleRevision: 1, startsAtEpochMs: null }
    });
}

async function createTestSeatSubscription(): Promise<EventPushSubscription> {
    const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const p256dh = Buffer.from(await crypto.subtle.exportKey('raw', keys.publicKey)).toString('base64url');
    return { endpoint: 'https://web.push.apple.com/test', p256dh, auth: 'A'.repeat(22) };
}

describe('scheduled-session SQL concurrency and rollback', () => {
    it('forgets opt-in when membership consumes the booking and keeps its endpoint out of the public snapshot', async () => {
        const fixture = await createRetentionDatabaseFixture({ capacity: { defaultMaxMembers: null, scheduledSeatAlertsEnabled: true } });
        try {
            const create = await prepareMutation(
                fixture,
                mutationDescriptor({
                    operation: 'createGroup',
                    scope: ref,
                    groupId: ref.groupId,
                    request: {
                        requestId: 'new',
                        groupId: ref.groupId,
                        displayName: 'Test',
                        kind: 'room',
                        joinMode: 'open',
                        maxMembers: 2,
                        createdByPrincipalId: 'owner',
                        actorPrincipalId: 'owner',
                        retention: { mode: 'temporary' },
                        scheduledStartAtEpochMs: fixture.nowEpochMs + 120_000
                    }
                })
            );
            await commitMutation(fixture, requireMutationWrite(create.computed));
            await commitMutation(fixture, requireMutationWrite((await prepareForAccount(fixture, 'alice', reservation('alice', 'book'))).computed));
            const subscription = await createTestSeatSubscription();
            const enable = mutationDescriptor({
                operation: 'changeGroupSession',
                scope: ref,
                groupId: ref.groupId,
                request: {
                    requestId: 'enable',
                    actorPrincipalId: 'alice',
                    expectedScheduleRevision: 1,
                    startsAtEpochMs: null,
                    action: 'enable-seat-alerts',
                    subscription
                }
            });
            await commitMutation(fixture, requireMutationWrite((await prepareForAccount(fixture, 'alice', enable)).computed));
            const first = (await fixture.repository.findSessionReservationsEntry(ref))!.value.alerts![0]!;
            const replacement = mutationDescriptor({
                operation: 'changeGroupSession',
                scope: ref,
                groupId: ref.groupId,
                request: {
                    requestId: 'replacement',
                    actorPrincipalId: 'alice',
                    expectedScheduleRevision: 1,
                    startsAtEpochMs: null,
                    action: 'enable-seat-alerts',
                    subscription: { ...subscription, auth: 'A'.repeat(21) + 'Q' }
                }
            });
            await commitMutation(fixture, requireMutationWrite((await prepareForAccount(fixture, 'alice', replacement)).computed));
            const queue = createSqlServerAppInbox({ database: fixture.storage.sql, nowEpochMs: () => fixture.nowEpochMs });
            const retirement = registerScheduledDeviceRetirement(queue.inbox, fixture.repository);
            queue.inbox.start();
            try {
                const delayed = await retirement.enqueue({
                    command: { lobby: ref, principalId: 'alice', consentRevision: first.revision, offerRevision: 1, dueAtEpochMs: fixture.nowEpochMs },
                    traceId: 'terminal-after-replacement'
                });
                await queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
                expect((await delayed.right!.wait()).right).toBeDefined();
            }
            finally {
                queue.inbox.stop();
            }
            expect((await fixture.repository.findSessionReservationsEntry(ref))?.value.alerts?.map((row) => row.subscription.auth)).toEqual([
                'A'.repeat(21) + 'Q'
            ]);
            expect(JSON.stringify(await fixture.repository.readSnapshot(ref))).not.toContain(subscription.endpoint);
            const claim = mutationDescriptor({
                operation: 'joinGroup',
                scope: ref,
                groupId: ref.groupId,
                request: { requestId: 'enter', actorPrincipalId: 'alice' }
            });
            await commitMutation(fixture, requireMutationWrite((await prepareForAccount(fixture, 'alice', claim)).computed));
            expect((await fixture.repository.findSessionReservationsEntry(ref))?.value.alerts).toBeUndefined();
        }
        finally {
            await fixture.storage.close();
        }
    });

    it('declines guest and account consent while this deployment has no Web Push sender', async () => {
        const fixture = await createScheduledFixture(1_200_000, false, true);
        try {
            const subscription = { endpoint: 'https://web.push.apple.com/unit', p256dh: 'B' + 'A'.repeat(86), auth: 'A'.repeat(22) };
            const guest = toGuestBookingCommand({
                roomRef: ref,
                requestId: 'alerts',
                expectedScheduleRevision: 1,
                principalId: 'guest-' + '1'.repeat(64),
                action: 'enable-seat-alerts',
                subscription
            });
            const request = mutationDescriptor({
                operation: 'changeGroupSession',
                scope: ref,
                groupId: ref.groupId,
                request: {
                    requestId: 'alerts-account',
                    expectedScheduleRevision: 1,
                    startsAtEpochMs: null,
                    action: 'enable-seat-alerts',
                    subscription,
                    actorPrincipalId: 'owner'
                }
            });
            await expect(fixture.mutations.captureGuestMembershipMutationIngress(guest, fixture.nowEpochMs)).rejects.toThrow(/alerts are unavailable/);
            await expect(fixture.mutations.captureMutationIngress(request, fixture.owner)).rejects.toThrow(/alerts are unavailable/);
        }
        finally {
            await fixture.storage.close();
        }
    });

    it('shares one authority for a managed standby lobby when active members no longer hold their seats', async () => {
        const fixture = await createScheduledFixture(30_000,true,true,{liveStandby:true});
        const join = (id: string) => mutationDescriptor({
            operation:'joinGroup',groupId:ref.groupId,scope:ref,request:{requestId:'join-'+id,actorPrincipalId:id}
        });
        try {
            fixture.nowEpochMs += 20_000;
            await commitMutation(fixture,requireMutationWrite((await prepareForAccount(fixture,'bob',join('bob'))).computed));
            expect((await fixture.mutations.sessionDirectory.read(ref,'sue','account'))?.canEnter).toBe(true);
            fixture.nowEpochMs++;
            const filled = requireMutationWrite((await prepareForAccount(fixture,'sue',join('sue'))).computed);
            await commitMutation(fixture,filled);
            expect((await fixture.mutations.sessionDirectory.read(ref,'another','account'))?.canEnter).toBe(false);
            const wait = mutationDescriptor({operation:'changeGroupSession',groupId:ref.groupId,scope:ref,
                request:{requestId:'standby',actorPrincipalId:'another',action:'confirm-standby',expectedScheduleRevision:1,startsAtEpochMs:null}});
            await commitMutation(fixture,requireMutationWrite((await prepareForAccount(fixture,'another',wait)).computed));
            const wake = filled.outboxWrites.map(row=>JSON.parse(JSON.parse(row.entry.resource).payload.resource))
                .find(payload=>payload.kind==='seat-settlement');
            expect(wake).toBeDefined();
            const deadline = decodeGroupSessionDeadline(wake);
            if (deadline.kind !== 'seat-settlement') throw new Error('Expected a queue wake at the lobby seat deadline.');
            fixture.nowEpochMs = deadline.dueAtEpochMs;
            const ingress = await fixture.mutations.captureSessionSeatDeadlineMutationIngress(toSessionSeatSettlement(deadline),fixture.nowEpochMs);
            await commitMutation(fixture,requireMutationWrite(await retryMutation(fixture,ingress)));
            expect((await fixture.mutations.sessionDirectory.read(ref,'another','account'))?.participation).toBe('standby-offered');
        } finally {
            await fixture.storage.close();
        }
    });

    it('protects outstanding standby offers when the organizer lowers managed capacity', async () => {
        const fixture = await createScheduledFixture(30_000,true,true,{liveStandby:true});
        try {
            fixture.nowEpochMs += 10_001;
            for (const principalId of ['alice','bob']) {
                const wait = mutationDescriptor({operation:'changeGroupSession',groupId:ref.groupId,scope:ref,
                    request:{requestId:'wait-'+principalId,actorPrincipalId:principalId,action:'confirm-standby',expectedScheduleRevision:1,startsAtEpochMs:null}});
                await commitMutation(fixture,requireMutationWrite((await prepareForAccount(fixture,principalId,wait)).computed));
            }
            const downsize = mutationDescriptor({operation:'updateGroup',groupId:ref.groupId,scope:ref,
                request:{requestId:'shrink',actorPrincipalId:'owner',maxMembers:1}});
            expect((await prepareForAccount(fixture,'owner',downsize)).computed.outcome).toBe('rejected');
        } finally {
            await fixture.storage.close();
        }
    });

    it.each([false, true])('keeps an accepted no-show replacement through host start (managed lobby %s)', async managed => {
        const fixture = await createScheduledFixture(1_200_000,managed,true,{liveStandby:true});
        const guest = 'guest-'+'a'.repeat(64);
        const change = async (id: string, action:'wait'|'reserve'|'start-session'|'confirm-standby'|'accept-standby', offerRevision?:number) => {
            const computed = (await prepareForAccount(fixture,id,mutationDescriptor({
                operation:'changeGroupSession',scope:ref,groupId:ref.groupId,
                request:{requestId:crypto.randomUUID(),actorPrincipalId:id,action,startsAtEpochMs:null,expectedScheduleRevision:1,
                    ...(offerRevision !== undefined && {offerRevision})}
            }))).computed;
            if (computed.outcome === 'write') await commitMutation(fixture,computed);
            return computed.outcome;
        };
        try {
            fixture.nowEpochMs += 30_000;
            expect(await change('holder','reserve')).toBe('write');
            // With no online owner the managed roster has already released the unused owner seat.
            if (managed) expect(await change('second-holder','reserve')).toBe('write');
            expect(await change(guest,'wait')).toBe('write');
            fixture.nowEpochMs += 570_000;
            expect(await change(guest,'confirm-standby')).toBe('write');
            expect((await fixture.mutations.sessionDirectory.read(ref,guest,'guest-booking'))?.participation).toBe('standby-waiting');
            fixture.nowEpochMs += 1_200_000;
            const earlyClaim = toGuestBookingCommand({roomRef:ref,principalId:guest,requestId:'arrive',expectedScheduleRevision:1,
                action:'claim',guestTransport:{sessionId:'guest-session-'+'d'.repeat(64),accessTokenDigest:'A'.repeat(43)}});
            const claim = await fixture.mutations.captureGuestMembershipMutationIngress(earlyClaim,fixture.nowEpochMs);
            await expect(retryMutation(fixture,claim)).rejects.toThrow('current guest reservation');
            expect(await change(guest,'confirm-standby')).toBe('write');
            const offered = await fixture.mutations.sessionDirectory.read(ref,guest,'guest-booking');
            expect(offered?.participation).toBe('standby-offered');
            expect(await change(guest,'accept-standby',offered?.offer?.revision)).toBe('write');
            expect(await change('owner','start-session')).toBe('write');
            expect(await fixture.mutations.sessionDirectory.read(ref,guest,'guest-booking')).toMatchObject({
                participation:'standby-accepted',canEnter:true,standbyOpen:false
            });
            const arrival = requireMutationWrite(await retryMutation(fixture,claim));
            await commitMutation(fixture,arrival);
            expect((await fixture.repository.findMember({...ref,principalId:guest}))?.status).toBe('active');
        } finally {
            await fixture.storage.close();
        }
    });

    it('protects scheduled offers from the managed lobby and promotes after an admitted player leaves', async () => {
        const fixture = await createScheduledFixture(30_000, true);
        const request = async (principalId: string, descriptor: GroupMutationDescriptor) =>
            await commitMutation(fixture, requireMutationWrite((await prepareForAccount(fixture, principalId, descriptor)).computed));
        const join = (id: string) =>
            mutationDescriptor({ operation: 'joinGroup', groupId: ref.groupId, scope: ref, request: { requestId: 'join-' + id, actorPrincipalId: id } });
        try {
            await request('alice', join('alice'));
            await request(
                'carol',
                mutationDescriptor({
                    operation: 'changeGroupSession',
                    groupId: ref.groupId,
                    scope: ref,
                    request: { requestId: 'join-wait', actorPrincipalId: 'carol', action: 'wait', expectedScheduleRevision: 1, startsAtEpochMs: null }
                })
            );
            await request(
                'owner',
                mutationDescriptor({
                    operation: 'removeGroupMember',
                    groupId: ref.groupId,
                    scope: ref,
                    targetPrincipalId: 'alice',
                    request: { requestId: 'release-alice', actorPrincipalId: 'owner' }
                })
            );
            expect((await fixture.repository.findSessionReservationsEntry(ref))!.value.waitlist).toMatchObject([{ principalId: 'carol', state: 'offered' }]);
            const wait = mutationDescriptor({
                operation: 'updateGroup',
                groupId: ref.groupId,
                scope: ref,
                request: { requestId: 'lobby-wait', actorPrincipalId: 'outsider', roomLobby: { operation: 'wait' } }
            });
            await request('outsider', wait);
            const lobby = await fixture.repository.findGroupLobbyEntry(ref);
            expect(lobby?.value.capacityClaims).toMatchObject({ heldPlaces: 1 });
            expect(lobby?.value.waiters.map((row) => row.principalId)).toContain('outsider');
            expect(lobby?.value.seats.map((row) => row.principalId)).not.toContain('outsider');
            expect((await prepareForAccount(fixture, 'outsider', reservation('outsider', 'outsider-book'))).computed.outcome).toBe('rejected');
        }
        finally {
            await fixture.storage.close();
        }
    });

    it('rejects a late claim against the stored hold and promotes the next waiter on a replay-safe deadline', async () => {
        const fixture = await createScheduledFixture();
        try {
            const decide = async (id: string, action: 'reserve' | 'wait' | 'withdraw' | 'accept-offer', revision?: number) => {
                const descriptor = mutationDescriptor({
                    operation: 'changeGroupSession',
                    scope: ref,
                    groupId: ref.groupId,
                    request: {
                        requestId: [id, action, revision].join('-'),
                        actorPrincipalId: id,
                        action,
                        expectedScheduleRevision: 1,
                        startsAtEpochMs: null,
                        ...(revision !== undefined && { offerRevision: revision })
                    }
                });
                return (await prepareForAccount(fixture, id, descriptor)).computed;
            };
            for (const [id, action] of [['holder', 'reserve'], ['first', 'wait'], ['second', 'wait']] as const) {
                await commitMutation(fixture, requireMutationWrite(await decide(id, action)));
            }
            const freed = requireMutationWrite(await decide('holder', 'withdraw'));
            const wake = freed.outboxWrites.map((entry) => JSON.parse(JSON.parse(entry.entry.resource).payload.resource))
                .find((payload) => payload.kind === 'seat-settlement');
            expect(wake).toBeDefined();
            const deadline = decodeGroupSessionDeadline(wake);
            if (deadline.kind !== 'seat-settlement') {
                throw new Error('Expected a scheduled seat deadline');
            }
            await commitMutation(fixture, freed);
            const held = (await fixture.repository.findSessionReservationsEntry(ref))!.value.waitlist![0]!;
            if (held.state !== 'offered') {
                throw new Error('Expected held seat');
            }
            fixture.nowEpochMs = held.expiresAtEpochMs;
            const lobbyOpenAt = (await fixture.repository.findGroupEntry(ref))!.value.created.atEpochMs + 3_000_000;
            fixture.nowEpochMs = Math.max(lobbyOpenAt + 1, held.expiresAtEpochMs);
            const walkIn = mutationDescriptor({
                operation: 'joinGroup',
                groupId: ref.groupId,
                scope: ref,
                request: { requestId: 'walk-in', actorPrincipalId: 'walk-in' }
            });
            await expect(prepareForAccount(fixture, 'walk-in', walkIn)).rejects.toThrow(/capacity|full/i);
            expect((await decide('first', 'accept-offer', held.revision)).outcome).toBe('rejected');
            const ingress = await fixture.mutations.captureSessionSeatDeadlineMutationIngress(toSessionSeatSettlement(deadline), fixture.nowEpochMs);
            await commitMutation(fixture, requireMutationWrite(await retryMutation(fixture, ingress)));
            expect((await retryMutation(fixture, ingress)).outcome).toBe('replay');
            expect((await fixture.repository.findSessionReservationsEntry(ref))!.value.waitlist).toMatchObject([
                { principalId: 'first', state: 'expired' },
                { principalId: 'second', state: 'offered' }
            ]);
        }
        finally {
            await fixture.storage.close();
        }
    });

    it('fences the last guest booking with account reservations and issues a room session only on timely claim', async () => {
        const advance = 21 * 86_400_000;
        const fixture = await createScheduledFixture(advance, false, true);
        try {
            const principalId = 'guest-' + 'a'.repeat(64);
            const scope = { roomRef: ref, principalId, expectedScheduleRevision: 1 };
            const book = toGuestBookingCommand({ ...scope, requestId: 'book', action: 'reserve' });
            const booking = await fixture.mutations.captureGuestMembershipMutationIngress(book, fixture.nowEpochMs);
            const account = await prepareForAccount(fixture, 'alice', reservation('alice', 'last-account'));
            await commitMutation(fixture, requireMutationWrite(await retryMutation(fixture, booking)));
            expect((await retryMutation(fixture, booking)).outcome).toBe('replay');
            await expect(commitMutation(fixture, requireMutationWrite(account.computed))).rejects.toBeInstanceOf(RuntimeStateWriteConflictError);
            expect((await retryMutation(fixture, account.ingress)).outcome).toBe('rejected');
            expect((await fixture.repository.readSnapshot(ref))?.members.map((member) => member.principalId)).toEqual(['owner']);
            const transport = { sessionId: 'guest-session-' + 'b'.repeat(64), accessTokenDigest: 'A'.repeat(43) };
            const claim = (requestId: string) =>
                fixture.mutations.captureGuestMembershipMutationIngress(
                    toGuestBookingCommand({ ...scope, action: 'claim', requestId, guestTransport: transport }),
                    fixture.nowEpochMs
                );
            await expect(retryMutation(fixture, await claim('early'))).rejects.toThrow();
            fixture.nowEpochMs += advance;
            const timely = await claim('arrive');
            await commitMutation(fixture, requireMutationWrite(await retryMutation(fixture, timely)));
            expect((await retryMutation(fixture, timely)).outcome).toBe('replay');
            expect((await fixture.repository.findSessionReservationsEntry(ref))?.value.principalIds).toEqual([]);
            expect((await fixture.repository.findMember({ ...ref, principalId }))?.guestLease?.admittedAtEpochMs).toBe(fixture.nowEpochMs);
        }
        finally {
            await fixture.storage.close();
        }
    });

    it('signals a first-time guest in the same room when the last reservation is withdrawn', async () => {
        const fixture = await createScheduledFixture(1_200_000, false, true);
        const holder = 'guest-' + 'a'.repeat(64);
        const viewer = 'guest-' + 'b'.repeat(64);
        const observers = new SessionViewObservers();
        let changes = 0;
        let unrelated = 0;
        const commitBooking = async (decision: GuestTransferCommand | { action: 'reserve' | 'withdraw'; }) => {
            const command = toGuestBookingCommand({
                roomRef: ref,
                principalId: holder,
                expectedScheduleRevision: 1,
                requestId: decision.action,
                ...decision
            });
            const ingress = await fixture.mutations.captureGuestMembershipMutationIngress(command, fixture.nowEpochMs);
            const write = requireMutationWrite(await retryMutation(fixture, ingress));
            await commitMutation(fixture, write);
            for (const row of write.outboxWrites) {
                observers.acceptCommitted(decodePersistedALMessage(row.entry.resource));
            }
        };
        try {
            await commitBooking({ action: 'reserve' });
            expect(await fixture.mutations.sessionDirectory.read(ref, viewer, 'guest-booking')).toMatchObject({ canReserve: false });
            observers.subscribe(ref, () => {
                changes++;
            });
            observers.subscribe({ ...ref, groupId: 'another-room' }, () => {
                unrelated++;
            });
            await commitBooking({ action: 'issue-transfer', transferDigest: 'c'.repeat(64), windowMs: 60_000 });
            await commitBooking({ action: 'cancel-transfer' });
            expect(changes).toBe(0);
            await commitBooking({ action: 'withdraw' });
            expect([changes, unrelated]).toEqual([1, 0]);
            expect(await fixture.mutations.sessionDirectory.read(ref, viewer, 'guest-booking')).toMatchObject({ canReserve: true });
        }
        finally {
            await fixture.storage.close();
        }
    });

    it('moves an existing reservation once when two browsers race and the winning response is lost', async () => {
        const fixture = await createScheduledFixture(1_200_000, true, true);
        try {
            const owner = 'guest-' + 'a'.repeat(64);
            const first = 'guest-' + 'b'.repeat(64);
            const second = 'guest-' + 'c'.repeat(64);
            const booking = (principalId: string, action: 'reserve' | 'issue-transfer' | 'redeem-transfer', requestId: string) => {
                const scope = { roomRef: ref, principalId, expectedScheduleRevision: 1, requestId };
                const digest = 'a'.repeat(64);
                const command = toGuestBookingCommand(
                    action === 'reserve'
                        ? { ...scope, action }
                        : action === 'issue-transfer'
                        ? { ...scope, action, transferDigest: digest, windowMs: 300000 }
                        : { ...scope, action, transferDigest: digest }
                );
                return fixture.mutations.captureGuestMembershipMutationIngress(command, fixture.nowEpochMs);
            };
            const commit = async (ingress: Awaited<ReturnType<typeof booking>>) =>
                commitMutation(fixture, requireMutationWrite(await retryMutation(fixture, ingress)));
            await commit(await booking(owner, 'reserve', 'book'));
            await commit(await booking(owner, 'issue-transfer', 'issue'));
            const left = await booking(first, 'redeem-transfer', 'left');
            const right = await booking(second, 'redeem-transfer', 'right');
            const stale = requireMutationWrite(await retryMutation(fixture, right));
            await commit(left);
            await expect(commitMutation(fixture, stale)).rejects.toBeInstanceOf(RuntimeStateWriteConflictError);
            expect((await retryMutation(fixture, right)).outcome).toBe('rejected');
            expect((await retryMutation(fixture, left)).outcome).toBe('replay');
            expect((await fixture.repository.findSessionReservationsEntry(ref))?.value.principalIds).toEqual([first]);
            expect((await fixture.repository.findSessionIntentEntry(ref, owner))?.value).toMatchObject({ transferred: true });
            expect((await fixture.repository.findSessionIntentEntry(ref, first))?.value.reviewedScheduleRevision).toBe(1);
            await commit(await booking(first, 'issue-transfer', 'return-code'));
            await commit(await booking(owner, 'redeem-transfer', 'returned-owner'));
            expect((await fixture.repository.findSessionIntentEntry(ref, owner))?.value.transferred).toBeUndefined();
            expect((await fixture.repository.findSessionIntentEntry(ref, first))?.value.transferred).toBe(true);
            await commit(await booking(owner, 'issue-transfer', 'forward-code'));
            await commit(await booking(first, 'redeem-transfer', 'returned-winner'));
            await commit(await booking(first, 'issue-transfer', 'before-claim'));
            fixture.nowEpochMs += 1_200_000;
            const claim = (principalId: string) =>
                fixture.mutations.captureGuestMembershipMutationIngress(
                    toGuestBookingCommand({
                        roomRef: ref,
                        principalId,
                        expectedScheduleRevision: 1,
                        action: 'claim',
                        requestId: 'arrive',
                        guestTransport: { sessionId: 'guest-session-' + 'd'.repeat(64), accessTokenDigest: 'A'.repeat(43) }
                    }),
                    fixture.nowEpochMs
                );
            for (const rejected of [owner, second]) {
                await expect(retryMutation(fixture, await claim(rejected))).rejects.toThrow('current guest reservation');
            }
            await commit(await claim(first));
            expect((await fixture.repository.findMember({ ...ref, principalId: first }))?.status).toBe('active');
            expect((await retryMutation(fixture, await booking(second, 'redeem-transfer', 'late-transfer'))).outcome).toBe('rejected');
        }
        finally {
            await fixture.storage.close();
        }
    });

    it('enforces replacement, cancellation, expiry and prior queue participation without spending the place', async () => {
        const fixture = await createScheduledFixture(1_200_000, true, true);
        const source = 'guest-' + '1'.repeat(64);
        const target = 'guest-' + '2'.repeat(64);
        const issue = (digest: string) => ({ action: 'issue-transfer' as const, transferDigest: digest, windowMs: 1_000 });
        const redeem = (digest: string) => ({ action: 'redeem-transfer' as const, transferDigest: digest });
        const old = 'a'.repeat(64);
        const replacement = 'b'.repeat(64);
        const run = async (
            principalId: string,
            decision: { action: 'reserve' | 'cancel-transfer'; } | ReturnType<typeof issue> | ReturnType<typeof redeem>
        ) => {
            const command = toGuestBookingCommand({ roomRef: ref, principalId, requestId: crypto.randomUUID(), expectedScheduleRevision: 1, ...decision });
            const ingress = await fixture.mutations.captureGuestMembershipMutationIngress(command, fixture.nowEpochMs);
            const computed = await retryMutation(fixture, ingress);
            if (computed.outcome === 'write') {
                await commitMutation(fixture, computed);
            }
            return computed.outcome;
        };
        try {
            expect(await run(source, { action: 'reserve' })).toBe('write');
            expect(await run(source, issue(old))).toBe('write');
            expect(await run(source, issue(replacement))).toBe('write');
            expect(await run(target, redeem(old))).toBe('rejected');
            expect(await run(source, { action: 'cancel-transfer' })).toBe('write');
            expect(await run(target, redeem(replacement))).toBe('rejected');
            expect(await run(source, issue(old))).toBe('write');
            fixture.nowEpochMs += 1_000;
            expect(await run(target, redeem(old))).toBe('rejected');
            fixture.nowEpochMs += 600_000;
            expect(await run(source, issue(replacement))).toBe('write');
            const firstWait = await prepareForAccount(
                fixture,
                'earlier',
                mutationDescriptor({
                    operation: 'updateGroup',
                    scope: ref,
                    groupId: ref.groupId,
                    request: { requestId: 'first-wait', actorPrincipalId: 'earlier', roomLobby: { operation: 'wait' } }
                })
            );
            await commitMutation(fixture, requireMutationWrite(firstWait.computed));
            const wait = await prepareForAccount(
                fixture,
                target,
                mutationDescriptor({
                    operation: 'updateGroup',
                    scope: ref,
                    groupId: ref.groupId,
                    request: { requestId: 'wait-in-full-lobby', actorPrincipalId: target, roomLobby: { operation: 'wait' } }
                })
            );
            await commitMutation(fixture, requireMutationWrite(wait.computed));
            expect((await fixture.repository.findLobbyCommitmentEntry(ref, target))?.value.seat?.status).toBe('waiting');
            expect(await run(target, redeem(replacement))).toBe('rejected');
            expect((await fixture.repository.findSessionReservationsEntry(ref))?.value.principalIds).toEqual([source]);
            expect((await fixture.repository.findLobbyCommitmentEntry(ref, target))?.value.seat?.status).toBe('waiting');
        }
        finally {
            await fixture.storage.close();
        }
    });

    it('sends a former guest the transfer notice but excludes prior holders from later reservation notices', async () => {
        const fixture = await createScheduledFixture(1_200_000, false, true);
        const [alice, bob, carol] = ['a', 'b', 'c'].map((letter) => 'guest-' + letter.repeat(64));
        const transfer = async (principalId: string, action: 'reserve' | 'issue-transfer' | 'redeem-transfer', digest: string) => {
            const common = { roomRef: ref, principalId, expectedScheduleRevision: 1, requestId: crypto.randomUUID() };
            const command = toGuestBookingCommand(
                action === 'reserve'
                    ? { ...common, action }
                    : action === 'issue-transfer'
                    ? { ...common, action, transferDigest: digest, windowMs: 300_000 }
                    : { ...common, action, transferDigest: digest }
            );
            const ingress = await fixture.mutations.captureGuestMembershipMutationIngress(command, fixture.nowEpochMs);
            const write = requireMutationWrite(await retryMutation(fixture, ingress));
            await commitMutation(fixture, write);
            return write.outboxWrites.map((row) => decodePersistedALMessage(row.entry.resource))
                .filter((message) => message.payload.typeId === AppTopics.viewInvalidated).map(decodeViewInvalidationMessage)
                .filter((notice) => notice.resource === 'sessions').map((notice) => notice.principalId).sort();
        };
        try {
            const first = '1'.repeat(64);
            const second = '2'.repeat(64);
            await transfer(alice, 'reserve', first);
            await transfer(alice, 'issue-transfer', first);
            expect(await transfer(bob, 'redeem-transfer', first)).toEqual([alice, bob, 'owner'].sort());
            await transfer(bob, 'issue-transfer', second);
            expect(await transfer(carol, 'redeem-transfer', second)).toEqual([bob, carol, 'owner'].sort());
            expect(await transfer(carol, 'issue-transfer', '3'.repeat(64))).toEqual([carol, 'owner'].sort());
            expect(await fixture.mutations.sessionDirectory.read(ref, alice, 'guest-booking')).toMatchObject({ participation: 'transferred' });
        }
        finally {
            await fixture.storage.close();
        }
    });

    it('admits a booked guest to an enabled invite-only lobby and rejects a delayed claim at expiry', async () => {
        const fixture = await createScheduledFixture(1_200_000, true, true, { joinMode: 'invite-only' });
        try {
            const principalId = 'guest-' + 'c'.repeat(64);
            const scope = { roomRef: ref, principalId, expectedScheduleRevision: 1 };
            const booking = await fixture.mutations.captureGuestMembershipMutationIngress(
                toGuestBookingCommand({ ...scope, requestId: 'reserve', action: 'reserve' }),
                fixture.nowEpochMs
            );
            await commitMutation(fixture, requireMutationWrite(await retryMutation(fixture, booking)));
            const guestTransport = { sessionId: 'guest-session-' + 'd'.repeat(64), accessTokenDigest: 'A'.repeat(43) };
            fixture.nowEpochMs += 1_799_999;
            const ingress = await fixture.mutations.captureGuestMembershipMutationIngress(
                toGuestBookingCommand({ ...scope, requestId: 'arrive', action: 'claim', guestTransport }),
                fixture.nowEpochMs
            );
            expect((await retryMutation(fixture, ingress)).outcome).toBe('write');
            fixture.nowEpochMs += 1;
            await expect(retryMutation(fixture, ingress)).rejects.toThrow('Claim requires an open lobby and a current guest reservation.');
            expect(await fixture.repository.findMember({ ...ref, principalId })).toBeUndefined();
        }
        finally {
            await fixture.storage.close();
        }
    });

    it('fails direct and paginated private reads on SQL-backed identity corruption', async () => {
        const fixture = await createScheduledFixture();
        try {
            for (
                const value of [
                    { ...ref, principalId: 'other-account', reviewedScheduleRevision: 1 },
                    { ...ref, workspaceId: 'other-scope', principalId: 'alice', reviewedScheduleRevision: 1 },
                    { malformed: true }
                ]
            ) {
                await fixture.runtime.upsert(
                    {
                        namespace: GROUP_SESSION_INTENTS_NAMESPACE,
                        key: groupSessionIntentKey(ref, 'alice'),
                        value: JSON.stringify(value),
                        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
                    }
                );
                await Promise.all([
                    expect(fixture.repository.findSessionIntentEntry(ref, 'alice')),
                    expect(fixture.repository.listSessionIntentsPage(ref, 'alice', null)),
                    expect(fixture.repository.readRetirementEntries(ref))
                ].map((assertion) => assertion.rejects.toMatchObject({ code: 'group-state-repository-invariant-corruption' })));
            }
        }
        finally {
            await fixture.storage.close();
        }
    });

    it('commits only one last-seat contender and reevaluates the loser against fresh state', async () => {
        const fixture = await createScheduledFixture();
        try {
            const alice = await prepareForAccount(fixture, 'alice', reservation('alice', 'alice-last-seat'));
            const bob = await prepareForAccount(fixture, 'bob', reservation('bob', 'bob-last-seat'));
            await commitMutation(fixture, requireMutationWrite(alice.computed));
            await expect(commitMutation(fixture, requireMutationWrite(bob.computed))).rejects.toBeInstanceOf(RuntimeStateWriteConflictError);
            expect((await fixture.repository.findSessionReservationsEntry(ref))?.value.principalIds).toEqual(['alice']);
            expect(await fixture.repository.findSessionIntentEntry(ref, 'bob')).toBeUndefined();
            expect(await fixture.repository.findIdempotentGroupMutationReceipt(ref, 'bob-last-seat')).toBeUndefined();
            const retried = await retryMutation(fixture, bob.ingress);
            expect(retried).toMatchObject({ outcome: 'rejected', receipt: { rejection: 'Reservation refused: full.' } });
            expect(await fixture.repository.listEvents(ref)).toHaveLength(2);
        }
        finally {
            await fixture.storage.close();
        }
    });

    it('rolls back reservation, personal discovery, group revision, event and receipt as one unit', async () => {
        const fixture = await createScheduledFixture();
        try {
            const before = await fixture.repository.findGroupEntry(ref);
            const candidate = await prepareForAccount(fixture, 'alice', reservation('alice', 'rollback-reservation'));
            await expect(fixture.storage.sql.begin(async (transaction) => {
                await fixture.mutations.write(transaction, requireMutationWrite(candidate.computed));
                throw new Error('rollback-probe');
            })).rejects.toThrow('rollback-probe');
            expect(await fixture.repository.findGroupEntry(ref)).toEqual(before);
            expect((await fixture.repository.findSessionReservationsEntry(ref))?.value.principalIds).toEqual([]);
            expect(await fixture.repository.findSessionIntentEntry(ref, 'alice')).toBeUndefined();
            expect(await fixture.repository.findIdempotentGroupMutationReceipt(ref, 'rollback-reservation')).toBeUndefined();
            expect(await fixture.repository.listEvents(ref)).toHaveLength(1);
            await commitMutation(fixture, requireMutationWrite(await retryMutation(fixture, candidate.ingress)));
            expect((await fixture.repository.findSessionReservationsEntry(ref))?.value.principalIds).toEqual(['alice']);
        }
        finally {
            await fixture.storage.close();
        }
    });

    it('fences an admission computed against the old lobby when a reschedule wins', async () => {
        const fixture = await createScheduledFixture(660_000);
        try {
            const reschedule = await prepareMutation(
                fixture,
                mutationDescriptor({
                    operation: 'changeGroupSession',
                    scope: ref,
                    groupId: ref.groupId,
                    request: {
                        requestId: 'reschedule-race',
                        actorPrincipalId: 'owner',
                        action: 'reschedule',
                        expectedScheduleRevision: 1,
                        startsAtEpochMs: fixture.nowEpochMs + 3_600_000
                    }
                })
            );
            fixture.nowEpochMs += 60_000;
            const join = await prepareForAccount(
                fixture,
                'alice',
                mutationDescriptor({
                    operation: 'joinGroup',
                    scope: ref,
                    groupId: ref.groupId,
                    targetPrincipalId: 'alice',
                    request: { requestId: 'old-lobby-join', actorPrincipalId: 'alice', participation: 'player' }
                })
            );
            await commitMutation(fixture, requireMutationWrite(reschedule.computed));
            await expect(commitMutation(fixture, requireMutationWrite(join.computed))).rejects.toBeInstanceOf(RuntimeStateWriteConflictError);
            expect((await fixture.repository.readSnapshot(ref))?.members.map((member) => member.principalId)).toEqual(['owner']);
            expect(await fixture.repository.findSessionIntentEntry(ref, 'alice')).toBeUndefined();
            await expect(retryMutation(fixture, join.ingress)).rejects.toMatchObject({ denial: { code: 'group-admission-closed' } });
        }
        finally {
            await fixture.storage.close();
        }
    });
    it('resolves overlapping last-seat transactions without oversubscription', async () => {
        const fixture = await createScheduledFixture();
        try {
            const alice = await prepareForAccount(fixture, 'alice', reservation('alice', 'overlap-alice'));
            const bob = await prepareForAccount(fixture, 'bob', reservation('bob', 'overlap-bob'));
            const results = await Promise.allSettled([
                commitMutation(fixture, requireMutationWrite(alice.computed)),
                commitMutation(fixture, requireMutationWrite(bob.computed))
            ]);
            expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
            const loser = results[0].status === 'rejected' ? alice : bob;
            expect(await retryMutation(fixture, loser.ingress)).toMatchObject({ outcome: 'rejected' });
            expect((await fixture.repository.findSessionReservationsEntry(ref))?.value.principalIds).toHaveLength(1);
        }
        finally {
            await fixture.storage.close();
        }
    });

    it('reevaluates a queued reservation at the no-show deadline', async () => {
        const fixture = await createScheduledFixture(660_000);
        try {
            const queued = await prepareForAccount(fixture, 'alice', reservation('alice', 'queued-expired'));
            fixture.nowEpochMs += 1_260_000;
            expect(await retryMutation(fixture, queued.ingress)).toMatchObject({
                outcome: 'rejected',
                receipt: { rejection: 'Reservation refused: reservations-expired.' }
            });
            expect((await fixture.repository.findSessionReservationsEntry(ref))?.value.principalIds).toEqual([]);
            expect(await fixture.repository.findSessionIntentEntry(ref, 'alice')).toBeUndefined();
        }
        finally {
            await fixture.storage.close();
        }
    });

    it('deletes private scheduling records and fences a reservation authorized before archival', async () => {
        const fixture = await createScheduledFixture();
        try {
            const stale = await prepareForAccount(fixture, 'alice', reservation('alice', 'stale-retired'));
            const archive = await prepareMutation(
                fixture,
                mutationDescriptor({
                    operation: 'updateGroup',
                    scope: ref,
                    groupId: ref.groupId,
                    request: { requestId: 'archive-scheduled-room', actorPrincipalId: 'owner', status: 'archived' }
                })
            );
            await commitMutation(fixture, requireMutationWrite(archive.computed));
            fixture.nowEpochMs += 604_800_000;
            const ingress = fixture.retention.capture({ groupRef: ref, requestId: 'delete-scheduled-room', observedAtEpochMs: fixture.nowEpochMs });
            const read = await fixture.retention.read(ingress, { attemptCount: 1, traceId: 'session-retirement' });
            const deletion = fixture.retention.compute(read);
            expect(fixture.retention.validate(read, deletion)).toEqual([]);
            await fixture.storage.sql.begin((transaction) => fixture.retention.write(transaction, deletion));
            expect(await fixture.repository.findGroup(ref)).toBeUndefined();
            expect(await fixture.repository.findSessionReservationsEntry(ref)).toBeUndefined();
            expect(await fixture.repository.findSessionIntentEntry(ref, 'owner')).toBeUndefined();
            await expect(commitMutation(fixture, requireMutationWrite(stale.computed))).rejects.toBeInstanceOf(RuntimeStateWriteConflictError);
            expect(await fixture.repository.findSessionIntentEntry(ref, 'alice')).toBeUndefined();
        }
        finally {
            await fixture.storage.close();
        }
    });
});

it('reserves the scheduled player’s place ahead of a waiting player and offers it when withdrawn', async () => {
    const fixture = await createScheduledFixture(100000, true);
    try {
        const reserved = await prepareForAccount(fixture, 'alice', reservation('alice', 'advance'));
        await commitMutation(fixture, requireMutationWrite(reserved.computed));
        const wait = await prepareForAccount(
            fixture,
            'bob',
            mutationDescriptor({
                operation: 'updateGroup',
                scope: ref,
                groupId: ref.groupId,
                request: { requestId: 'queue-bob', actorPrincipalId: 'bob', roomLobby: { operation: 'wait' } }
            })
        );
        await commitMutation(fixture, requireMutationWrite(wait.computed));
        expect((await fixture.repository.findLobbyCommitmentEntry(ref, 'bob'))?.value.seat?.status).toBe('waiting');
        const withdrawal = await prepareForAccount(
            fixture,
            'alice',
            mutationDescriptor({
                operation: 'changeGroupSession',
                scope: ref,
                groupId: ref.groupId,
                request: { requestId: 'withdraw', actorPrincipalId: 'alice', action: 'withdraw', expectedScheduleRevision: 1, startsAtEpochMs: null }
            })
        );
        await commitMutation(fixture, requireMutationWrite(withdrawal.computed));
        expect((await fixture.repository.findLobbyCommitmentEntry(ref, 'bob'))?.value.seat?.status).toBe('offered');
    }
    finally {
        await fixture.storage.close();
    }
});

it('refuses a new scheduled reservation after registration closes and still allows withdrawal', async () => {
    const fixture = await createScheduledFixture(100000, true);
    try {
        const alice = await prepareForAccount(fixture, 'alice', reservation('alice', 'before-cutoff'));
        await commitMutation(fixture, requireMutationWrite(alice.computed));
        const close = await prepareMutation(
            fixture,
            mutationDescriptor({
                operation: 'updateGroup',
                scope: ref,
                groupId: ref.groupId,
                request: {
                    requestId: 'close',
                    actorPrincipalId: 'owner',
                    roomLobby: { operation: 'set-registration-cutoff', expectedRevision: 0, atEpochMs: fixture.nowEpochMs }
                }
            })
        );
        await commitMutation(fixture, requireMutationWrite(close.computed));
        const withdraw = await prepareForAccount(
            fixture,
            'alice',
            mutationDescriptor({
                operation: 'changeGroupSession',
                scope: ref,
                groupId: ref.groupId,
                request: { requestId: 'withdraw', actorPrincipalId: 'alice', action: 'withdraw', expectedScheduleRevision: 1, startsAtEpochMs: null }
            })
        );
        await commitMutation(fixture, requireMutationWrite(withdraw.computed));
        const bob = await prepareForAccount(fixture, 'bob', reservation('bob', 'after-cutoff'));
        expect(bob.computed.outcome).toBe('rejected');
        expect((await fixture.repository.findSessionReservationsEntry(ref))?.value.principalIds).toEqual([]);
    }
    finally {
        await fixture.storage.close();
    }
});

it('admits the owner of a scheduled reservation after lobby registration closes', async () => {
    const fixture = await createScheduledFixture(100000, true);
    try {
        const reserved = await prepareForAccount(fixture, 'alice', reservation('alice', 'before-cutoff'));
        await commitMutation(fixture, requireMutationWrite(reserved.computed));
        const close = await prepareMutation(
            fixture,
            mutationDescriptor({
                operation: 'updateGroup',
                scope: ref,
                groupId: ref.groupId,
                request: {
                    requestId: 'cutoff',
                    actorPrincipalId: 'owner',
                    roomLobby: { operation: 'set-registration-cutoff', expectedRevision: 0, atEpochMs: fixture.nowEpochMs }
                }
            })
        );
        await commitMutation(fixture, requireMutationWrite(close.computed));
        const joined = await prepareForAccount(
            fixture,
            'alice',
            mutationDescriptor({
                operation: 'joinGroup',
                scope: ref,
                groupId: ref.groupId,
                targetPrincipalId: 'alice',
                request: { requestId: 'claim-place', actorPrincipalId: 'alice', participation: 'player' }
            })
        );
        await commitMutation(fixture, requireMutationWrite(joined.computed));
        expect((await fixture.repository.findLobbyCommitmentEntry(ref, 'alice'))?.value.seat?.status).toBe('arriving');
    }
    finally {
        await fixture.storage.close();
    }
});

it.each(['open', 'closed'] as const)('evaluates a reservation after offer expiry with registration %s and delivery pending', async (registration) => {
    const fixture = await createScheduledFixture(100000, true);
    try {
        const wait = await prepareForAccount(
            fixture,
            'alice',
            mutationDescriptor({
                operation: 'updateGroup',
                scope: ref,
                groupId: ref.groupId,
                request: { requestId: 'offer', actorPrincipalId: 'alice', roomLobby: { operation: 'wait' } }
            })
        );
        await commitMutation(fixture, requireMutationWrite(wait.computed));
        const expiry = fixture.nowEpochMs + 10000;
        expect((await fixture.repository.findLobbyCommitmentEntry(ref, 'alice'))?.value.seat).toMatchObject({
            status: 'offered',
            deadlineEpochMs: expiry
        });
        if (registration === 'closed') {
            const cutoff = await prepareMutation(
                fixture,
                mutationDescriptor({
                    operation: 'updateGroup',
                    scope: ref,
                    groupId: ref.groupId,
                    request: {
                        requestId: 'cutoff',
                        actorPrincipalId: 'owner',
                        roomLobby: {
                            operation: 'set-registration-cutoff',
                            expectedRevision: 0,
                            atEpochMs: expiry + 1
                        }
                    }
                })
            );
            await commitMutation(fixture, requireMutationWrite(cutoff.computed));
        }
        fixture.nowEpochMs = expiry + 1;
        const attempt = await prepareForAccount(fixture, 'alice', reservation('alice', 'after-offer-expired'));
        if (registration === 'closed') {
            expect(attempt.computed).toMatchObject({ outcome: 'rejected', policyDenial: { code: 'group-admission-closed' } });
        }
        else {
            await commitMutation(fixture, requireMutationWrite(attempt.computed));
            expect((await fixture.repository.findSessionReservationsEntry(ref))?.value.principalIds).toEqual(['alice']);
        }
    }
    finally {
        await fixture.storage.close();
    }
});

it.each(['transfer first', 'accept first'])('settles competing guest acceptance and transfer exactly once: %s', async (order) => {
    const fixture = await createScheduledFixture(1_200_000, false, true);
    const holder = 'guest-' + '1'.repeat(64);
    const waiter = 'guest-' + '2'.repeat(64);
    const receiver = 'guest-' + '3'.repeat(64);
    const digest = 'a'.repeat(64);
    const decide = async (
        principalId: string,
        decision: GuestTransferCommand | { action: 'reserve' | 'wait' | 'withdraw'; } | { action: 'accept-offer'; offerRevision: number; }
    ) => {
        const command = toGuestBookingCommand({ roomRef: ref, principalId, requestId: crypto.randomUUID(), expectedScheduleRevision: 1, ...decision });
        const ingress = await fixture.mutations.captureGuestMembershipMutationIngress(command, fixture.nowEpochMs);
        const computed = await retryMutation(fixture, ingress);
        if (computed.outcome === 'write') {
            await commitMutation(fixture, computed);
        }
        return computed.outcome;
    };
    const read = (principalId: string) => fixture.mutations.sessionDirectory.read(ref, principalId, 'guest-booking');
    try {
        expect(await decide(holder, { action: 'reserve' })).toBe('write');
        expect(await decide(waiter, { action: 'wait' })).toBe('write');
        expect(await decide(holder, { action: 'withdraw' })).toBe('write');
        const before = await read(waiter);
        expect(before?.participation).toBe('offered');
        expect(await decide(waiter, { action: 'issue-transfer', transferDigest: digest, windowMs: 60_000 })).toBe('write');
        fixture.nowEpochMs += 1000;
        const claim = { action: 'accept-offer' as const, offerRevision: before!.offer!.revision };
        if (order === 'accept first') {
            expect(await decide(waiter, claim)).toBe('write');
            expect(await decide(receiver, { action: 'redeem-transfer', transferDigest: digest })).toBe('rejected');
            expect(await read(waiter)).toMatchObject({ participation: 'reserved' });
            return;
        }
        expect(await decide(receiver, { action: 'redeem-transfer', transferDigest: digest })).toBe('write');
        expect(await read(receiver)).toMatchObject({ participation: 'offered', offer: before!.offer });
        expect(await decide(waiter, claim)).toBe('rejected');
        expect(await decide(receiver, claim)).toBe('write');
        expect(await read(waiter)).toMatchObject({ participation: 'transferred' });
    }
    finally {
        await fixture.storage.close();
    }
});

it('shortens a live scheduled offer when the organizer brings the registration cutoff forward', async () => {
    const fixture = await createScheduledFixture(100_000, true);
    try {
        const wait = await prepareForAccount(
            fixture,
            'alice',
            mutationDescriptor({
                operation: 'changeGroupSession',
                scope: ref,
                groupId: ref.groupId,
                request: { requestId: 'wait', actorPrincipalId: 'alice', action: 'wait', expectedScheduleRevision: 1, startsAtEpochMs: null }
            })
        );
        await commitMutation(fixture, requireMutationWrite(wait.computed));
        const cutoff = fixture.nowEpochMs + 1_000;
        const before = (await fixture.repository.findSessionReservationsEntry(ref))?.value.waitlist?.[0];
        expect(before).toMatchObject({ state: 'offered', principalId: 'alice' });
        const edit = await prepareMutation(
            fixture,
            mutationDescriptor({
                operation: 'updateGroup',
                scope: ref,
                groupId: ref.groupId,
                request: {
                    requestId: 'shorten',
                    actorPrincipalId: 'owner',
                    roomLobby: { operation: 'set-registration-cutoff', expectedRevision: 0, atEpochMs: cutoff }
                }
            })
        );
        await commitMutation(fixture, requireMutationWrite(edit.computed));
        expect((await fixture.repository.findSessionReservationsEntry(ref))?.value.waitlist?.[0]).toEqual({ ...before, expiresAtEpochMs: cutoff });
    }
    finally {
        await fixture.storage.close();
    }
});

it('moves a booking to a browser with only expired offer history and leaves readable private state', async () => {
    const fixture = await createScheduledFixture(1_200_000, false, true);
    const source = 'guest-' + '1'.repeat(64);
    const target = 'guest-' + '2'.repeat(64);
    const digest = 'a'.repeat(64);
    const act = async (principalId: string, action: GuestTransferCommand | { action: 'wait' | 'reserve'; }) => {
        const command = toGuestBookingCommand({ roomRef: ref, principalId, expectedScheduleRevision: 1, requestId: crypto.randomUUID(), ...action });
        const ingress = await fixture.mutations.captureGuestMembershipMutationIngress(command, fixture.nowEpochMs);
        await commitMutation(fixture, requireMutationWrite(await retryMutation(fixture, ingress)));
    };
    try {
        await act(target, { action: 'wait' });
        fixture.nowEpochMs += 600_000;
        await act(source, { action: 'reserve' });
        expect((await fixture.repository.findSessionReservationsEntry(ref))?.value.waitlist).toEqual([{ principalId: target, state: 'expired' }]);
        await act(source, { action: 'issue-transfer', transferDigest: digest, windowMs: 1_000 });
        await act(target, { action: 'redeem-transfer', transferDigest: digest });
        const seats = (await fixture.repository.findSessionReservationsEntry(ref))?.value;
        expect(seats?.principalIds).toEqual([target]);
        expect(seats?.waitlist).toBeUndefined();
    }
    finally {
        await fixture.storage.close();
    }
});

it('redeems after the receiver’s offer expires before cleanup and revokes the code for their previous place', async () => {
    const fixture = await createScheduledFixture(1_200_000, false, true, { seatAlerts: true });
    const [receiver, sender, observer] = ['1', '2', '3'].map((id) => 'guest-' + id.repeat(64));
    const receiverCode = 'a'.repeat(64);
    const senderCode = 'b'.repeat(64);
    const attempt = async (
        principalId: string,
        decision: GuestTransferCommand | { action: 'wait'; } | { action: 'enable-seat-alerts'; subscription: EventPushSubscription; }
    ) => {
        const command = toGuestBookingCommand({ roomRef: ref, principalId, expectedScheduleRevision: 1, requestId: crypto.randomUUID(), ...decision });
        const ingress = await fixture.mutations.captureGuestMembershipMutationIngress(command, fixture.nowEpochMs);
        const result = await retryMutation(fixture, ingress);
        if (result.outcome === 'write') {
            await commitMutation(fixture, result);
        }
        return result.outcome;
    };
    try {
        expect(await attempt(receiver, { action: 'wait' })).toBe('write');
        expect(await attempt(sender, { action: 'wait' })).toBe('write');
        expect(await attempt(receiver, { action: 'enable-seat-alerts', subscription: await createTestSeatSubscription() })).toBe('write');
        expect(await attempt(receiver, { action: 'issue-transfer', transferDigest: receiverCode, windowMs: 900_000 })).toBe('write');
        expect(await attempt(sender, { action: 'issue-transfer', transferDigest: senderCode, windowMs: 900_000 })).toBe('write');
        const before = (await fixture.repository.findSessionReservationsEntry(ref))!.value.waitlist!;
        const receiverOffer = before[0]!;
        if (receiverOffer.state !== 'offered') {
            throw new Error('Expected the receiver to hold the first offer');
        }
        fixture.nowEpochMs = receiverOffer.expiresAtEpochMs - 1;
        expect(await attempt(receiver, { action: 'redeem-transfer', transferDigest: senderCode })).toBe('rejected');
        fixture.nowEpochMs++;
        expect(await fixture.mutations.sessionDirectory.read(ref, receiver, 'guest-booking')).toMatchObject({ participation: 'offer-expired' });
        expect(await attempt(observer, { action: 'redeem-transfer', transferDigest: receiverCode })).toBe('rejected');
        expect((await fixture.repository.findSessionReservationsEntry(ref))!.value.waitlist).toEqual(before);
        expect(await attempt(receiver, { action: 'redeem-transfer', transferDigest: senderCode })).toBe('write');
        expect((await fixture.repository.findSessionReservationsEntry(ref))!.value.waitlist).toMatchObject([{ principalId: receiver, state: 'offered' }]);
        expect((await fixture.repository.findSessionReservationsEntry(ref))!.value.alerts).toBeUndefined();
        expect(await fixture.mutations.sessionDirectory.read(ref, sender, 'guest-booking')).toMatchObject({ participation: 'transferred' });
        expect(await attempt(observer, { action: 'redeem-transfer', transferDigest: receiverCode })).toBe('rejected');
    }
    finally {
        await fixture.storage.close();
    }
});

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
    const { seedRetentionRoom } = await import('../retention/group-retention-database-fixture.ts');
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

it('replaces a reviewed ordinary seat while settling an earlier standby seat whose worker is delayed', async () => {
    const { seedRetentionRoom } = await import('../retention/group-retention-database-fixture.ts');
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

it('requires the current admitted guest date host to close standby through the guest booking path', async () => {
    const fixture = await createScheduledFixture(5_000, false, true, { liveStandby: true });
    const host = 'guest-' + '3'.repeat(64);
    const visitor = 'guest-' + '4'.repeat(64);
    try {
        const submit = async (booking: Parameters<typeof toGuestBookingCommand>[0]) => {
            const ingress = await fixture.mutations.captureGuestMembershipMutationIngress(toGuestBookingCommand(booking), fixture.nowEpochMs);
            const computed = await retryMutation(fixture, ingress);
            if (computed.outcome === 'write') await commitMutation(fixture, computed);
            return computed.outcome;
        };
        const who = (principalId: string) => ({ principalId, roomRef: ref, expectedScheduleRevision: 1, requestId: crypto.randomUUID() });
        await submit({ ...who(host), action: 'claim', guestTransport: { sessionId: 'guest-session-' + 'c'.repeat(64), accessTokenDigest: 'A'.repeat(43) } });
        const group = await fixture.repository.findGroup(ref);
        if (!group) throw new Error('Scheduled test room missing.');
        const { readGroupSessionSchedule, GROUP_SESSION_SCHEDULE_METADATA_KEY } = await import('@shared/api/group-sessions/group-session-schedule.ts');
        const schedule = readGroupSessionSchedule(group.metadata)!;
        await fixture.repository.putGroup({ ...group, metadata: { ...group.metadata,
            [GROUP_SESSION_SCHEDULE_METADATA_KEY]: { ...schedule, seriesId: 'weekly', seriesHostId: host } } });
        fixture.nowEpochMs += 5_000;
        expect(await submit({ ...who(visitor), action: 'start-session' })).toBe('rejected');
        const playable = fixture.nowEpochMs;
        fixture.nowEpochMs += 14_400_000;
        expect((await fixture.mutations.sessionDirectory.read(ref, host, 'guest-booking'))?.attendance).toBeUndefined();
        expect(await submit({ ...who(host), action: 'start-session' })).toBe('rejected');
        fixture.nowEpochMs = playable;
        expect((await fixture.mutations.sessionDirectory.read(ref, host, 'guest-booking'))?.standbyOpen).toBe(true);
        expect(await submit({ ...who(host), action: 'start-session' })).toBe('write');
        expect((await fixture.mutations.sessionDirectory.read(ref, host, 'guest-booking'))?.standbyOpen).toBe(false);
    } finally { await fixture.storage.close(); }
});
