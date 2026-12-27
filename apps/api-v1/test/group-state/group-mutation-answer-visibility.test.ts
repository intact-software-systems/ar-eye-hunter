import { describe, test } from 'bun:test';
import assert from 'node:assert/strict';

import type { GroupMemberStatus, GroupSnapshot } from '@shared/api/group-types.ts';

import {
    createAuthorityHarness,
    SCOPE,
    writeAuthenticated,
    type AuthorityHarness
} from '../../../../packages/tests/shared-server/rallar-system/group-state/inbox/group-state-inbox-test-runtime.ts';

import { toApiMutationRouteFailure } from '../../src/routes/api-mutation-route-failure.ts';
import {
    createGroupStateRouteTestRuntime,
    postGroupStateMutation,
    putGroupStateMutation
} from './group-state-route-test-runtime.ts';

const GROUPS_PATH = `/api/state/apps/${SCOPE.applicationId}/workspaces/${SCOPE.workspaceId}/groups`;
const ROOM_PATH = `${GROUPS_PATH}/answer-room`;
const PLAYER_PATH = `${ROOM_PATH}/members/player`;
const PRESENCE_PATH = `${ROOM_PATH}/sessions/player-session`;
const CONNECT_REQUEST_ID = 'answer-visibility-connect';

type RouteApp = ReturnType<typeof createGroupStateRouteTestRuntime>['app'];

interface AnswerRoom {
    readonly owner: RouteApp;
    readonly player: RouteApp;
    readStored(): Promise<GroupSnapshot>;
}

