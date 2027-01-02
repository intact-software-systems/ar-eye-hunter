import { describe, expect, it } from 'vitest';

import { MATCHMAKING_ACCOUNTS_NAMESPACE } from '@shared-server/rallar-system/matchmaking/matchmaking-storage-codec.ts';
import { PARTY_ACCOUNTS_NAMESPACE } from '@shared-server/rallar-system/parties/persistence/party-account.ts';

import { createRemovalTestWorld, putAccount, REMOVAL_TEST_NOW } from './create-removal-test-world.ts';

describe('the removal of an account', { timeout: 60_000 }, () => {
    it('removes the account and its place in every friend list, and repeats the first answer', async () => {
        const world = await createRemovalTestWorld();
        try {
            await world.befriendEveryone();

            const first = await world.remove();

            expect(first.right).toEqual({
                clientId: 'client-player',
                username: 'Player',
                endedSessionCount: 1,
                removedAtEpochMs: REMOVAL_TEST_NOW,
                historyKeptUntilEpochMs: REMOVAL_TEST_NOW + 1_000,
                keptRooms: [{ applicationId: 'app', workspaceId: 'main', groupId: 'event-room' }]
            });
            expect(await world.readRowsNaming('client-player')).toEqual([]);
            expect((await world.profiles.readProfile('friend-7')).profile.contacts).toEqual([]);
            expect((await world.remove()).right).toEqual(first.right);
            expect(world.departures).toHaveLength(1);
        }
        finally {
            await world.close();
        }
    });

    it('removes the unused code for a new password with the account', async () => {
        const world = await createRemovalTestWorld();
        try {
            await world.putPasswordReset('client-player');
            await world.putPasswordReset('operator');

            expect((await world.remove()).right?.clientId).toBe('client-player');

            expect((await world.users.readPasswordResetEntry('client-player')).value).toBeUndefined();
            expect(await world.readRowsNaming('client-player')).toEqual([]);
            expect((await world.users.readPasswordResetEntry('operator')).value).toBeDefined();
        }
        finally {
            await world.close();
        }
    });

    it('forgets the devices that the account\'s turn alerts went to, and nobody else\'s', async () => {
        const world = await createRemovalTestWorld();
        try {
            await world.putTurnAlerts('client-player');
            await world.putTurnAlerts('friend-7');
            expect(await world.readRowsNaming('web.push.apple.com/client-player')).toHaveLength(1);

            expect((await world.remove()).right?.clientId).toBe('client-player');

            expect(await world.readRowsNaming('web.push.apple.com/client-player')).toEqual([]);
            expect(await world.readRowsNaming('web.push.apple.com/friend-7')).toHaveLength(1);
        }
        finally {
            await world.close();
        }
    });

    it('leaves a blocked account when it is interrupted, and the same request finishes it', async () => {
        const world = await createRemovalTestWorld();
        try {
            world.interruptNextDeparture();

            expect((await world.remove()).left?.status).toBe(503);
            expect((await world.users.findByClientId('client-player'))?.status).toBe('disabled');
            expect(await world.sessions.findByAccessToken('player-token')).toBeUndefined();
            expect((await world.remove()).right?.endedSessionCount).toBe(1);

            expect(await world.users.findByUsername('player')).toBeUndefined();
        }
        finally {
            await world.close();
        }
    });

    it('leaves no half of a friendship when it is interrupted and the account is unblocked', async () => {
        const world = await createRemovalTestWorld();
        try {
            await world.befriendEveryone();
            await putAccount(world.users, 'friend-7', 'friend-7');
            world.interruptNextDeparture();
            expect((await world.remove()).left?.status).toBe(503);
            await world.unblock();

            expect((await world.changeFriends({ action: 'remove', principalId: 'friend-7' })).right)
                .toMatchObject({ status: 'refused', code: 'request-unavailable' });
            expect((await world.changeFriends({ action: 'request', username: 'friend-7' })).right)
                .toMatchObject({ status: 'applied' });
        }
        finally {
            await world.close();
        }
    });

    it('keeps the friendships whole that a stop between two pages of friend lists has not reached', async () => {
        const world = await createRemovalTestWorld();
        try {
            await world.befriendEveryone();
            await putAccount(world.users, 'friend-0', 'friend-0');
            world.refuseNextPage(({ scope, page }) => scope === 'friend-lists' && page === 1);
            expect((await world.remove()).left?.status).toBe(503);
            await world.unblock();

            expect((await world.changeFriends({ action: 'remove', principalId: 'friend-7' })).right)
                .toMatchObject({ status: 'applied' });
            expect((await world.changeFriends({ action: 'request', username: 'friend-0' })).right)
                .toMatchObject({ status: 'applied' });
        }
        finally {
            await world.close();
        }
    });

    it('deletes the friend list that a closing connection stores again during the removal', async () => {
        const world = await createRemovalTestWorld();
        try {
            await world.befriendEveryone();
            world.observePartyDeparture(world.closeConnection);

            expect((await world.remove()).right?.clientId).toBe('client-player');

            expect(await world.readRowsNaming('client-player')).toEqual([]);
        }
        finally {
            await world.close();
        }
    });

    it('asks for a new request after an hour, which runs every page again', async () => {
        const world = await createRemovalTestWorld();
        try {
            await world.befriendEveryone();
            world.interruptNextDeparture();
            expect((await world.remove()).left?.status).toBe(503);
            await world.befriendEveryone();
            world.advanceClock(61 * 60_000);

            expect((await world.remove()).left).toMatchObject({
                status: 409,
                message: expect.stringContaining('Send the removal again')
            });
            expect(world.departures).toEqual([]);
            expect((await world.remove({ requestId: 'new-request' })).right?.clientId).toBe('client-player');

            expect(await world.readRowsNaming('client-player')).toEqual([]);
            expect((await world.remove()).left?.status).toBe(404);
        }
        finally {
            await world.close();
        }
    });

    it('stops as soon as another removal of the account takes over, which then finishes', async () => {
        const world = await createRemovalTestWorld();
        try {
            const older = world.holdDeparture('older');
            const newer = world.holdDeparture('newer');
            const first = world.remove({ requestId: 'older' });
            await older.reached;
            const second = world.remove({ requestId: 'newer' });
            await newer.reached;
            older.release();

            expect((await first).left).toMatchObject({ status: 409, message: expect.stringContaining('again') });
            expect((await world.users.findByClientId('client-player'))?.status).toBe('disabled');
            newer.release();

            expect((await second).right).toMatchObject({ clientId: 'client-player', endedSessionCount: 0 });
            expect(await world.readRowsNaming('client-player')).toEqual([]);
        }
        finally {
            await world.close();
        }
    });

    it('keeps both account rows until the last page when the rows are one more than a page', async () => {
        const world = await createRemovalTestWorld();
        try {
            // With the principal, the removal's session, the session fence and both account rows: 101.
            await world.putDevices(96);
            const seen: (string | undefined)[] = [];
            world.observePages(async ({ scope }) => {
                if (scope === 'account') {
                    seen.push((await world.users.findByUsername('player'))?.clientId);
                }
            });

            expect((await world.remove()).right?.clientId).toBe('client-player');

            expect(seen).toEqual(['client-player', 'client-player']);
            expect(await world.readRowsNaming('client-player')).toEqual([]);
        }
        finally {
            await world.close();
        }
    });

    it('leaves the username row alone when it belongs to another account', async () => {
        const world = await createRemovalTestWorld();
        try {
            world.observePages(async ({ scope }) => {
                if (scope === 'account') {
                    await putAccount(world.users, 'client-newcomer', 'Player');
                }
            });

            expect((await world.remove()).right?.clientId).toBe('client-player');

            expect((await world.users.findByUsername('player'))?.clientId).toBe('client-newcomer');
        }
        finally {
            await world.close();
        }
    });

    it.each([
        { held: 'a search', namespace: MATCHMAKING_ACCOUNTS_NAMESPACE, value: { searchId: 'search' } },
        { held: 'a party', namespace: PARTY_ACCOUNTS_NAMESPACE, value: { partyId: 'party', invitations: [] } },
        {
            held: 'a party invitation',
            namespace: PARTY_ACCOUNTS_NAMESPACE,
            value: {
                partyId: null,
                invitations: [{ partyId: 'party', invitationId: 'invitation', expiresAtEpochMs: REMOVAL_TEST_NOW + 60_000 }]
            }
        }
    ])('deletes no row while $held still names the account', async ({ namespace, value }) => {
        const world = await createRemovalTestWorld();
        try {
            await world.putDevices(1);
            await world.putScopedRow(namespace, value);
            const before = await world.readRowsNaming('principal=client-player');

            expect((await world.remove()).left).toMatchObject({
                status: 409,
                message: expect.stringContaining('Send the removal again')
            });

            expect(await world.readRowsNaming('principal=client-player')).toEqual(before);
        }
        finally {
            await world.close();
        }
    });

    it('leaves the friend lists first, so nobody can invite the account to a party it has left', async () => {
        const world = await createRemovalTestWorld();
        try {
            await world.befriendEveryone();
            const contacts: number[] = [];
            world.observePartyDeparture(async () => {
                contacts.push((await world.profiles.readProfile('friend-7')).profile.contacts.length);
            });

            await world.remove();

            expect(contacts).toEqual([0]);
        }
        finally {
            await world.close();
        }
    });

    it('still names the rooms it could not leave when it was interrupted between two pages', async () => {
        const world = await createRemovalTestWorld();
        try {
            await world.putDevices(120);
            world.refuseNextPage(({ scope, page }) => scope === 'account' && page === 1);

            expect((await world.remove()).left?.status).toBe(503);
            expect((await world.remove()).right?.keptRooms).toEqual([
                { applicationId: 'app', workspaceId: 'main', groupId: 'event-room' }
            ]);
        }
        finally {
            await world.close();
        }
    });

    it.each([
        { refused: 'another confirmation', input: { confirmUsername: 'player' }, status: 409 },
        { refused: 'an unknown account', input: { username: 'nobody', confirmUsername: 'nobody' }, status: 404 },
        { refused: 'an administrator', input: { username: 'operator', confirmUsername: 'operator' }, status: 409 }
    ])('refuses $refused and changes nothing', async ({ input, status }) => {
        const world = await createRemovalTestWorld();
        try {
            expect((await world.remove(input)).left?.status).toBe(status);

            expect((await world.users.findByClientId('client-player'))?.status).toBe('active');
            expect((await world.users.findByClientId('operator'))?.status).toBe('active');
            expect(await world.sessions.findByAccessToken('player-token')).toBeDefined();
        }
        finally {
            await world.close();
        }
    });
});
