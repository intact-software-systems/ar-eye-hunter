import type { AuthSession } from '@shared/api/api-config.ts';
import { DEFAULT_ROOM_LOBBY_POLICY } from '@shared/api/room-lobbies/room-lobby-policy.ts';
import type { TournamentMatchBinding } from '@shared/api/tournaments/tournament-types.ts';
import { afterAll, beforeAll, test } from 'bun:test';
import assert from 'node:assert/strict';

import { createPGliteTracedRallarServer, type PGliteTracedRallarServer } from '../db/pglite-traced-rallar-test-runtime.ts';
import {
    applyTournamentTestRequest,
    createTournamentTestCup,
    joinTournamentTestRoom,
    leaveTournamentTestRoom,
    startTournamentTestMatch,
    toTournamentTestHeaders,
    toTournamentTestRoomPath,
    type TournamentTestCup
} from './tournament-test-cup.ts';

const TEST_TIMEOUT_MS = 60_000;
const SCOPE = { applicationId: 'game', workspaceId: 'default' };
const REFUSED = { status: 403, message: 'A tournament match is being played in this room.' };
const ACCEPTED = { status: 200, message: null };

interface RoomCommand {
    readonly method: 'POST' | 'PUT';
    readonly path: string;
    readonly body: object;
}

interface RoomAnswer {
    readonly status: number;
    readonly message: string | null;
}

interface StartedMatch {
    readonly cup: TournamentTestCup;
    readonly roomRef: TournamentMatchBinding['roomRef'];
}

let server: PGliteTracedRallarServer;

beforeAll(async () => {
    server = await createPGliteTracedRallarServer({
        // The application's other rooms have a lobby. A match room has none: its two seats are given.
        group: { roomLobbyPoliciesByApplication: { [SCOPE.applicationId]: { returnWindowMs: 1, claimWindowMs: 1 } } },
        tournaments: {
            profiles: [{ scope: SCOPE, rulesId: 'native-v1', noShowGraceMs: 600_000, gameLifecycleTopic: 'app:game:tournament-start' }]
        }
    });
}, TEST_TIMEOUT_MS);

afterAll(async () => {
    await server?.stop();
});

test('keeps both seats for the competitors of a match being played', async () => {
    const { cup, roomRef } = await startMatch();
    const [alice, bob, charlie] = cup.players;
    for (const command of toGovernanceCommands(bob)) {
        assert.deepEqual(await sendRoomCommand(roomRef, alice, command), REFUSED, command.path);
    }
    // An unban of a player who is not banned writes nothing: the seat is still theirs to leave.
    assert.deepEqual(await sendRoomCommand(roomRef, alice, toMemberCommand(bob, 'unban')), ACCEPTED);

    assert.equal(await leaveTournamentTestRoom(server, bob, roomRef), 200);
    assert.deepEqual(await sendRoomCommand(roomRef, alice, toInvitation(bob)), REFUSED);
    assert.deepEqual(await sendRoomCommand(roomRef, charlie, toJoin('player')), REFUSED);
    assert.deepEqual(await sendRoomCommand(roomRef, charlie, toJoin('spectator')), ACCEPTED);
    assert.deepEqual(await sendRoomCommand(roomRef, charlie, toJoin('player')), REFUSED);
    assert.deepEqual(await sendRoomCommand(roomRef, alice, toRoleCommand(charlie, 'admin')), REFUSED);
    assert.equal((await sendRoomCommand(roomRef, charlie, toUpdate({ roomLobby: { operation: 'wait' } }))).status, 400);
    assert.deepEqual(await sendRoomCommand(roomRef, alice, toTransfer(charlie)), REFUSED);
    assert.deepEqual(await sendRoomCommand(roomRef, bob, toJoin('player')), ACCEPTED);
    assert.deepEqual(await sendRoomCommand(roomRef, alice, toTransfer(bob)), ACCEPTED);
}, TEST_TIMEOUT_MS);

