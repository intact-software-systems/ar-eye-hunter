import { expect, it } from 'vitest';
import type { GroupRef } from '@shared/api/group-types.ts';
import { changeRoomEvent, createRoomEvent, type RoomEvent } from '@shared/api/room-events/room-event.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';
import { AuthSessionPersistence } from '@shared-server/rallar-system/auth/persistence/auth-session-persistence.ts';
import { EventRoomAccessEffects } from '@shared-server/rallar-system/room-events/group-access/event-room-access-effects.ts';
import { RoomEventAuthority } from '@shared-server/rallar-system/room-events/room-event-authority.ts';
import { createRetentionDatabaseFixture, RETENTION_REF, seedRetentionRoom, type RetentionDatabaseFixture } from '../group-state/retention/group-retention-database-fixture.ts';

const lobby = RETENTION_REF;
const court = { ...lobby, groupId: 'court' };

async function presentGuest(f: RetentionDatabaseFixture, location: GroupRef, character: string, presenceMs: number) {
    const principalId = 'guest-' + character.repeat(64);
    const sessionId = 'guest-session-' + character.repeat(64);
    const now = f.nowEpochMs;
    const guestLease = { admittedAtEpochMs: now, expiresAtEpochMs: now + ROOM_GUEST_LIFETIME_MS };
    const source = (await f.repository.findMember({ ...lobby, principalId: 'owner' }))!;
    await f.repository.putMember({ ...source, principalId, role: 'member', guestLease });
    if (location.groupId !== lobby.groupId) {
        await f.repository.putMember({ ...source, ...location, principalId, role: 'member', guestLease: { ...guestLease, courtSessionId: sessionId } });
    }
    await new AuthSessionPersistence(f.runtime).insertSessionBySessionId({ sessionId, clientId: principalId, username: principalId,
        accessTokenDigest: 'A'.repeat(43), guestRoom: location, issuedAtEpochMs: now, expiresAtEpochMs: guestLease.expiresAtEpochMs });
    const admitted = { sessionId, generationId: 'visit', generationVersion: now, connectedAtEpochMs: now };
    await f.repository.insertPresenceAdmission({ ...location, principalId, updatedAtEpochMs: now, admittedSessions: [admitted] });
    await f.repository.putPresenceSession({ ...location, ...admitted, principalId, connectionGenerationId: 'visit', publicationKey: null,
        lastHeartbeatAtEpochMs: now, expiresAtEpochMs: now + presenceMs, status: 'active', disconnectedAtEpochMs: null, disconnectReason: null, drainingAtEpochMs: null });
    return { principalId, sessionId };
}

it('recognizes a guest host on a claimed court and admits only present eligible guests after the last session expires', async () => {
    const f = await createRetentionDatabaseFixture();
    try {
        await seedRetentionRoom(f);
        await seedRetentionRoom(f, court);
        const host = await presentGuest(f, court, 'a', 10_000);
        const next = await presentGuest(f, lobby, 'b', 20_000);
        const removed = await presentGuest(f, lobby, 'c', 20_000);
        const initial = createRoomEvent({ lobby, guestHosted: true, nowEpochMs: f.nowEpochMs, organizerId: host.principalId,
            command: { action: 'create', closesAt: f.nowEpochMs + 60_000, courts: [{ groupId: court.groupId, capacity: 2 }],
                organizerRecovery: { graceMs: 100, tierWindowMs: 100 } } });
        const event: RoomEvent = { ...initial, removed: [removed.principalId], courts: [{ ...initial.courts[0]!,
            seats: [{ principalId: host.principalId, partyId: 'solo', deadline: null, offerRevision: 1 }] }] };
        const authority = new RoomEventAuthority({ groups: f.repository, authSessions: new AuthSessionPersistence(f.runtime) }, []);
        expect((await authority.recovery(event, f.nowEpochMs + 5_000, next))?.loss).toBeNull();
        expect((await authority.recovery(event, f.nowEpochMs + 10_099, next))?.claim).toBeNull();
        expect((await authority.recovery(event, f.nowEpochMs + 10_100, next))?.claim).toBeTypeOf('string');
        expect((await authority.recovery(event, f.nowEpochMs + 10_100, removed))?.claim).toBeNull();
        const designate = { action: 'set-organizer-successors', replacementId: next.principalId, deputyId: null } as const;
        await expect(authority.read({ ...next, lobby, command: designate }, event, f.nowEpochMs)).rejects.toThrow();
        for (const ineligible of [host.principalId, removed.principalId, 'unknown']) {
            await expect(authority.read({ ...host, lobby, command: { ...designate, deputyId: ineligible } }, event, f.nowEpochMs)).rejects.toThrow();
        }
        await expect(authority.read({ ...host, lobby, command: designate }, event, f.nowEpochMs)).resolves.toBeDefined();
        const updated = changeRoomEvent({ event, principalId: host.principalId, command: designate, nowEpochMs: f.nowEpochMs });
        const stale = await authority.recovery(event, f.nowEpochMs + 10_100, next);
        const revised = await authority.recovery(updated, f.nowEpochMs + 10_100, next);
        expect(revised?.loss?.opened).toBe('replacement');
        expect(revised?.claim).toBeTypeOf('string');
        expect(revised?.claim).not.toEqual(stale?.claim);
        const command = { action: 'offer-handover', recipientId: next.principalId } as const;
        await expect(authority.read({ ...host, lobby, command }, event, f.nowEpochMs)).resolves.toMatchObject({ audience: expect.arrayContaining([next.principalId]) });
        await expect(authority.read({ ...host, lobby, command }, { ...event, courts: initial.courts }, f.nowEpochMs)).rejects.toThrow();
        const { guestHosted: _policy, ...staffEvent } = event;
        await expect(authority.read({ ...host, lobby, command }, staffEvent, f.nowEpochMs)).rejects.toThrow();
        const offered = { ...event, organizerId: next.principalId,
            handover: { offeredBy: next.principalId, recipientId: host.principalId, offerId: 'offer', expiresAt: f.nowEpochMs + 90 } };
        await expect(authority.read({ ...host, lobby, command: { action: 'accept-handover', offerId: 'offer' } }, offered, f.nowEpochMs))
            .resolves.toMatchObject({ audience: expect.arrayContaining([host.principalId]) });
        const sessions = new AuthSessionPersistence(f.runtime);
        const issued = (await sessions.findSessionBySessionIdEntry(host.sessionId))!;
        await sessions.deleteSessionBySessionIdIfRevision(host.sessionId, issued.entry.revision);
        expect((await authority.recovery(event, f.nowEpochMs + 5_000, next))?.loss).toBeNull();
        expect((await authority.recovery(event, f.nowEpochMs + 10_099, next))?.claim).toBeNull();
        const admission = (await f.repository.findPresenceAdmissionEntry({ ...court, principalId: host.principalId }))!;
        const releaseAt = f.nowEpochMs + 6_000;
        await f.repository.updatePresenceAdmission({ ...admission.value, admittedSessions: [], updatedAtEpochMs: releaseAt }, admission.entry.revision);
        const released = { ...event, courts: initial.courts };
        expect((await authority.recovery(released, releaseAt + 99, next))?.claim).toBeNull();
        expect((await authority.recovery(released, releaseAt + 100, next))?.claim).toBeTypeOf('string');
    } finally { await f.storage.close(); }
});

