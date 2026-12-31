import { expect, onTestFinished, vi, type Mock } from 'vitest';

import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { AuthUserRepository } from '@shared-server/rallar-system/auth/persistence/auth-user-repository.ts';
import { FriendsAccountDirectory } from '@shared-server/rallar-system/friends/friends-account-directory.ts';
import { FriendsService } from '@shared-server/rallar-system/friends/friends-service.ts';
import { EventInvitationService } from '@shared-server/rallar-system/room-events/invitations/event-invitation-service.ts';
import type { InvitationSubmission } from '@shared-server/rallar-system/room-events/invitations/invitation-command.ts';
import { RoomEventRepository } from '@shared-server/rallar-system/room-events/room-event-repository.ts';
import type { FriendsRequest } from '@shared/api/friends/friends-request.ts';
import type { EventInvitationResult } from '@shared/api/room-events/event-invitation.ts';

import { createSqlServerAppInbox, type SqlServerAppInboxTestRuntime } from '../../../rallar-server/create-test-server-app-inbox.ts';
import { drainAppInbox } from '../../../rallar-server/drain-app-inbox.ts';
import { createRetentionDatabaseFixture, type RetentionDatabaseFixture } from '../../group-state/retention/group-retention-database-fixture.ts';
import { PartyServiceFixture, ref } from '../../parties/party-service-fixture.ts';
import { openAccountEvent } from './open-account-event.ts';

export const scope = { applicationId: ref.applicationId, workspaceId: ref.workspaceId };
export const lobby = { ...scope, groupId: 'game-night' };
export const invitationId = 'a'.repeat(64);
export const sender = { principalId: 'alice', sessionId: 'session-alice', source: ref };
export const recipient = { principalId: 'bob', sessionId: 'session-bob', source: { ...scope, partyId: 'party-two' } };
export const invite = {
    ...sender,
    requestId: 'account-party-invite-001',
    request: { action: 'invite', invitationId, lobby, recipientId: recipient.principalId }
} as const;
export const accept = { ...recipient, requestId: 'account-party-accept-001', request: { action: 'accept', invitationId } } as const;
export const claim = { ...recipient, requestId: 'account-party-claim-001', request: { action: 'claim', invitationId, lobby, guest: null } } as const;
export const revoke = { ...sender, requestId: 'account-party-revoke-001', request: { action: 'revoke', invitationId } } as const;
export const serviceId = 'test-invitations';
export const finishedRetentionMs = 60_000;
export const friendLifetimeMs = 15_000;

interface InvitationServices {
    readonly invitationClock: Mock<() => number>;
    readonly invitations: EventInvitationService;
    readonly friends: FriendsService;
    compete(input: InvitationSubmission): ReturnType<EventInvitationService['submit']>;
    changeFriendship(session: IssuedAuthSession, request: FriendsRequest): Promise<void>;
}

export interface AccountInvitationFixture extends InvitationServices, Pick<PartyServiceFixture, 'parties' | 'profiles' | 'groups'> {
    readonly database: RetentionDatabaseFixture;
    readonly fixture: PartyServiceFixture;
    submit(input: InvitationSubmission): Promise<EventInvitationResult | undefined>;
    block(): Promise<void>;
}

function registerInvitations(database: RetentionDatabaseFixture, fixture: PartyServiceFixture): InvitationServices {
    const { queue, profiles, auth, runtime, groups, sessions, clock } = fixture;
    const nowEpochMs = () => clock.now;
    const invitationClock = vi.fn(nowEpochMs);
    const accounts = new FriendsAccountDirectory(
        new AuthUserRepository(runtime),
        sessions.map(({ clientId, username }) => ({
            principalId: clientId,
            username,
            displayName: username
        }))
    );
    const common = { profiles, authSessions: auth, groups, nowEpochMs, timing: undefined };
    const friendsConfig = {
        serviceId,
        finishedRetentionMs,
        invitationLifetimeMs: friendLifetimeMs,
        partyOffersEnabled: false,
        maxContacts: 10,
        maxInvitations: 2
    };
    const friends = new FriendsService({ ...common, appInbox: queue.inbox, accounts }, friendsConfig);
    const dependencies: EventInvitationService.Dependencies = {
        ...common,
        nowEpochMs: invitationClock,
        appInbox: queue.inbox,
        serviceId,
        finishedRetentionMs,
        friendLifetimeMs,
        friends,
        runtime,
        matchmaking: fixture.matchmaking,
        parties: fixture.parties,
        mutations: database.mutations,
        scopes: [scope],
        events: new RoomEventRepository(runtime),
        timing: (event) => fixture.timing.push(event)
    };
    const invitations = new EventInvitationService(dependencies);
    const worker = createSqlServerAppInbox({ database: database.storage.sql, nowEpochMs });
    const competing = new FriendsService({ ...common, appInbox: worker.inbox, accounts }, friendsConfig);
    const second = new EventInvitationService({ ...dependencies, appInbox: worker.inbox, friends: competing });
    worker.inbox.start();
    onTestFinished(() => worker.inbox.stop());
    return {
        invitationClock,
        invitations,
        friends,
        compete: (input: InvitationSubmission) => drainAppInbox(worker.reader, second.submit(input, input.requestId)),
        changeFriendship: (session: IssuedAuthSession, request: FriendsRequest) => changeFriendship({ friends: competing, worker }, session, request)
    };
}

async function changeFriendship(
    { friends, worker }: { friends: FriendsService; worker: SqlServerAppInboxTestRuntime; },
    session: IssuedAuthSession,
    request: FriendsRequest
) {
    const result = await drainAppInbox(
        worker.reader,
        friends.mutate.submit({
            traceId: request.action,
            command: {
                principalId: session.clientId,
                sessionId: session.sessionId,
                sessionIssuedAtEpochMs: session.issuedAtEpochMs,
                sessionExpiresAtEpochMs: session.expiresAtEpochMs,
                requestId: request.action,
                capturedAtEpochMs: null,
                request
            }
        })
    );
    expect(result.right?.status).toBe('applied');
}

export async function createAccountParties(): Promise<AccountInvitationFixture> {
    const database = await createRetentionDatabaseFixture();
    onTestFinished(() => database.storage.close());
    const fixture = new PartyServiceFixture(database.storage, 3);
    await fixture.seedAccounts();
    const { queue, profiles, groups, sessions, clock, parties } = fixture;
    const services = registerInvitations(database, fixture);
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
        const result = await drainAppInbox(queue.reader, services.invitations.submit(input, input.requestId));
        expect(result.left).toBeUndefined();
        return result.right;
    }
    const block = () => services.changeFriendship(sessions[1]!, { action: 'block', principalId: sender.principalId });
    return { fixture, database, parties, profiles, groups, submit, block, ...services };
}
