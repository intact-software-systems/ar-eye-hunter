import { GroupSessionSeriesService } from '@shared-server/rallar-system/group-state/schedule/series/group-session-series-service.ts';
import { toGuestBookingCommand } from '@shared-server/rallar-system/group-state/schedule/reservations/guest-booking-command.ts';
import { readRallarGroupDirectorAppointment } from '@shared/api/group-director.ts';
import type { SeriesCommand } from '@shared/api/group-sessions/group-session-series.ts';
import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { AuthSessionPersistence } from '@shared-server/rallar-system/auth/persistence/auth-session-persistence.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { createSqlServerAppInbox } from '../../../rallar-server/create-test-server-app-inbox.ts';
import { createAppInboxTestResilience } from '../../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { commitMutation, createRetentionDatabaseFixture, prepareMutation, requireMutationWrite, retryMutation } from '../retention/group-retention-database-fixture.ts';
import { expect, it } from 'vitest';
import { publishWeeklySeries, planSeriesEdit } from '@shared-server/rallar-system/group-state/schedule/series/plan-session-series.ts';

const ref = { applicationId: 'club', workspaceId: 'oslo', groupId: 'spring' };
const schedule = { firstDate: '2027-03-23', endDate: '2027-04-13', localTime: '18:00', timeZone: 'Europe/Oslo' };
const now = Date.parse('2027-03-01T12:00:00Z');
const booked = new Map([[2, 3], [3, 1]]);

it('retains independent room identities, booked exceptions and opened dates across a future edit', () => {
    const season = publishWeeklySeries(ref, { action: 'publish', displayName: 'Season', capacity: 5, schedule }, now);
    expect(season.occurrences).toHaveLength(4);
    expect(season.occurrences.map(date => new Date(date.startsAtEpochMs).getUTCHours())).toEqual([17, 16, 16, 16]);
    const moved = planSeriesEdit({ series: season, edit: { scope: 'date', ordinal: 2, schedule: { ...schedule, firstDate: '2027-03-31', endDate: '2027-03-31' } }, bookings: booked, now });
    const changed = planSeriesEdit({ series: moved.after, edit: { scope: 'future', ordinal: 1, schedule: { ...schedule, firstDate: '2027-03-25', endDate: '2027-04-10' } },
        bookings: booked, now: season.occurrences[0]!.startsAtEpochMs - 600_000 });
    expect(changed.changes.map(change => change.outcome)).toEqual(['protected', 'exception', 'reschedule', 'cancel']);
    expect(changed.changes[1]).toMatchObject({ ordinal: 2, bookings: 3 });
    expect(changed.after.occurrences.map(date => date.roomRef)).toEqual(season.occurrences.map(date => date.roomRef));
    expect(changed.after.occurrences.map(date => [date.localDate, date.cancelled])).toEqual([
        ['2027-03-23', false], ['2027-03-31', false], ['2027-04-08', false], ['2027-04-13', true]
    ]);
});

