import { expect, it } from 'vitest';

import { toAccountRemovalSession } from '@shared-server/rallar-system/account-removal/account-removal-session.ts';
import {
    AccountRoomDeparture,
    type AccountDeparture
} from '@shared-server/rallar-system/account-removal/account-room-departure.ts';
import {
    toTerminalAppInboxFailure,
    toUnavailableAppInboxFailure,
    type AppInboxFailure
} from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import { Either } from '@shared/resilience/Either.ts';

import { createTestGroup } from '../../../create-test-group.ts';
import { createTestRoomMember } from './create-test-room-member.ts';

const NOW = 1_000_000;
const ROOM = { applicationId: 'app', workspaceId: 'main', groupId: 'room' };
const REFUSED = toTerminalAppInboxFailure({ code: 'refused', status: 403, message: 'Refused' });

it('hands an owned room to the next member and leaves it', async () => {
    const world = createRooms({ owner: 'player', members: ['friend'] });

    expect((await world.leave()).right).toEqual([]);

    expect(world.commands).toEqual(['transfer friend', 'leave']);
});

it('closes an owned room that nobody may take, while its session is live', async () => {
    const world = createRooms({ owner: 'player', members: ['friend'] });
    world.refuse('transfer friend', REFUSED);

    expect((await world.leave()).right).toEqual([]);

    expect(world.commands).toEqual(['transfer friend', 'close']);
});

it('neither closes nor keeps a room when its session was lost: it asks to send the removal again', async () => {
    const owned = createRooms({ owner: 'player', members: ['friend'] });
    owned.refuse('transfer friend', REFUSED, () => owned.endSession());
    const joined = createRooms({ owner: 'friend', members: ['player'] });
    joined.refuse('leave', REFUSED, () => joined.endSession());
    const late = createRooms({ owner: 'player', members: [] });
    late.endSession();

    for (const world of [owned, joined, late]) {
        expect((await world.leave()).left).toMatchObject({
            status: 409,
            message: expect.stringContaining('Send the removal again')
        });
    }
    expect([owned.commands, joined.commands, late.commands]).toEqual([['transfer friend'], ['leave'], []]);
});

it('leaves a room whose ownership has moved in the meantime instead of closing it', async () => {
    const world = createRooms({ owner: 'player', members: ['friend'] });
    world.refuse('transfer friend', REFUSED, () => world.setOwner('friend'));

    expect((await world.leave()).right).toEqual([]);

    expect(world.commands).toEqual(['transfer friend', 'leave']);
});

it('names a room that lets nobody leave, and hands on a failure that a repeat can mend', async () => {
    const strict = createRooms({ owner: 'player', members: ['friend'] });
    strict.refuse('leave', REFUSED);
    const busy = createRooms({ owner: 'friend', members: ['player'] });
    busy.refuse('leave', toUnavailableAppInboxFailure());

    expect((await strict.leave()).right).toEqual([ROOM]);
    expect((await busy.leave()).left?.status).toBe(503);

    expect(strict.commands).toEqual(['transfer friend', 'leave']);
});

interface RoomsInput {
    readonly owner: string;
    readonly members: readonly string[];
}

interface Refusal {
    readonly failure: AppInboxFailure;
    readonly meanwhile: () => void;
}

/** One room in memory. Its commands do what they say unless the test refuses them. */
function createRooms(input: RoomsInput) {
    let { owner } = input;
    let sessionStored = true;
    let present = true;
    const commands: string[] = [];
    const refusals = new Map<string, Refusal>();
    const submit = async (command: string, apply: () => void): Promise<Either<AppInboxFailure, never>> => {
        commands.push(command);
        const refusal = refusals.get(command);
        if (refusal === undefined) {
            apply();
            return Either.ofRight({} as never);
        }
        refusal.meanwhile();
        return Either.ofLeft(refusal.failure);
    };
    const departure = createDeparture();
    const entry = {
        key: 'session',
        value: '',
        revision: 1,
        expireAtTimestamp: departure.session.expiresAtEpochMs,
        updatedTimestamp: new Date(NOW).toISOString()
    };
    const rooms = new AccountRoomDeparture({
        nowEpochMs: () => NOW,
        sessions: {
            findSessionBySessionIdEntry: async () => sessionStored ? { entry, value: departure.session } : undefined
        },
        runtime: {
            readRuntimeStateBatch: async () => [{
                selectorId: 'memberships',
                entries: [{ ...entry, key: 'app=app:ws=main:group=room:member=player' }]
            }]
        },
        rooms: {
            readSnapshot: async () => ({
                group: createTestGroup({ ...ROOM, ownerPrincipalId: owner }),
                members: [...new Set([input.owner, ...input.members])]
                    .filter((principalId) => present || principalId !== 'player')
                    .map((principalId) =>
                        createTestRoomMember(principalId, {
                            role: principalId === owner ? 'owner' : 'member',
                            joinedAtEpochMs: 1
                        })
                    )
            })
        },
        inbox: {
            writeAuthenticatedGroupEntryUntilCompletion: async ({ data }) =>
                'principalId' in data
                    ? await submit('leave', () => {
                        present = false;
                    })
                    : await submit('transfer friend', () => {
                        owner = 'friend';
                    }),
            closeGroupUntilCompletion: async () => await submit('close', () => {})
        }
    });
    return {
        commands,
        leave: async () => await rooms.leave(departure),
        endSession: () => {
            sessionStored = false;
        },
        setOwner: (next: string) => {
            owner = next;
        },
        refuse: (command: string, failure: AppInboxFailure, meanwhile: () => void = () => {}) => {
            refusals.set(command, { failure, meanwhile });
        }
    };
}

function createDeparture(): AccountDeparture {
    const account = { clientId: 'player', username: 'Player', endedSessionCount: 1, closedAtEpochMs: NOW - 1 };
    return {
        session: toAccountRemovalSession(account, 'request'),
        administrator: {
            clientId: 'operator',
            username: 'operator',
            sessionId: 'operator-session',
            accessToken: 'operator-token',
            issuedAtEpochMs: 1,
            expiresAtEpochMs: NOW * 2
        },
        requestId: 'request',
        traceId: 'trace'
    };
}
