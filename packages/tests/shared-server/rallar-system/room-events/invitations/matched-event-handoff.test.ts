import { expect, it, onTestFinished } from 'vitest';

import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { MatchmakingService } from '@shared-server/rallar-system/matchmaking/matchmaking-service.ts';
import { EventRoomAccessEffects } from '@shared-server/rallar-system/room-events/group-access/event-room-access-effects.ts';
import type { GuestEventCreation } from '@shared-server/rallar-system/room-events/guest-event-creation.ts';
import { RoomEventRepository } from '@shared-server/rallar-system/room-events/room-event-repository.ts';
import { TemporaryEventService } from '@shared-server/rallar-system/room-events/temporary-event-service.ts';
import { decodeRoomEventView } from '@shared/api/room-events/decode-room-event-view.ts';
import { decodeEventInvitationView } from '@shared/api/room-events/event-invitation.ts';

import { createSqlServerAppInbox } from '../../../rallar-server/create-test-server-app-inbox.ts';
import { drainAppInbox } from '../../../rallar-server/drain-app-inbox.ts';
import { createNearbyRoom, nearbyGuestSession } from '../../nearby/create-nearby-room.ts';
import { createAccountParties, scope, type AccountInvitationFixture } from './account-invitation-fixture.ts';
import { beforeNextCommit } from './before-next-invitation-commit.ts';

const lobby = { ...scope, groupId: 'destination' };
const court = { ...scope, groupId: 'opposing-court' };
const policy = {
    players: 2,
    confirmationTimeoutMs: 10000,
    searchTimeoutMs: 30000,
    maxSearching: 16,
    eventFormats: [{ activity: 'rotation', capacity: 2, courtCapacities: [2] }]
};

function createEventServices({ database, fixture, invitations }: AccountInvitationFixture) {
    const { runtime, parties, groups, clients, auth, matchmaking, clock } = fixture;
    const nowEpochMs = () => clock.now;
    const queue = createSqlServerAppInbox({ database: database.storage.sql, nowEpochMs });
    const eventMatches = { repository: matchmaking, invitations, policiesByApplication: { game: policy }, timing: undefined };
    const config = { serviceId: 'test-hosting', finishedRetentionMs: 60_000 };
    const common = { groups, appInbox: queue.inbox, authSessions: auth, nowEpochMs };
    const search = new MatchmakingService({ ...common, ...eventMatches, parties, clients }, {
        ...config,
        policiesByApplication: eventMatches.policiesByApplication,
        partyOffersEnabled: false,
        defaultPolicy: policy
    });
    const roomAccess = new EventRoomAccessEffects({ ...config, groups, sessions: auth });
    const events = new TemporaryEventService({ ...common, runtime, roomAccess, eventMatches }, {
        ...config,
        organizerIds: [],
        handoverWindowMs: 1000
    });
    queue.inbox.start();
    onTestFinished(() => queue.inbox.stop());
    return {
        events,
        search,
        queue,
        host: (command: GuestEventCreation) => drainAppInbox(queue.reader, events.createGuest.submit({ command, traceId: command.requestId }))
    };
}

