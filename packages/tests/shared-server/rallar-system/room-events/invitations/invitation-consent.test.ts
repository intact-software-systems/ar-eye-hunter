import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import type { NearbyRoomIssuer } from '@shared-server/rallar-system/nearby/read-nearby-room.ts';
import type { InvitationActor } from '@shared-server/rallar-system/room-events/invitations/invitation-command.ts';
import { RoomEventRepository } from '@shared-server/rallar-system/room-events/room-event-repository.ts';
import { projectRoomEventOrganizerView } from '@shared/api/room-events/room-event-organizer-view.ts';
import { changeRoomEvent, projectRoomEvent } from '@shared/api/room-events/room-event.ts';
import { expect, it } from 'vitest';
import { createNearbyRoom, disconnectNearbyHost, joinNearbyRoom, nearbyGuestSession } from '../../nearby/create-nearby-room.ts';
import { commitEventChange } from '../commit-event-change.ts';
import type { AccountInvitationFixture } from './account-invitation-fixture.ts';
import { accept, claim, createAccountParties, invitationId, invite, lobby, recipient, revoke, scope, sender } from './account-invitation-fixture.ts';
import { beforeNextCommit } from './before-next-invitation-commit.ts';

it('requires fresh consent after friendship is restored and the sender shares the same room again', async () => {
    const { submit, invitations, groups, block, fixture, changeFriendship } = await createAccountParties();
    expect((await submit(invite))?.status).toBe('pending');
    expect((await submit(accept))?.status).toBe('accepted');
    await block();
    await changeFriendship(fixture.sessions[1]!, { action: 'unblock', principalId: 'alice' });
    await changeFriendship(fixture.sessions[1]!, { action: 'request', username: 'alice' });
    await changeFriendship(fixture.sessions[0]!, { action: 'accept', principalId: 'bob' });
    await changeFriendship(fixture.sessions[0]!, { action: 'invite', kind: 'room', principalId: 'bob', roomRef: lobby });
    expect(await submit(claim)).toEqual({ status: 'unavailable', invitationId });
    expect(await invitations.view(recipient)).toBeNull();
    expect((await groups.readSnapshot(lobby))?.group.activeMemberCount).toBe(1);
    const replacement = 'b'.repeat(64);
    expect(await submit({ ...invite, requestId: 'fresh-invitation-after-block', request: { ...invite.request, invitationId: replacement } }))
        .toEqual({ status: 'pending', invitationId: replacement });
});

it.each(['revoke', 'decline'] as const)('removes only the matching delivery on %s', async (action) => {
    const { submit, profiles, fixture, changeFriendship } = await createAccountParties();
    const court = { ...scope, groupId: 'court' };
    await changeFriendship(fixture.sessions[0]!, { action: 'invite', kind: 'room', principalId: 'bob', roomRef: court });
    const unrelated = (await profiles.readProfile('bob')).profile.invitations;
    expect(unrelated).toHaveLength(1);
    expect((await submit(invite))?.status).toBe('pending');
    expect((await profiles.readProfile('bob')).profile.invitations).toHaveLength(2);
    const actor = action === 'revoke' ? sender : recipient;
    expect((await submit({ ...actor, requestId: 'withdraw-invitation-001', request: { action, invitationId } }))?.status).toBe(
        action === 'revoke' ? 'revoked' : 'declined'
    );
    expect((await profiles.readProfile('bob')).profile.invitations).toEqual(unrelated);
});

it('counts accounts already admitted to this event after revocation and a fresh invitation', async () => {
    const { submit, invitations } = await createAccountParties();
    expect((await submit(invite))?.status).toBe('pending');
    expect((await submit(accept))?.status).toBe('accepted');
    expect((await submit(claim))?.status).toBe('admitted');
    expect((await submit(revoke))?.status).toBe('revoked');
    const replacement = 'b'.repeat(64);
    expect((await submit({ ...invite, requestId: 'account-renewed-invite', request: { ...invite.request, invitationId: replacement } }))?.status).toBe(
        'pending'
    );
    expect(await invitations.view(recipient)).toMatchObject({ admitted: true, placesNeeded: 0, available: 0 });
    expect((await submit({ ...accept, requestId: 'account-renewed-accept', request: { ...accept.request, invitationId: replacement } }))?.status).toBe(
        'accepted'
    );
    expect(await invitations.view(recipient)).toMatchObject({ admitted: true, placesNeeded: 0, available: 0 });
});

