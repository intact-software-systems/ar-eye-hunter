import { expect, it, onTestFinished, vi } from 'vitest';

import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { AuthUserRepository } from '@shared-server/rallar-system/auth/persistence/auth-user-repository.ts';
import { FriendsAccountDirectory } from '@shared-server/rallar-system/friends/friends-account-directory.ts';
import { FriendsService } from '@shared-server/rallar-system/friends/friends-service.ts';
import { EventInvitationService } from '@shared-server/rallar-system/room-events/invitations/event-invitation-service.ts';
import type { InvitationSubmission } from '@shared-server/rallar-system/room-events/invitations/invitation-command.ts';
import { RoomEventRepository } from '@shared-server/rallar-system/room-events/room-event-repository.ts';

import { createSqlServerAppInbox, type SqlServerAppInboxTestRuntime } from '../../../rallar-server/create-test-server-app-inbox.ts';
import { drainAppInbox } from '../../../rallar-server/drain-app-inbox.ts';
import { createRetentionDatabaseFixture, type RetentionDatabaseFixture } from '../../group-state/retention/group-retention-database-fixture.ts';
import { PartyServiceFixture, ref } from '../../parties/party-service-fixture.ts';
import { openAccountEvent } from './open-account-event.ts';

const scope = { applicationId: ref.applicationId, workspaceId: ref.workspaceId };
const lobby = { ...scope, groupId: 'game-night' };
const invitationId = 'a'.repeat(64);
const sender = { principalId: 'alice', sessionId: 'session-alice', source: ref };
const recipient = { principalId: 'bob', sessionId: 'session-bob', source: { ...scope, partyId: 'party-two' } };
const invite = {
    ...sender,
    requestId: 'account-party-invite-001',
    request: { action: 'invite', invitationId, lobby, recipientId: recipient.principalId }
} as const;
const accept = { ...recipient, requestId: 'account-party-accept-001', request: { action: 'accept', invitationId } } as const;
const claim = { ...recipient, requestId: 'account-party-claim-001', request: { action: 'claim', invitationId, lobby, guest: null } } as const;

function registerInvitations(database: RetentionDatabaseFixture, fixture: PartyServiceFixture) {
    const { queue, profiles, auth, runtime, groups, sessions, clock } = fixture;
    const nowEpochMs = () => clock.now;
    const serviceId = 'test-invitations';
    const finishedRetentionMs = 60_000;
    const friendLifetimeMs = 15_000;
    const accounts = new FriendsAccountDirectory(
        new AuthUserRepository(runtime),
        sessions.map(({ clientId, username }) => ({
            principalId: clientId,
            username,
            displayName: username
        }))
    );
    const common = { profiles, authSessions: auth, groups, nowEpochMs, timing: undefined };
    const friendsConfig = { serviceId, finishedRetentionMs, invitationLifetimeMs: friendLifetimeMs, maxContacts: 10, maxInvitations: 1 };
    const friends = new FriendsService({ ...common, appInbox: queue.inbox, accounts }, friendsConfig);
    const invitations = new EventInvitationService({
        ...common,
        appInbox: queue.inbox,
        serviceId,
        finishedRetentionMs,
        friendLifetimeMs,
        friends,
        runtime,
        parties: fixture.parties,
        mutations: database.mutations,
        scopes: [scope],
        events: new RoomEventRepository(runtime),
        timing: (event) => fixture.timing.push(event)
    });
    const worker = createSqlServerAppInbox({ database: database.storage.sql, nowEpochMs });
    const competing = new FriendsService({ ...common, appInbox: worker.inbox, accounts }, friendsConfig);
    worker.inbox.start();
    onTestFinished(() => worker.inbox.stop());
    return { invitations, friends, block: () => blockSender(competing, worker, sessions[1]!) };
}

async function blockSender(friends: FriendsService, worker: SqlServerAppInboxTestRuntime, session: IssuedAuthSession) {
    const blocked = await drainAppInbox(
        worker.reader,
        friends.mutate.submit({
            traceId: 'block',
            command: {
                principalId: session.clientId,
                sessionId: session.sessionId,
                sessionIssuedAtEpochMs: session.issuedAtEpochMs,
                sessionExpiresAtEpochMs: session.expiresAtEpochMs,
                requestId: 'block',
                capturedAtEpochMs: null,
                request: { action: 'block', principalId: sender.principalId }
            }
        })
    );
    expect(blocked.right?.status).toBe('applied');
}