describe('a group mutation answer shows a caller only what the caller may read', () => {
    test.each(['pending', 'invited'] as const)('a caller whose membership is %s and who leaves, once and again, gets its own row', async (status) => {
        const room = await createAnswerRoom(status === 'pending' ? 'manager-approval' : 'open');
        if (status === 'pending') {
            await requireOk(postGroupStateMutation(room.player, `${ROOM_PATH}/join`, { requestId: 'answer-visibility-join' }));
        }
        else {
            await requireOk(postGroupStateMutation(room.owner, `${ROOM_PATH}/invites/player`, { requestId: 'answer-visibility-invite' }));
        }

        for (const requestId of ['answer-visibility-leave', 'answer-visibility-leave', 'answer-visibility-leave-again']) {
            const answer = await requireOk(putGroupStateMutation(room.player, PLAYER_PATH, { status: 'left', requestId }));
            assertOwnRowAnswer(answer, await room.readStored(), 'left');
        }
    });

    test('an active member who leaves, once and again, gets its own row', async () => {
        const room = await createAnswerRoom('open');
        await joinAndConnect(room);

        for (const requestId of ['answer-visibility-leave', 'answer-visibility-leave-again']) {
            const answer = await requireOk(putGroupStateMutation(room.player, PLAYER_PATH, { status: 'left', requestId }));
            assertOwnRowAnswer(answer, await room.readStored(), 'left');
        }
    });

    test.each(
        [
            ['left', 'group-policy-denied'],
            ['removed', 'member-removed'],
            ['banned', 'member-banned']
        ] as const
    )('a caller whose membership is %s gets the read refusal for its presence, and its own row for a disconnect', async (status, code) => {
        const room = await createAnswerRoom('open');
        await joinAndConnect(room);
        await endMembership(room, status);

        await assertRefusedAsRead(room, code, requestConnect(room, CONNECT_REQUEST_ID));
        const connect = await requestConnect(room, 'answer-visibility-connect-again');
        assert.equal(connect.status, 400);
        assert.equal((await connect.json()).code, 'group-mutation-rejected');
        await assertRefusedAsRead(
            room,
            code,
            postGroupStateMutation(room.player, `${PRESENCE_PATH}/heartbeat`, {
                ...PRESENCE_BODY,
                publicationKey: null,
                lastHeartbeatAtEpochMs: Date.now(),
                expiresAtEpochMs: Date.now() + 30_000,
                requestId: 'answer-visibility-heartbeat'
            })
        );
        await assertRefusedAsRead(
            room,
            code,
            postGroupStateMutation(room.player, `${PRESENCE_PATH}/drain`, { ...PRESENCE_BODY, requestId: 'answer-visibility-drain' })
        );
        const now = Date.now();
        for (const requestId of ['answer-visibility-disconnect', 'answer-visibility-disconnect', 'answer-visibility-disconnect-again']) {
            const answer = await requireOk(
                postGroupStateMutation(room.player, `${PRESENCE_PATH}/disconnect`, {
                    ...PRESENCE_BODY,
                    lastHeartbeatAtEpochMs: now,
                    disconnectedAtEpochMs: now,
                    expiresAtEpochMs: now,
                    requestId
                })
            );
            assertOwnRowAnswer(answer, await room.readStored(), status);
        }
    });

    describe('a disconnect of a presence that is gone', () => {
        test('answers a member with the room, which it leaves as it is', async () => {
            const room = await createAnswerRoom('open');
            await requireOk(postGroupStateMutation(room.player, `${ROOM_PATH}/join`, { requestId: 'answer-visibility-join' }));
            const before = await room.readStored();

            assert.deepEqual(await requireOk(requestDisconnect(room, PRESENCE_PATH)), before);
            assert.deepEqual(await room.readStored(), before);
        });

        test('answers one who has left with their own row, as a repeated leave does', async () => {
            const room = await createAnswerRoom('open');
            await requireOk(postGroupStateMutation(room.player, `${ROOM_PATH}/join`, { requestId: 'answer-visibility-join' }));
            await endMembership(room, 'left');

            assertOwnRowAnswer(await requireOk(requestDisconnect(room, PRESENCE_PATH)), await room.readStored(), 'left');
        });

        test.each(['removed', 'banned', 'pending', 'invited'] as const)('tells one whose membership is %s nothing of the room', async (status) => {
            const room = await createAnswerRoom(status === 'pending' ? 'manager-approval' : 'open');
            if (status === 'invited') {
                await requireOk(postGroupStateMutation(room.owner, `${ROOM_PATH}/invites/player`, { requestId: 'answer-visibility-invite' }));
            }
            else {
                await requireOk(postGroupStateMutation(room.player, `${ROOM_PATH}/join`, { requestId: 'answer-visibility-join' }));
            }
            if (status === 'removed' || status === 'banned') {
                await endMembership(room, status);
            }

            await assertAbsentPresenceRefused(room);
        });

        test.each(['is in no room', 'is a member of another room'])('tells a stranger who %s nothing of the room', async (where) => {
            const room = await createAnswerRoom('open');
            if (where === 'is a member of another room') {
                await requireOk(postGroupStateMutation(room.player, GROUPS_PATH, {
                    groupId: 'other-room',
                    displayName: 'Other',
                    kind: 'room',
                    joinMode: 'open',
                    requestId: 'answer-visibility-other-room'
                }));
            }
            await assertAbsentPresenceRefused(room);
        });

        test('refuses the session of another, present or not', async () => {
            const room = await createAnswerRoom('open');
            await requireOk(postGroupStateMutation(room.player, `${ROOM_PATH}/join`, { requestId: 'answer-visibility-join' }));
            const before = await room.readStored();

            for (const session of ['owner-session', 'unknown-session']) {
                assert.equal((await requestDisconnect(room, `${ROOM_PATH}/sessions/${session}`)).status, 403);
            }
            assert.deepEqual(await room.readStored(), before);
        });
    });

    test('a ban answers the manager who asked for it with the full snapshot of the room', async () => {
        const room = await createAnswerRoom('open');
        await joinAndConnect(room);

        const banned = await requireOk(postGroupStateMutation(room.owner, `${PLAYER_PATH}/ban`, { requestId: 'answer-visibility-ban' }));

        assert.deepEqual(banned, await room.readStored());
        assert.deepEqual(banned.members.map((member) => [member.principalId, member.status]).sort(), [
            ['owner', 'active'],
            ['player', 'banned']
        ]);
        assert.ok(banned.group.metadata.rallarDirector);
    });

    test('a repeated accepted request returns its original answer', async () => {
        const room = await createAnswerRoom('open');
        const join = () => requireOk(postGroupStateMutation(room.player, `${ROOM_PATH}/join`, { requestId: 'answer-visibility-join' }));
        const joined = await join();
        await endMembership(room, 'removed');

        assert.deepEqual(await join(), joined);
    });

    test('an active member keeps the full snapshot of the room', async () => {
        const room = await createAnswerRoom('open');
        await requireOk(postGroupStateMutation(room.player, `${ROOM_PATH}/join`, { requestId: 'answer-visibility-join' }));

        const connected = await requireOk(requestConnect(room, CONNECT_REQUEST_ID));

        assert.deepEqual(connected, await room.readStored());
        assert.deepEqual(connected.members.map((member) => member.principalId).sort(), ['owner', 'player']);
        assert.ok(connected.group.metadata.rallarJoinCode);
    });
});

const PRESENCE_BODY = { generationId: 'player-generation', principalId: 'player' } as const;

/** An unlisted room with a join code, an owner in presence who directs it, and one signed-in player outside it. */
async function createAnswerRoom(admission: 'open' | 'manager-approval'): Promise<AnswerRoom> {
    const harness = await createAuthorityHarness(['owner', 'player']);
    const owner = createPrincipalApp(harness, 'owner');
    await requireOk(postGroupStateMutation(owner, GROUPS_PATH, {
        groupId: 'answer-room',
        displayName: 'Answers',
        kind: 'room',
        joinMode: 'open',
        metadata: { rallarDirectoryListing: 'unlisted', host: 'owner' },
        reason: 'owner-reason',
        ...(admission === 'manager-approval'
            ? { lifecyclePolicy: { preset: 'managed', admission: { mode: 'manager-approval' } } }
            : {}),
        requestId: 'answer-visibility-create'
    }));
    await requireOk(postGroupStateMutation(owner, `${ROOM_PATH}/join-code/rotate`, { requestId: 'answer-visibility-rotate' }));
    await requireOk(putGroupStateMutation(owner, `${ROOM_PATH}/sessions/owner-session`, {
        generationId: 'owner-generation',
        principalId: 'owner',
        connectionGenerationId: 'owner-connection',
        publicationKey: null,
        requestId: 'answer-visibility-owner-connect'
    }));
    await requireOk(postGroupStateMutation(owner, `${ROOM_PATH}/director/appoint`, { requestId: 'answer-visibility-appoint' }));
    return {
        owner,
        player: createPrincipalApp(harness, 'player'),
        readStored: async () => {
            const stored = await harness.repository.readSnapshot({ ...SCOPE, groupId: 'answer-room' });
            assert.ok(stored);
            return stored;
        }
    };
}