it('publishes real bookable rooms atomically through AppInbox and applies a preview once across retries', async () => {
    const f = await createRetentionDatabaseFixture();
    const nowEpochMs = () => f.nowEpochMs;
    const queue = createSqlServerAppInbox({ database: f.storage.sql, nowEpochMs });
    const series = new GroupSessionSeriesService({ groups: f.repository, authSessions: new AuthSessionPersistence(f.runtime), runtime: f.runtime,
        appInbox: queue.inbox, handoverWindowMs: 60_000, nowEpochMs, serviceId: 'series-test', finishedRetentionMs: 3600_000 });
    queue.inbox.start();
    const actor = { principalId: f.owner.clientId, sessionId: f.owner.sessionId };
    const send = async (requestId: string, command: SeriesCommand, identity = actor) => {
        const issued = await series.mutate.enqueue({ command: { series: ref, actor: identity, requestId, command }, traceId: requestId });
        await queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
        return await issued.right!.wait();
    };
    try {
        const first = new Date(f.nowEpochMs + 7 * 86_400_000).toISOString().slice(0, 10);
        const end = new Date(f.nowEpochMs + 21 * 86_400_000).toISOString().slice(0, 10);
        const publish = { action: 'publish', displayName: 'Club', capacity: 4, liveStandby: true, schedule: { ...schedule, firstDate: first, endDate: end } } as const;
        expect((await send('create-series', publish)).right).toEqual({ revision: 1 });
        const dates = (await series.read(ref))!.occurrences;
        expect(dates).toHaveLength(3);
        for (const date of dates) expect((await f.repository.findGroup(date.roomRef))?.metadata.rallarSessionSchedule)
            .toMatchObject({ startsAtEpochMs: date.startsAtEpochMs, guestBooking: true, liveStandby: true, seriesId: ref.groupId });
        const edit = { scope: 'date', ordinal: 2, schedule: null } as const;
        const preview = await series.preview(ref, actor, edit);
        expect(preview.changes).toMatchObject([{ ordinal: 2, outcome: 'cancel' }]);
        expect((await send('cancel-date', { action: 'edit', edit, previewId: preview.previewId })).right).toEqual({ revision: 2 });
        expect((await send('cancel-date', { action: 'edit', edit, previewId: preview.previewId })).right).toEqual({ revision: 2 });
        expect((await f.repository.findGroup(dates[1]!.roomRef))?.metadata.rallarSessionSchedule).toMatchObject({ cancelledAtEpochMs: f.nowEpochMs, revision: 2 });
        expect((await f.repository.findGroup(dates[0]!.roomRef))?.metadata.rallarSessionSchedule).toMatchObject({ cancelledAtEpochMs: null, revision: 1 });
        const date = dates[0]!;
        const playing = { roomRef: date.roomRef, principalId: 'guest-' + 'a'.repeat(64), expectedScheduleRevision: 1 };
        const guest = { principalId: playing.principalId, sessionId: 'guest-session-' + 'a'.repeat(64) };
        const book = toGuestBookingCommand({ ...playing, requestId: 'book', action: 'reserve' });
        const reserve = await f.mutations.captureGuestMembershipMutationIngress(book, f.nowEpochMs);
        await commitMutation(f, requireMutationWrite(await retryMutation(f, reserve)));
        const futureEdit = { scope: 'future', ordinal: 1, schedule: null } as const;
        const beforeOpening = await series.preview(ref, actor, futureEdit);
        expect(beforeOpening.changes[0]).toMatchObject({ outcome: 'cancel', bookings: 1 });
        f.nowEpochMs = date.startsAtEpochMs - 600_000;
        const afterOpening = await send('cancel-eligible-future', { action: 'edit', edit: futureEdit, previewId: beforeOpening.previewId });
        expect(afterOpening.right).toBeDefined();
        expect((await series.read(ref))!.occurrences.map(row => row.cancelled)).toEqual([false, true, true]);
        f.nowEpochMs = date.startsAtEpochMs;
        const admission = toGuestBookingCommand({ ...playing, requestId: 'admit', action: 'claim', guestTransport: { sessionId: guest.sessionId, accessTokenDigest: 'A'.repeat(43) } });
        await commitMutation(f, requireMutationWrite(await retryMutation(f, await f.mutations.captureGuestMembershipMutationIngress(admission, f.nowEpochMs))));
        const session = { sessionId: guest.sessionId, generationId: 'visit', generationVersion: f.nowEpochMs, connectedAtEpochMs: f.nowEpochMs };
        await f.repository.insertPresenceAdmission({ ...date.roomRef, principalId: guest.principalId, updatedAtEpochMs: f.nowEpochMs, admittedSessions: [session] });
        await f.repository.putPresenceSession({ ...date.roomRef, principalId: guest.principalId, ...session, connectionGenerationId: 'visit', publicationKey: null,
            lastHeartbeatAtEpochMs: f.nowEpochMs, expiresAtEpochMs: f.nowEpochMs + 15_000, disconnectedAtEpochMs: null, disconnectReason: null, drainingAtEpochMs: null, status: 'active' });
        expect((await send('offer-host', { action: 'offer-host', ordinal: 1, recipientId: guest.principalId })).right).toBeDefined();
        const notices = await f.storage.sql<{ ri_resource: string }[]>`select ri_resource from resource_inbox where ri_topic_id = 'view.invalidated'`;
        const offerNotices = notices.map(row => JSON.parse(row.ri_resource)).filter(row => row.id.traceId === 'offer-host').map(row => JSON.parse(row.payload.resource));
        expect(offerNotices).toEqual(expect.arrayContaining([expect.objectContaining({ resource: 'guest-booking', groupId: date.roomRef.groupId }),
            expect.objectContaining({ resource: 'sessions', principalId: guest.principalId })]));
        const hostView = await series.readHost(ref, 1, guest);
        expect(hostView).toMatchObject({ canManageSeries: false, hostId: actor.principalId, offer: { recipientId: guest.principalId } });
        expect((await send('accept-host', { action: 'accept-host', ordinal: 1, offerId: hostView.offer!.offerId }, guest)).right).toBeDefined();
        expect(readRallarGroupDirectorAppointment((await f.repository.findGroup(date.roomRef))!.metadata)).toMatchObject(guest);
        await expect(series.preview(ref, guest, edit)).rejects.toThrow();
        await expect(series.readHost(ref, 2, guest)).rejects.toThrow();
        const connect = await prepareMutation(f, mutationDescriptor({ operation: 'connectPresence', scope: date.roomRef, groupId: date.roomRef.groupId, sessionId: actor.sessionId,
            request: { requestId: 'organizer-returns', principalId: actor.principalId, generationId: 'owner-gen', connectionGenerationId: 'owner-gen', publicationKey: null,
                connectedAtEpochMs: f.nowEpochMs, lastHeartbeatAtEpochMs: f.nowEpochMs, expiresAtEpochMs: f.nowEpochMs + 15_000, actorPrincipalId: actor.principalId } }));
        await commitMutation(f, requireMutationWrite(connect.computed));
        const reappoint = await prepareMutation(f, mutationDescriptor({ operation: 'appointDirector', scope: date.roomRef, groupId: date.roomRef.groupId,
            request: { requestId: 'replace-host', actorPrincipalId: actor.principalId, actorSessionId: actor.sessionId } }));
        expect(reappoint.computed.outcome).toBe('rejected');
    } finally { queue.inbox.stop(); await f.storage.close(); }
});