interface GuestPairing extends Pick<AccountInvitationFixture, 'database' | 'groups' | 'invitations' | 'submit' | 'compete' | 'fixture'> {
    readonly first: NearbyRoomIssuer;
    readonly second: NearbyRoomIssuer;
    readonly event: NearbyRoomIssuer;
    actor(issuer: NearbyRoomIssuer): InvitationActor;
    offer(id: string): Promise<() => ReturnType<AccountInvitationFixture['submit']>>;
}

async function createGuestPairing(): Promise<GuestPairing> {
    const { database, groups, submit, invitations, compete, fixture } = await createAccountParties();
    const first = (await createNearbyRoom(database, { ...scope, groupId: 'first' })).issuer;
    const second = (await createNearbyRoom(database, { ...scope, groupId: 'second' })).issuer;
    const event = (await createNearbyRoom(database, { ...scope, groupId: 'event' }, 'event')).issuer;
    const actor = ({ roomRef: source, principalId, sessionId }: typeof first) => ({ source, principalId, sessionId });
    async function offer(id: string) {
        const request = { action: 'open', invitationId: id, lobby: event.roomRef, organizerSessionId: event.sessionId } as const;
        expect((await submit({ ...actor(first), requestId: crypto.randomUUID(), request }))?.status).toBe('pairing');
        expect((await submit({ ...actor(second), requestId: crypto.randomUUID(), request: { action: 'offer', invitationId: id } }))?.status).toBe('offered');
        const offered = await invitations.view(actor(first));
        const confirm = { action: 'confirm', invitationId: id, matchingCode: offered!.matchingCode! } as const;
        return () => submit({ ...actor(first), requestId: crypto.randomUUID(), request: confirm });
    }
    return { database, groups, invitations, submit, compete, fixture, first, second, event, actor, offer };
}

it.each(['sender', 'recipient'])('rejects acceptance if the empty %s party expires at commit', async (side) => {
    const { database, fixture, groups, first, second, event, actor, offer, submit } = await createGuestPairing();
    const source = side === 'sender' ? first.roomRef : second.roomRef;
    await disconnectNearbyHost(database, source);
    const confirm = await offer(invitationId);
    expect((await confirm())?.status).toBe('pending');
    beforeNextCommit(fixture, () => {
        fixture.clock.now = database.nowEpochMs + 30_000;
    });
    const request = { action: 'accept', invitationId } as const;
    const result = await submit({ ...actor(second), requestId: crypto.randomUUID(), request });
    expect(await groups.isTemporaryGroupAvailable((await groups.readSnapshot(source))!.group, fixture.clock.now)).toBe(false);
    expect(await groups.isTemporaryGroupAvailable((await groups.readSnapshot(event.roomRef))!.group, fixture.clock.now)).toBe(true);
    expect(result?.status).toBe('unavailable');
});

it('lets only the receiving leader withdraw an offered guest pairing before confirmation', async () => {
    const { database, submit, first, second, actor, offer } = await createGuestPairing();
    const other = await joinNearbyRoom(database, second.roomRef);
    const confirm = await offer(invitationId);
    const withdraw = (player: typeof first) => submit({ ...actor(player), requestId: crypto.randomUUID(), request: { action: 'decline', invitationId } });
    expect((await withdraw(other))?.status).toBe('unavailable');
    expect((await withdraw(first))?.status).toBe('unavailable');
    expect((await withdraw(second))?.status).toBe('declined');
    expect((await confirm())?.status).toBe('unavailable');
});

