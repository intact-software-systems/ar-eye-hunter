import { expect, it, vi } from 'vitest';

import { writeAppOutboxInsert } from '@shared-server/rallar-system/app-outbox/app-outbox-insert.ts';
import { computeSha256CanonicalJson } from '@shared-server/rallar-system/protocol/compute-sha256-canonical-json.ts';
import { computeViewInvalidationPublication } from '@shared-server/rallar-system/websocket/outbox/compute-view-invalidation-publication.ts';
import type { PartyServiceFixture } from '../../parties/party-service-fixture.ts';
import {
    accept,
    claim,
    createAccountParties,
    finishedRetentionMs,
    friendLifetimeMs,
    invitationId,
    invite,
    lobby,
    recipient,
    revoke,
    scope,
    sender,
    serviceId
} from './account-invitation-fixture.ts';

function beforeNextCommit(fixture: PartyServiceFixture, intervene: () => Promise<void> | void) {
    const { inbox } = fixture.queue;
    const commit = inbox.commit.bind(inbox);
    vi.spyOn(inbox, 'commit').mockImplementationOnce(async (context, result, write) => {
        await intervene();
        return commit(context, result, write);
    });
}

function expectWriteRetry(fixture: PartyServiceFixture, requestId: string) {
    const writes = fixture.timing.filter((event) => event.requestId === requestId && event.operation === 'write');
    expect(writes.map((event) => event.status)).toEqual(['error', 'ok']);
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

it('resolves retained invitation receipts and conflicts before sampling a new invitation clock', async () => {
    const { invitationClock, submit, compete } = await createAccountParties();
    const receipt = await submit(invite);
    expect(receipt).toEqual({ status: 'pending', invitationId });
    invitationClock.mockClear();
    expect((await compete(invite)).right).toEqual(receipt);
    const conflict = await compete({ ...invite, request: { ...invite.request, recipientId: 'other' } });
    expect(conflict.left?.code).toBe('app-inbox-idempotency-conflict');
    expect(invitationClock).not.toHaveBeenCalled();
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
    const { fixture, friends, profiles, invitations, submit, block } = await createAccountParties();
    const observe = friends.readMutation.bind(friends);
    vi.spyOn(friends, 'readMutation').mockImplementationOnce(async (...args) => {
        const stale = await observe(...args);
        await block();
        return stale;
    });
    expect(await submit(invite)).toEqual({ status: 'unavailable', invitationId });
    expect(await invitations.view(sender)).toBeNull();
    expect((await profiles.readProfile(recipient.principalId)).profile.invitations).toEqual([]);
    expectWriteRetry(fixture, invite.requestId);
});

it('keeps a concurrent revocation authoritative when a stale acceptance retries and replays', async () => {
    const { fixture, invitations, submit, compete } = await createAccountParties();
    expect((await submit(invite))?.status).toBe('pending');
    beforeNextCommit(fixture, async () => {
        expect((await compete(revoke)).right).toEqual({ status: 'revoked', invitationId });
    });
    expect(await submit(accept)).toEqual({ status: 'unavailable', invitationId });
    expectWriteRetry(fixture, accept.requestId);
    expect(await submit(accept)).toEqual({ status: 'unavailable', invitationId });
    expect((await compete({ ...accept, request: { action: 'decline', invitationId } })).left?.code).toBe('app-inbox-idempotency-conflict');
    expect(await submit(claim)).toEqual({ status: 'unavailable', invitationId });
    for (const actor of [sender, recipient]) {
        expect(await invitations.view(actor)).toMatchObject({ status: 'revoked', invitationId });
    }
});

it('expires a claim between submission and delivery without forgetting the accepted receipt', async () => {
    const { fixture, profiles, invitations, groups, submit } = await createAccountParties();
    expect((await submit(invite))?.status).toBe('pending');
    expect((await submit(accept))?.status).toBe('accepted');
    const read = profiles.readProfiles.bind(profiles);
    vi.spyOn(profiles, 'readProfiles').mockImplementationOnce(async (...args) => {
        const observed = await read(...args);
        fixture.clock.now += friendLifetimeMs;
        return observed;
    });
    expect(await submit(claim)).toEqual({ status: 'unavailable', invitationId });
    expect(await invitations.view(recipient)).toBeNull();
    expect(await submit(accept)).toEqual({ status: 'accepted', invitationId });
    expect((await groups.readSnapshot(lobby))?.group.activeMemberCount).toBe(1);
});

it.each(['consent', 'claimant', 'organizer'])('rejects a claim when the %s deadline passes after the worker read and before commit', async (deadline) => {
    const { fixture, invitations, groups, submit } = await createAccountParties();
    expect((await submit(invite))?.status).toBe('pending');
    expect((await submit(accept))?.status).toBe('accepted');
    const expiresAt = fixture.clock.now + (deadline === 'consent' ? friendLifetimeMs : 5_000);
    if (deadline !== 'consent') {
        const session = fixture.sessions[deadline === 'claimant' ? 1 : 0]!;
        await fixture.auth.putSession({ ...session, expiresAtEpochMs: expiresAt });
    }
    beforeNextCommit(fixture, () => {
        fixture.clock.now = expiresAt;
    });
    const result = await submit(claim);
    expectWriteRetry(fixture, claim.requestId);
    expect(await invitations.view(recipient)).toBeNull();
    expect(result).toEqual({ status: 'unavailable', invitationId });
    expect((await groups.readSnapshot(lobby))?.group.activeMemberCount).toBe(1);
});

it('admits only the first member to commit when two members read the last place', async () => {
    const { fixture, changeFriendship, invitations, submit, compete, groups } = await createAccountParties();
    const carol = fixture.sessions[2]!;
    await changeFriendship(carol, { action: 'request', username: recipient.principalId });
    await changeFriendship(fixture.sessions[1]!, { action: 'accept', principalId: carol.clientId });
    await fixture.run(fixture.command(recipient.principalId, 'invite-member', {
        ref: recipient.source,
        expectedRosterRevision: 0,
        intent: { action: 'invite', principalId: carol.clientId, invitationId: 'join' }
    }));
    await fixture.run(fixture.command(carol.clientId, 'join-party', {
        ref: recipient.source,
        expectedRosterRevision: null,
        intent: { action: 'accept', invitationId: 'join' }
    }));
    expect((await submit(invite))?.status).toBe('pending');
    expect((await submit(accept))?.status).toBe('accepted');
    const other = { ...claim, principalId: carol.clientId, sessionId: carol.sessionId, requestId: 'account-party-claim-carol' };
    expect(await invitations.view(other)).toMatchObject({ available: 1, placesNeeded: 2, leader: false });
    beforeNextCommit(fixture, async () => {
        expect((await compete(other)).right).toEqual({ status: 'admitted', invitationId });
    });
    expect(await submit(claim)).toEqual({ status: 'full', invitationId });
    expectWriteRetry(fixture, claim.requestId);
    expect(await submit(other)).toEqual({ status: 'admitted', invitationId });
    expect(await submit(claim)).toEqual({ status: 'full', invitationId });
    expect(await invitations.view(recipient)).toMatchObject({ available: 0, placesNeeded: 1, admitted: false });
    expect(await invitations.view(other)).toMatchObject({ admitted: true });
    expect((await groups.readSnapshot(lobby))?.group.activeMemberCount).toBe(2);
});

it('rolls back the claim, lobby membership, events and all notices if the final recipient notice collides', async () => {
    const { fixture, database, invitations, groups, submit, compete } = await createAccountParties();
    expect((await submit(invite))?.status).toBe('pending');
    expect((await submit(accept))?.status).toBe('accepted');
    const notice = computeViewInvalidationPublication({
        scope,
        serviceId,
        resource: 'party',
        principalIds: [recipient.principalId],
        traceId: claim.requestId,
        retentionMs: finishedRetentionMs,
        createdAtEpochMs: fixture.clock.now,
        changeId: computeSha256CanonicalJson({ invitationId, actor: recipient.principalId, requestId: claim.requestId })
    });
    const { sql } = database.storage;
    await sql.begin((transaction) => writeAppOutboxInsert(transaction, notice.outbox[0]!));
    const outbox = () => sql`select ri_resource_id from resource_inbox where ri_type_id in ('APP_OUTBOX','WS_OUTBOX') order by ri_resource_id`;
    const notices = await outbox();
    const before = await groups.readSnapshot(lobby);
    const events = await groups.listEvents(lobby);
    expect((await compete(claim)).left?.code).toBe('resource-inbox-invariant-corruption');
    expect(await groups.readSnapshot(lobby)).toEqual(before);
    expect(await groups.listEvents(lobby)).toEqual(events);
    expect(await outbox()).toEqual(notices);
    expect(await invitations.view(recipient)).toMatchObject({ available: 1, placesNeeded: 1, admitted: false });
    expect((await submit({ ...claim, requestId: 'account-party-retry-claim' }))?.status).toBe('admitted');
});