async function proposeMatch(input: AccountInvitationFixture) {
    const { database, fixture } = input;
    const { search, queue, host, events } = createEventServices(input);
    const managers = [];
    for (const groupId of ['first', 'second']) {
        const source = { ...scope, groupId };
        const { issuer } = await createNearbyRoom(database, source);
        const { principalId, sessionId } = issuer;
        const session = (await fixture.auth.findSessionBySessionIdEntry(sessionId))!.value;
        const roster = await search.readEventMatch(source, principalId, sessionId);
        const command = {
            scope,
            groupId,
            principalId,
            sessionId,
            sessionIssuedAtEpochMs: session.issuedAtEpochMs,
            sessionExpiresAtEpochMs: session.expiresAtEpochMs,
            requestId: 'start-' + groupId,
            request: { action: 'start-event', searchId: groupId, activity: 'rotation', rosterRevision: roster!.rosterRevision },
            capturedAtEpochMs: null,
            serviceId: null,
            policy: null
        } as const;
        const result = await drainAppInbox(queue.reader, search.mutate.submit({ command, traceId: groupId }));
        expect(result.right?.status).toBe('applied');
        managers.push({ source, principalId, sessionId });
        fixture.clock.now++;
    }
    const sender = managers[0]!;
    const recipient = managers[1]!;
    const match = await search.readEventMatch(sender.source, sender.principalId, sender.sessionId);
    expect(match).toMatchObject({ host: true, status: 'proposed' });
    const creator = await nearbyGuestSession(lobby, 'c', fixture.clock.now);
    const expiresAtEpochMs = match!.expiresAtEpochMs!;
    const command = {
        roomRef: lobby,
        match: { ...sender, searchId: 'first', expiresAtEpochMs },
        requestId: 'create-opposing',
        principalId: creator.clientId,
        capacity: 2,
        lifetimeMs: 120_000,
        emptyReturnWindowMs: 60_000,
        invitationVerifier: 'a'.repeat(64),
        guestTransport: { sessionId: creator.sessionId, accessTokenDigest: await hashAuthSecret(creator.accessToken) },
        courts: [{ groupId: court.groupId, capacity: 2 }]
    };
    return { sender, recipient, command, expiresAtEpochMs, host, queue, events };
}

it('preserves the agreed activity in both private views regardless of the host title', async () => {
    const context = await createAccountParties();
    const { recipient, command, host, events } = await proposeMatch(context);
    expect((await host({ ...command, displayName: 'Battleship · Alex' })).right).toEqual({ revision: 1 });
    const invitation = decodeEventInvitationView(await context.invitations.view(recipient));
    expect.soft(invitation).toMatchObject({ matchedActivity: 'rotation', title: 'Battleship · Alex' });
    const actor = { principalId: command.principalId, sessionId: command.guestTransport.sessionId };
    const view = decodeRoomEventView(await events.read(lobby, actor));
    expect.soft(view).toMatchObject({ matchedActivity: 'rotation' });
    expect(() => decodeEventInvitationView({ ...invitation, matchedActivity: 'bad/activity' })).toThrow();
    expect(() => decodeRoomEventView({ ...view, matchedActivity: null })).toThrow();
});

it('rolls back the whole handoff when the proposal expires after reading both managers', async () => {
    const context = await createAccountParties();
    const { fixture, groups, invitations } = context;
    const { sender, recipient, command, expiresAtEpochMs, host, queue } = await proposeMatch(context);
    beforeNextCommit({ queue }, () => {
        fixture.clock.now = expiresAtEpochMs;
    });
    expect((await host(command)).left?.status).toBe(403);
    expect(fixture.clock.now).toBe(expiresAtEpochMs);
    expect(await new RoomEventRepository(fixture.runtime).read(lobby)).toBeNull();
    expect(await groups.findGroup(lobby)).toBeUndefined();
    expect(await groups.findGroup(court)).toBeUndefined();
    expect(await fixture.auth.findSessionBySessionIdEntry(command.guestTransport.sessionId)).toBeUndefined();
    for (const actor of [sender, recipient]) {
        expect(await invitations.view(actor)).toBeNull();
        expect(await groups.findGroup(actor.source)).toBeDefined();
    }
    expect((await fixture.matchmaking.read(scope)).pool.proposals).toHaveLength(1);
});

it.each(['accept', 'decline'] as const)('keeps gathering names private before and after %s', async (action) => {
    const context = await createAccountParties();
    const { invitations, submit } = context;
    const { sender, recipient, command, host } = await proposeMatch(context);
    expect((await host(command)).right).toEqual({ revision: 1 });
    const pending = await invitations.view(recipient);
    expect.soft(pending).toMatchObject({ status: 'pending', counterpart: null });
    expect.soft(await invitations.view(sender)).toMatchObject({ status: 'pending', counterpart: null });
    const request = { action, invitationId: pending!.invitationId };
    const result = await submit({ ...recipient, requestId: 'decide-matched-event-001', request });
    const status = action === 'accept' ? 'accepted' : 'declined';
    expect(result?.status).toBe(status);
    for (const manager of [sender, recipient]) {
        expect.soft(await invitations.view(manager)).toMatchObject({ status, counterpart: null });
    }
});