it.each(['active', 'moved', 'removed'])('blocks a second guest seat after a fresh invitation and proof when the first seat is %s', async (state) => {
    const { database, groups, invitations, submit, compete, first, second, event, actor, offer } = await createGuestPairing();
    const group = (await groups.readSnapshot(event.roomRef))!.group;
    await groups.putGroup({ ...group, maxMembers: 3 });
    async function claimSeat(id: string, identity: string) {
        const confirm = await offer(id);
        expect((await confirm())?.status).toBe('pending');
        const request = { action: 'accept', invitationId: id } as const;
        expect((await submit({ ...actor(second), requestId: crypto.randomUUID(), request }))?.status).toBe('accepted');
        const access = await nearbyGuestSession(event.roomRef, identity, database.nowEpochMs);
        const guest = {
            principalId: access.clientId,
            sessionId: access.sessionId,
            displayName: 'Ash',
            accessTokenDigest: await hashAuthSecret(access.accessToken)
        };
        const submission = {
            ...actor(second),
            requestId: crypto.randomUUID(),
            request: { action: 'claim', invitationId: id, lobby: event.roomRef, guest }
        } as const;
        const result = await submit(submission);
        if (result?.status === 'admitted') {
            expect((await compete(submission)).right).toEqual(result);
        }
        return result;
    }
    expect((await claimSeat(invitationId, 'c'))?.status).toBe('admitted');
    const member = await nearbyGuestSession(event.roomRef, 'c', database.nowEpochMs);
    const before = (await new RoomEventRepository(database.runtime).read(event.roomRef))!.value;
    const roster = (await groups.readSnapshot(event.roomRef))!.members;
    expect(before.guestClaims).toHaveLength(1);
    expect(projectRoomEvent(before, member.clientId)).not.toHaveProperty('guestClaims');
    expect(projectRoomEventOrganizerView(before, roster)).not.toHaveProperty('guestClaims');
    expect((await submit({ ...actor(first), requestId: crypto.randomUUID(), request: { action: 'revoke', invitationId } }))?.status).toBe('revoked');
    const nowEpochMs = database.nowEpochMs;
    if (state === 'removed') {
        const command = { action: 'remove', targetId: member.clientId, rotateVerifier: '2'.repeat(64) } as const;
        const after = changeRoomEvent({ event: before, command, principalId: event.principalId, nowEpochMs });
        await commitEventChange(database, { before, after, command, actor: event });
    }
    if (state === 'moved') {
        const principalId = member.clientId;
        const proposer = { principalId, sessionId: member.sessionId };
        const propose = { action: 'propose', partyId: 'solo', players: [principalId] } as const;
        const waiting = changeRoomEvent({ event: before, command: propose, principalId, nowEpochMs });
        await commitEventChange(database, { before, after: waiting, command: propose, actor: proposer });
        const transferDigest = '3'.repeat(64);
        const issue = { action: 'issue-transfer', transferDigest, windowMs: 1000 } as const;
        const issued = changeRoomEvent({ event: waiting, command: issue, principalId, nowEpochMs });
        await commitEventChange(database, { before: waiting, after: issued, command: issue, actor: proposer });
        const next = await nearbyGuestSession(event.roomRef, 'e', nowEpochMs);
        const redeem = { action: 'redeem-transfer', transferDigest } as const;
        const after = changeRoomEvent({ event: issued, command: redeem, principalId: next.clientId, nowEpochMs });
        await commitEventChange(database, {
            before: issued,
            after,
            command: redeem,
            actor: { principalId: next.clientId, sessionId: next.sessionId },
            actorGuestLease: roster.find((member) => member.principalId === principalId)!.guestLease!,
            guestTransport: { sessionId: next.sessionId, accessTokenDigest: await hashAuthSecret(next.accessToken) }
        });
    }
    expect((await claimSeat('b'.repeat(64), 'd'))?.status).toBe('unavailable');
    const removed = state === 'removed';
    expect(await invitations.view(actor(second))).toMatchObject({ admitted: !removed, placesNeeded: removed ? 1 : 0, available: removed ? 2 : 1 });
    expect((await groups.readSnapshot(event.roomRef))?.group.activeMemberCount).toBe(removed ? 1 : 2);
});