test('keeps the room of a match being played as open as it was', async () => {
    const { cup, roomRef } = await startMatch();
    const [alice, bob] = cup.players;
    assert.equal(await leaveTournamentTestRoom(server, bob, roomRef), 200);
    for (
        const change of [
            { status: 'archived' },
            { status: 'deleted' },
            { joinMode: 'invite-only' },
            { maxMembers: 1 },
            { maxMembers: 3 },
            { maxSpectators: 0 },
            { maxSessionsPerMember: 1 },
            { roomLobby: { operation: 'configure', policy: DEFAULT_ROOM_LOBBY_POLICY } }
        ]
    ) {
        assert.deepEqual(await sendRoomCommand(roomRef, alice, toUpdate(change)), REFUSED, JSON.stringify(change));
    }
    assert.deepEqual(await sendRoomCommand(roomRef, alice, toUpdate({ displayName: 'Court one' })), ACCEPTED);
}, TEST_TIMEOUT_MS);

test('lets the owner put out a spectator during the match, and the other competitor once it is over', async () => {
    const { cup, roomRef } = await startMatch();
    const [alice, bob, charlie] = cup.players;
    await joinTournamentTestRoom(server, charlie, { roomRef, participation: 'spectator' });
    assert.deepEqual(await sendRoomCommand(roomRef, alice, toMemberCommand(charlie, 'ban')), ACCEPTED);

    await applyTournamentTestRequest(cup, alice, { type: 'cancel' });
    assert.deepEqual(await sendRoomCommand(roomRef, alice, toMemberCommand(bob, 'ban')), ACCEPTED);
    assert.deepEqual(await sendRoomCommand(roomRef, alice, toUpdate({ status: 'archived' })), ACCEPTED);
}, TEST_TIMEOUT_MS);

async function startMatch(): Promise<StartedMatch> {
    const cup = await createTournamentTestCup(server, SCOPE);
    return { cup, roomRef: (await startTournamentTestMatch(cup)).roomRef };
}

function toGovernanceCommands(target: AuthSession): readonly RoomCommand[] {
    return [
        toMemberCommand(target, 'remove'),
        toMemberCommand(target, 'ban'),
        toRoleCommand(target, 'spectator')
    ];
}

function toMemberCommand({ clientId }: AuthSession, action: 'ban' | 'remove' | 'unban'): RoomCommand {
    return { method: 'POST', path: `/members/${clientId}/${action}`, body: {} };
}

function toRoleCommand({ clientId }: AuthSession, role: 'admin' | 'spectator'): RoomCommand {
    return { method: 'PUT', path: `/members/${clientId}/role`, body: { role } };
}

function toJoin(participation: 'player' | 'spectator'): RoomCommand {
    return { method: 'POST', path: '/join', body: { participation } };
}

function toTransfer({ clientId }: AuthSession): RoomCommand {
    return { method: 'POST', path: '/owner/transfer', body: { newOwnerPrincipalId: clientId } };
}

function toUpdate(change: object): RoomCommand {
    return { method: 'PUT', path: '', body: change };
}

function toInvitation({ clientId }: AuthSession): RoomCommand {
    return { method: 'POST', path: `/invites/${clientId}`, body: {} };
}

async function sendRoomCommand(
    roomRef: TournamentMatchBinding['roomRef'],
    player: AuthSession,
    { method, path, body }: RoomCommand
): Promise<RoomAnswer> {
    const response = await server.app.request(`${toTournamentTestRoomPath(roomRef)}${path}/requests/${crypto.randomUUID()}`, {
        method,
        headers: toTournamentTestHeaders(player),
        body: JSON.stringify({ actorPrincipalId: player.clientId, actorSessionId: player.sessionId, ...body })
    });
    const { message } = await response.json() as { readonly message?: string; };
    return { status: response.status, message: response.ok ? null : message ?? null };
}