it('moves the lobby manager lease with event ownership and keeps the playing guest’s court grant', async () => {
    const f = await createRetentionDatabaseFixture();
    try {
        const host = 'guest-' + 'a'.repeat(64);
        const guest = 'guest-' + 'b'.repeat(64);
        const lobbyLease = { admittedAtEpochMs: f.nowEpochMs, expiresAtEpochMs: f.nowEpochMs + ROOM_GUEST_LIFETIME_MS };
        const event = createRoomEvent({ lobby, guestHosted: true, organizerId: host, nowEpochMs: f.nowEpochMs, command: {
            action: 'create', courts: [{ groupId: court.groupId, capacity: 2 }], closesAt: f.nowEpochMs + 60_000 } });
        const before = { ...event, courts: [{ ...event.courts[0]!, seats: [{ principalId: guest, partyId: 'b', offerRevision: 1, deadline: null }] }] };
        const guestCourtSession = 'guest-session-' + 'b'.repeat(64);
        for (const room of [lobby, court]) {
            await seedRetentionRoom(f, room);
            const group = (await f.repository.findGroup(room))!;
            const member = (await f.repository.findMember({ ...room, principalId: 'owner' }))!;
            const isLobby = room === lobby;
            await f.repository.putMember({ ...member, role: 'member' });
            await f.repository.putGroup({ ...group, expiresAtEpochMs: before.closesAt, activeMemberCount: 3, ownerPrincipalId: host,
                eventRoom: { guestHosted: true, lobbyGroupId: lobby.groupId, organizerPlaying: false, emptyReturnWindowMs: 1000 } });
            await f.repository.putMember({ ...member, principalId: host, ...(isLobby && { guestLease: { ...lobbyLease, temporaryManager: true } }) });
            await f.repository.putMember({ ...member, principalId: guest, role: 'member', guestLease: { ...lobbyLease, ...(!isLobby && { courtSessionId: guestCourtSession }) } });
        }
        const effects = new EventRoomAccessEffects({ groups: f.repository, sessions: new AuthSessionPersistence(f.runtime), serviceId: 'event', finishedRetentionMs: 3600_000 });
        const writes = await effects.prepare({ before, after: { ...before, organizerId: guest }, command: { action: 'accept-handover', offerId: 'offer' },
            lobbyRef: lobby, actor: { principalId: guest, sessionId: guestCourtSession }, requestId: 'handover', traceId: 'test', nowEpochMs: f.nowEpochMs });
        await f.storage.sql.begin(tx => effects.write(tx, writes));
        expect((await f.repository.findMember({ ...lobby, principalId: host }))?.guestLease).toEqual(lobbyLease);
        expect((await f.repository.findMember({ ...lobby, principalId: guest }))?.guestLease).toEqual({ ...lobbyLease, temporaryManager: true });
        expect((await f.repository.findMember({ ...court, principalId: guest }))?.guestLease).toEqual({ ...lobbyLease, temporaryManager: true, courtSessionId: guestCourtSession });
        expect((await f.repository.findMember({ ...court, principalId: host }))?.status).toBe('left');
    } finally { await f.storage.close(); }
});