async function createAccountParties() {
    const database = await createRetentionDatabaseFixture();
    onTestFinished(() => database.storage.close());
    const fixture = new PartyServiceFixture(database.storage, 2);
    await fixture.seedAccounts();
    const { queue, profiles, groups, sessions, clock, parties, timing } = fixture;
    const { invitations, friends, block } = registerInvitations(database, fixture);
    onTestFinished(() => queue.inbox.stop());
    queue.inbox.start();
    for (const actor of [sender, recipient]) {
        const created = await fixture.run(fixture.command(actor.principalId, 'create', {
            ref: actor.source,
            expectedRosterRevision: null,
            intent: { action: 'create' }
        }));
        expect(created?.status).toBe('applied');
    }
    await openAccountEvent({ ...database, owner: sessions[0]!, nowEpochMs: clock.now }, lobby);
    async function submit(input: InvitationSubmission) {
        const result = await drainAppInbox(queue.reader, invitations.submit(input, input.requestId));
        expect(result.left).toBeUndefined();
        return result.right;
    }
    return { parties, timing, profiles, invitations, friends, groups, submit, block };
}

it('delivers a single friend invitation and admits only after recipient consent and a separate claim', async () => {
    const { parties, profiles, invitations, groups, submit } = await createAccountParties();
    expect(await submit(invite)).toEqual({ status: 'pending', invitationId });
    expect(await submit(invite)).toEqual({ status: 'pending', invitationId });
    expect((await profiles.readProfile(recipient.principalId)).profile.invitations).toMatchObject([{
        kind: 'room',
        roomRef: lobby,
        senderPrincipalId: sender.principalId
    }]);
    expect(await invitations.view(recipient)).toMatchObject({ status: 'pending', side: 'recipient', available: 1, placesNeeded: 1, admitted: false });
    expect(await submit({ ...claim, requestId: 'account-party-claim-early' })).toEqual({ status: 'unavailable', invitationId });
    expect(await submit(accept)).toEqual({ status: 'accepted', invitationId });
    expect((await groups.readSnapshot(lobby))?.group.activeMemberCount).toBe(1);
    expect(await submit(claim)).toEqual({ status: 'admitted', invitationId });
    expect(await submit(claim)).toEqual({ status: 'admitted', invitationId });
    expect(await invitations.view(recipient)).toMatchObject({ status: 'accepted', available: 0, placesNeeded: 0, admitted: true });
    expect((await groups.readSnapshot(lobby))?.group.activeMemberCount).toBe(2);
    for (const actor of [sender, recipient]) {
        expect((await parties.read(actor.source)).record?.members.map((member) => member.principalId)).toEqual([actor.principalId]);
    }
});

it('withdraws unused access when the recipient blocks the sender after acceptance', async () => {
    const { invitations, groups, submit, block } = await createAccountParties();
    expect((await submit(invite))?.status).toBe('pending');
    expect((await submit(accept))?.status).toBe('accepted');
    await block();
    expect(await invitations.view(recipient)).toBeNull();
    expect(await submit(claim)).toEqual({ status: 'unavailable', invitationId });
    expect((await groups.readSnapshot(lobby))?.group.activeMemberCount).toBe(1);
});

it('rechecks friendship when another worker commits a block between the delivery read and write', async () => {
    const { timing, friends, profiles, invitations, submit, block } = await createAccountParties();
    const observe = friends.readMutation.bind(friends);
    vi.spyOn(friends, 'readMutation').mockImplementationOnce(async (...args) => {
        const stale = await observe(...args);
        await block();
        return stale;
    });
    expect(await submit(invite)).toEqual({ status: 'unavailable', invitationId });
    expect(await invitations.view(sender)).toBeNull();
    expect((await profiles.readProfile(recipient.principalId)).profile.invitations).toEqual([]);
    const writes = timing.filter((event) => event.requestId === invite.requestId && event.operation === 'write');
    expect(writes.map((event) => event.status)).toEqual(['error', 'ok']);
});
