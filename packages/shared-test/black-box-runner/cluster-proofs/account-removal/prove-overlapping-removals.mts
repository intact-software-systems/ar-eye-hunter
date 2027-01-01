import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import type postgres from 'postgres';

import { AccountRemovalPeople, PROOF_SCOPE, type ProofPerson } from './account-removal-people.mts';

const SCOPE_PATH = `apps/${PROOF_SCOPE.applicationId}/workspaces/${PROOF_SCOPE.workspaceId}`;
const ROOMS_PATH = `/api/state/${SCOPE_PATH}/groups`;
const SEARCH_PATH = `/api/matchmaking/${SCOPE_PATH}`;
const ROOM_COUNT = 6;

export interface OverlappingRemovalsInput {
    readonly sql: postgres.Sql;
    readonly admin: ProofPerson;
    readonly baseUrls: readonly [string, string];
}

/**
 * A second removal of the same account starts on another process while the first one leaves its rooms, as after a
 * reload of the console. Every room that somebody else plays in stays open, and a search of the account holds up nobody.
 */
export async function proveOverlappingRemovals({ sql, admin, baseUrls }: OverlappingRemovalsInput): Promise<void> {
    const people = new AccountRemovalPeople(baseUrls[0], 'overlap');
    const reloaded = new AccountRemovalPeople(baseUrls[1], 'overlap-reloaded');
    const [owner, friend] = [await people.register('room-owner'), await people.register('room-friend')];
    for (let index = 0; index < ROOM_COUNT; index++) {
        await openSharedRoom(people, { owner, member: friend, groupId: `overlap-owned-${index}` });
        await openSharedRoom(people, { owner: friend, member: owner, groupId: `overlap-joined-${index}` });
    }
    await people.change(owner, SEARCH_PATH, { action: 'start', searchId: 'search-of-the-owner' });

    const path = '/api/admin/operations/accounts/remove';
    const removal = { username: owner.username, confirmUsername: owner.username };
    const first = people.post(admin, path, removal);
    await delay(250);
    const answers = await Promise.all([first, reloaded.post(admin, path, removal)]);

    assert.ok(answers.some(({ status }) => status === 200), JSON.stringify(answers));
    assert.ok(answers.every(({ status }) => [200, 404, 409].includes(status)), JSON.stringify(answers));
    await assertRoomsWentToTheFriend(sql, owner, friend);
    const searched = await people.change(friend, SEARCH_PATH, { action: 'start', searchId: 'search-of-the-friend' });
    assert.equal(searched.status, 'applied');
    console.log(JSON.stringify({ outcome: 'overlap-proved', statuses: answers.map(({ status }) => status) }));
}

interface SharedRoomInput {
    readonly owner: ProofPerson;
    readonly member: ProofPerson;
    readonly groupId: string;
}

async function openSharedRoom(
    people: AccountRemovalPeople,
    { owner, member, groupId }: SharedRoomInput
): Promise<void> {
    await people.change(owner, ROOMS_PATH, {
        groupId,
        displayName: groupId,
        kind: 'room',
        joinMode: 'open',
        createdByPrincipalId: owner.clientId
    });
    await people.change(member, `${ROOMS_PATH}/${groupId}/join`, {});
}

async function assertRoomsWentToTheFriend(sql: postgres.Sql, owner: ProofPerson, friend: ProofPerson): Promise<void> {
    const rooms = await sql<{ store_value: string; }[]>`
        select store_value::text from runtime_state_store
        where store_namespace = 'group-state:groups' and store_key like '%group=overlap-%'`;
    const members = await sql<{ store_value: string; }[]>`
        select store_value::text from runtime_state_store
        where store_namespace = 'group-state:members' and store_key like ${`%group=overlap-%:member=${owner.clientId}`}`;
    assert.equal(rooms.length, 2 * ROOM_COUNT);
    for (const room of rooms.map((row) => JSON.parse(row.store_value))) {
        assert.deepEqual([room.status, room.ownerPrincipalId], ['active', friend.clientId], room.groupId);
    }
    assert.deepEqual(members.map((row) => JSON.parse(row.store_value).status), Array(2 * ROOM_COUNT).fill('left'));
}