it('refuses two bookable occurrences on the same local date even at different times', () => {
    const season = publishWeeklySeries(ref, { action: 'publish', displayName: 'Season', capacity: 5, schedule }, now);
    expect(() => planSeriesEdit({ series: season, edit: { scope: 'date', ordinal: 2, schedule: {
        ...schedule, firstDate: schedule.firstDate, endDate: schedule.firstDate, localTime: '20:00'
    } }, bookings: booked, now })).toThrow(/overlap/);
});

it('shortens a season using the booked exceptions’ actual dates, including the new last day', () => {
    let season = publishWeeklySeries(ref, { action: 'publish', displayName: 'Spring', capacity: 5, schedule }, now);
    const bookings = new Map([[2, 2], [4, 1]]);
    for (const [ordinal, localDate] of [[2, '2027-04-20'], [4, '2027-04-08']] as const) {
        season = planSeriesEdit({ series: season, edit: { scope: 'date', ordinal,
            schedule: { ...schedule, firstDate: localDate, endDate: localDate } }, bookings, now }).after;
    }
    const shortened = planSeriesEdit({ series: season, edit: { scope: 'future', ordinal: 1,
        schedule: { ...schedule, endDate: '2027-04-08' } }, bookings, now });
    expect(shortened.changes[1]).toMatchObject({ outcome: 'cancel', after: null, bookings: 2 });
    expect(shortened.changes[3]).toMatchObject({ outcome: 'exception', bookings: 1 });
    expect(shortened.after.occurrences.filter(date => !date.cancelled).map(date => date.localDate))
        .toEqual(['2027-03-23', '2027-04-06', '2027-04-08']);
});

it('keeps a shortened exception cancelled through later edits until individually restored', () => {
    const season = publishWeeklySeries(ref, { action: 'publish', displayName: 'Spring', capacity: 5, schedule }, now);
    const dateEdit = { scope: 'date', ordinal: 2, schedule: { ...schedule, firstDate: '2027-04-20', endDate: '2027-04-20' } } as const;
    const moved = planSeriesEdit({ series: season, edit: dateEdit, bookings: booked, now });
    const shorten = { scope: 'future', ordinal: 1, schedule: { ...schedule, endDate: '2027-04-08' } } as const;
    const shortened = planSeriesEdit({ series: moved.after, edit: shorten, bookings: booked, now });
    const repeated = planSeriesEdit({ series: shortened.after, edit: shorten, bookings: new Map(), now });
    expect(repeated.changes[1]).toMatchObject({ outcome: 'exception', before: null, after: null });
    const restore = { ...dateEdit, schedule: { ...schedule, firstDate: '2027-04-01', endDate: '2027-04-01' } };
    const restored = planSeriesEdit({ series: repeated.after, edit: restore, bookings: new Map(), now });
    expect(restored.after.occurrences[1]).toMatchObject({ roomRef: season.occurrences[1]!.roomRef, cancelled: false, localDate: '2027-04-01' });
});

it('compares a moved booking with the inclusive end date in the new season time zone', () => {
    const season = publishWeeklySeries(ref, { action: 'publish', displayName: 'Spring', capacity: 5, schedule }, now);
    const move = { scope: 'date', ordinal: 2, schedule: {
        firstDate: '2027-04-08', endDate: '2027-04-08', localTime: '23:30', timeZone: 'America/Puerto_Rico'
    } } as const;
    const moved = planSeriesEdit({ series: season, edit: move, bookings: booked, now });
    const edit = { scope: 'future', ordinal: 1, schedule: { ...schedule, endDate: '2027-04-08', timeZone: 'UTC' } } as const;
    const shortened = planSeriesEdit({ series: moved.after, edit, bookings: booked, now });
    expect(shortened.changes[1]).toMatchObject({ before: Date.parse('2027-04-09T03:30:00Z'), outcome: 'cancel', after: null, bookings: 3 });
});

it('rejects two distinct instants on the same season calendar date across edit time zones', () => {
    const season = publishWeeklySeries(ref, { action: 'publish', displayName: 'Spring', capacity: 5, schedule }, now);
    const edit = { scope: 'date', ordinal: 2, schedule: {
        firstDate: '2027-03-22', endDate: '2027-03-22', localTime: '23:30', timeZone: 'America/Puerto_Rico'
    } } as const;
    expect(() => planSeriesEdit({ series: season, edit, bookings: booked, now })).toThrow(/overlap/);
});