function createPrincipalApp(harness: AuthorityHarness, principalId: string): RouteApp {
    const authority = harness.sessions[principalId]!;
    return createGroupStateRouteTestRuntime({
        session: authority,
        strictReadAuthorization: true,
        groupService: harness.groupStateService,
        writeGroupAppInbox: async (_authority, input) => {
            const written = await writeAuthenticated({
                service: harness.service,
                reader: harness.reader,
                authority,
                input
            });
            return written.fold((failure) => {
                throw toApiMutationRouteFailure(failure);
            }, (result) => result);
        }
    }).app;
}

async function joinAndConnect(room: AnswerRoom): Promise<void> {
    await requireOk(postGroupStateMutation(room.player, `${ROOM_PATH}/join`, { requestId: 'answer-visibility-join' }));
    await requireOk(requestConnect(room, CONNECT_REQUEST_ID));
}

function requestConnect(room: AnswerRoom, requestId: string): Promise<Response> {
    return putGroupStateMutation(room.player, PRESENCE_PATH, {
        ...PRESENCE_BODY,
        connectionGenerationId: 'player-connection',
        publicationKey: null,
        requestId
    });
}

function requestDisconnect(room: AnswerRoom, presencePath: string): Promise<Response> {
    return postGroupStateMutation(room.player, `${presencePath}/disconnect`, {
        ...PRESENCE_BODY,
        requestId: 'answer-visibility-disconnect-gone'
    });
}

/** The refusal names no fact of the room, and changes none. */
async function assertAbsentPresenceRefused(room: AnswerRoom): Promise<void> {
    const before = await room.readStored();
    const refused = await requestDisconnect(room, PRESENCE_PATH);
    const answer = await refused.text();
    assert.equal(refused.status, 400, answer);
    assert.match(answer, /"group-mutation-rejected".*Group presence session not found: player-session/u);
    assert.doesNotMatch(answer, /owner|Answers/u);
    assert.deepEqual(await room.readStored(), before);
}

async function endMembership(room: AnswerRoom, status: 'left' | 'removed' | 'banned'): Promise<void> {
    await requireOk(
        status === 'left'
            ? putGroupStateMutation(room.player, PLAYER_PATH, { status, requestId: 'answer-visibility-end' })
            : postGroupStateMutation(room.owner, `${PLAYER_PATH}/${status === 'banned' ? 'ban' : 'remove'}`, {
                reason: 'owner-reason',
                requestId: 'answer-visibility-end'
            })
    );
}

async function requireOk(pending: Promise<Response>): Promise<GroupSnapshot> {
    const response = await pending;
    assert.ok(response.ok, `${response.status} ${await response.clone().text()}`);
    return await response.json() as GroupSnapshot;
}

async function assertRefusedAsRead(room: AnswerRoom, code: string, pending: Promise<Response>): Promise<void> {
    const response = await pending;
    const answer = await response.json();
    assert.equal(response.status, 403, JSON.stringify(answer));
    assert.equal(answer.type, 'api-mutation-failure');
    assert.equal(answer.code, code);
    assert.equal(answer.denial.code, code);
    const read = await room.player.request(ROOM_PATH);
    assert.equal(read.status, 403);
    assert.equal((await read.json()).code, code);
}

/** The answer keeps the facts of the room and names nobody but the room's owner and the caller itself. */
function assertOwnRowAnswer(answer: GroupSnapshot, stored: GroupSnapshot, status: GroupMemberStatus): void {
    const { metadata, formationElectorate, created, updated, ...facts } = answer.group;
    const { metadata: _metadata, formationElectorate: _electorate, created: storedCreated, updated: storedUpdated, ...storedFacts } = stored.group;
    assert.deepEqual(facts, storedFacts);
    assert.equal(facts.ownerPrincipalId, 'owner');
    assert.deepEqual(metadata, { rallarDirectoryListing: 'unlisted' });
    assert.deepEqual([created.atEpochMs, updated.atEpochMs], [storedCreated.atEpochMs, storedUpdated.atEpochMs]);
    assert.deepEqual([formationElectorate, answer.activeSessions, answer.publicationGrants], [[], [], []]);
    assert.deepEqual(answer.causalRevision, stored.causalRevision);
    assert.deepEqual([answer.memberCount, answer.onlineMemberCount], [stored.memberCount, stored.onlineMemberCount]);
    assert.deepEqual(answer.members.map((member) => [member.principalId, member.status]), [['player', status]]);

    const { ownerPrincipalId: _owner, ...group } = answer.group;
    assert.doesNotMatch(JSON.stringify({ ...answer, group }), /"owner|owner-reason/u);
}