it('only the winning host request creates a lobby when two requests race on the same proposal', async () => {
    const context = await createAccountParties();
    const { fixture, groups, invitations } = context;
    const { sender, recipient, command, host, queue } = await proposeMatch(context);
    const competing = createEventServices(context);
    const destination = { ...scope, groupId: 'winning-lobby' };
    const creator = await nearbyGuestSession(destination, 'e', fixture.clock.now);
    const winner = {
        ...command,
        requestId: 'create-second-opposing',
        roomRef: destination,
        principalId: creator.clientId,
        guestTransport: { sessionId: creator.sessionId, accessTokenDigest: await hashAuthSecret(creator.accessToken) },
        courts: [{ groupId: 'winning-court', capacity: 2 }]
    };
    beforeNextCommit({ queue }, async () => {
        expect((await competing.host(winner)).right).toEqual({ revision: 1 });
    });
    expect((await host(command)).left?.status).toBe(403);
    expect(await groups.findGroup(lobby)).toBeUndefined();
    expect(await groups.findGroup(court)).toBeUndefined();
    expect(await fixture.auth.findSessionBySessionIdEntry(command.guestTransport.sessionId)).toBeUndefined();
    expect((await fixture.matchmaking.read(scope)).pool.proposals).toEqual([]);
    for (const actor of [sender, recipient]) {
        expect(await invitations.view(actor)).toMatchObject({ status: 'pending', lobby: destination });
    }
    expect((await host(winner)).right).toEqual({ revision: 1 });
});

it.each(['before', 'at'] as const)('enforces the voluntary entry window when acceptance commits %s the proposal deadline', async (when) => {
    const context = await createAccountParties();
    const { fixture, groups, invitations, submit } = context;
    const { recipient, command, expiresAtEpochMs, host } = await proposeMatch(context);
    expect((await host(command)).right).toEqual({ revision: 1 });
    const pending = await invitations.view(recipient);
    expect(pending).toMatchObject({ status: 'pending', admitted: false, available: 1, placesNeeded: 1, expiresAtEpochMs });
    const invitationId = pending!.invitationId;
    beforeNextCommit(fixture, () => {
        fixture.clock.now = expiresAtEpochMs - (when === 'before' ? 1 : 0);
    });
    fixture.clock.now += 250;
    const accept = { ...recipient, requestId: 'accept-matched-event-001', request: { action: 'accept', invitationId } } as const;
    const accepted = await submit(accept);
    expect(accepted?.status).toBe(when === 'before' ? 'accepted' : 'unavailable');
    expect(await submit(accept)).toEqual(accepted);
    const outcomes = fixture.timing.filter((event) => event.component === 'matchmaking-outcome');
    expect(outcomes).toMatchObject(
        when === 'before'
            ? [
                { operation: 'started', durationMs: 250, details: { format: 'event' } }
            ]
            : []
    );
    expect((await groups.readSnapshot(lobby))?.group.activeMemberCount).toBe(1);
    fixture.clock.now = expiresAtEpochMs + 1000;
    const session = await nearbyGuestSession(lobby, 'd', fixture.clock.now);
    const guest = {
        principalId: session.clientId,
        sessionId: session.sessionId,
        displayName: 'Player',
        accessTokenDigest: await hashAuthSecret(session.accessToken)
    };
    const result = await submit({ ...recipient, requestId: 'join-matched-event-001', request: { action: 'claim', invitationId, lobby, guest } });
    if (when === 'at') {
        expect(result?.status).toBe('unavailable');
        expect(await invitations.view(recipient)).toBeNull();
        expect((await groups.readSnapshot(lobby))?.group.activeMemberCount).toBe(1);
        return;
    }
    expect(result?.status).toBe('admitted');
    expect((await groups.readSnapshot(lobby))?.group.activeMemberCount).toBe(2);
    const event = await new RoomEventRepository(fixture.runtime).read(lobby);
    expect(event?.value.guestClaims).toHaveLength(2);
    expect(event?.value.guestClaims).toContainEqual(expect.objectContaining({ principalId: command.principalId, matchSide: 'a' }));
    expect(event?.value.guestClaims).toContainEqual(expect.objectContaining({ principalId: session.clientId, matchSide: 'b' }));
});
