import {
    expect,
    it,
    vi
} from 'vitest';
import { WebSocket } from 'ws';

import { isApiJsonObject, type ApiJsonObject } from '@shared/api/api-json-value.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';
import { readRoomGuestSession } from '../../../../packages/shared-server/http/room-guest-request.ts';
import { toEventCourtGuestCredential } from '../../../../packages/shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import { createGroupSnapshotFixture } from '../../../../packages/tests/shared-web/authoritative-group-fixtures.ts';

import { eventGames } from '../../fixtures/event-games.ts';
import { openRound, startReferee } from './round-table.ts';

const lobby = { applicationId: 'rallar-game-night', workspaceId: 'default', groupId: 'night' };
const room = { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'match-round' };
const path = 'https://rallar.test/api/state/apps/rallar-table/workspaces/default/groups/match-round';

const credentials = await Promise.all(['a', 'b', 'c'].map((player) => toEventCourtGuestCredential(room, 'guest-' + player.repeat(64), player.repeat(64))));

function guest(player: string) {
    const principalId = player.length === 1 ? 'guest-' + player.repeat(64) : player;
    const credential = credentials.find(({ clientId }) => clientId === principalId);
    if (!credential) {
        throw new Error('Missing court credential');
    }
    return credential;
}

class Destination {
    readonly host: string;
    readonly game: string;
    readonly admittedAtEpochMs = Date.now() - 1000;
    closesAt = Date.now() + 60000;
    occurrence = 1;
    courtId = 'table';
    source = 'durable';
    workspaceId = 'default';
    revoked = '';
    players = ['a', 'b'];

    constructor(host: string, game: string) {
        this.host = host;
        this.game = game;
        vi.stubGlobal('fetch', this.read.bind(this));
    }

    connect(player: string, changes: ApiJsonObject = {}) {
        const { clientId, sessionId, accessToken } = guest(player);
        const socket = new WebSocket('ws://' + this.host + '/table-round', { origin: 'http://' + this.host });
        return openRound(socket, {
            kind: 'destination',
            game: this.game,
            matchId: 'round',
            groupId: room.groupId,
            principalId: clientId,
            sessionId,
            authorization: 'Bearer ' + accessToken,
            ...changes
        });
    }

    async read(url: string, request: RequestInit) {
        const headers = new Headers(request.headers);
        const snapshot = this.snapshot();
        const subscriptions = url.endsWith('/subscriptions');
        try {
            const session = await readRoomGuestSession({
                request: { header: (name) => headers.get(name) ?? undefined },
                readSnapshot: async () => snapshot,
                nowEpochMs: Date.now,
                roomRef: room,
                temporaryRoomOnly: subscriptions
            });
            // Development servers may allow a public read when no guest credential is detected.
            if (this.revoked && guest(this.revoked).clientId === session?.clientId) {
                return new Response(null, { status: 403 });
            }
            if (session && url === path + '/sessions/' + session.sessionId + '/subscriptions') {
                return Response.json({ subscriptions: [] });
            }
        }
        catch {
            return new Response(null, { status: 403 });
        }
        if (url !== path) {
            return new Response(null, { status: 403 });
        }
        return Response.json(snapshot, {
            headers: {
                'Rallar-State-Source': this.source,
                'Rallar-Group-Revision': '1',
                'Rallar-Presence-Revision': '3'
            }
        });
    }

    snapshot(): GroupSnapshot {
        const snapshot = createGroupSnapshotFixture({ ...room, sessionIds: ['service', ...this.players.map((player) => guest(player).clientId)] });
        const destination = {
            lobby: { ...lobby, workspaceId: this.workspaceId },
            room,
            courtId: this.courtId,
            activity: this.game,
            matchId: 'round',
            occurrence: this.occurrence,
            returnUrl: 'https://night.test/#returnCourt=night'
        };
        const eventRoom = { destination, lobbyGroupId: 'night', guestHosted: true as const, organizerPlaying: false, emptyReturnWindowMs: 60000 };
        const members = snapshot.members.map((member) =>
            member.role === 'owner' ? member : {
                ...member,
                guestLease: {
                    admittedAtEpochMs: this.admittedAtEpochMs,
                    expiresAtEpochMs: this.admittedAtEpochMs + ROOM_GUEST_LIFETIME_MS,
                    courtSessionId: guest(member.principalId).sessionId
                }
            }
        );
        const activeSessions = snapshot.activeSessions.slice(1).map((session) => ({
            ...session,
            sessionId: guest(session.principalId).sessionId,
            expiresAtEpochMs: this.closesAt
        }));
        return {
            ...snapshot,
            members,
            activeSessions,
            onlineMemberCount: activeSessions.length,
            group: { ...snapshot.group, eventRoom, maxMembers: 2, expiresAtEpochMs: this.closesAt }
        };
    }
}

it.each(eventGames.filter(([game]) => game !== 'checkers'))('starts a standalone two-player %s round', async (game) => {
    const court = new Destination(await startReferee(), game);
    const second = await court.connect('b');
    expect(await second.read()).toMatchObject({ game, ready: 1 });
    const first = await court.connect('a');
    expect(await first.read()).toMatchObject({ game, seat: 0, ready: 2, match: { revision: 0 } });
    expect(await second.read()).toMatchObject({ game, seat: 1, ready: 2, match: { revision: 0 } });
});

it('keeps deployments private through rejoin and rejects a replacement player', async () => {
    const court = new Destination(await startReferee(), 'battleship');
    const first = await court.connect('a');
    await first.read();
    const second = await court.connect('b');
    const { match } = await first.read();
    await second.read();
    if (!isApiJsonObject(match)) {
        throw new Error('Expected the starting board');
    }
    const fleet = [0, 10, 20, 30, 40];
    first.send({ kind: 'turn', id: match.id, revision: 0, action: fleet });
    expect(await first.read()).toMatchObject({ match: { revision: 1, position: { fleet } } });
    expect(await second.read()).toMatchObject({ match: { revision: 1, position: { fleet: [] } } });
    const resumed = await court.connect('a', { reconnect: true });
    expect(await resumed.read()).toMatchObject({ match: { id: match.id, revision: 1, position: { fleet } } });
    expect(await first.read()).toEqual({ closed: 4003 });
    court.players = ['a', 'c'];
    const replacement = await court.connect('c');
    expect(await replacement.read()).toEqual({ closed: 4001 });
    expect(await second.read()).toEqual({ closed: 4001 });
    expect(await resumed.read()).toMatchObject({ paused: true, ready: 1 });
});

it('requires a current scoped player ticket and refuses a lost round on restart', async () => {
    const court = new Destination(await startReferee(), 'chess');
    const invalid: ApiJsonObject[] = [
        { authorization: 'Bearer arbitrary' },
        { authorization: 'Bearer ' + guest('b').accessToken },
        { watch: true },
        { game: 'go' },
        { sessionId: guest('b').sessionId },
        { matchId: 'old' }
    ];
    for (const changes of invalid) {
        const denied = await court.connect('a', changes);
        expect(await denied.read()).toEqual({ closed: 4001 });
    }
    court.workspaceId = 'other';
    expect(await (await court.connect('b')).read()).toEqual({ closed: 4001 });
    court.workspaceId = 'default';
    court.source = 'cache';
    expect(await (await court.connect('b')).read()).toEqual({ closed: 4001 });
    court.source = 'durable';
    expect(await (await court.connect('b', { reconnect: true })).read()).toEqual({ closed: 4004 });
    const checkers = new Destination(await startReferee(), 'checkers');
    expect(await (await checkers.connect('a')).read()).toEqual({ closed: 4001 });
});

it('checks both issued sessions and the current occurrence before applying a turn', async () => {
    const court = new Destination(await startReferee(), 'four-in-a-row');
    const first = await court.connect('a');
    await first.read();
    const second = await court.connect('b');
    const { match } = await first.read();
    await second.read();
    if (!isApiJsonObject(match)) {
        throw new Error('Expected the starting board');
    }
    const turn = { kind: 'turn', id: match.id, revision: 0, action: 0 };
    court.revoked = 'b';
    first.send(turn);
    expect(await first.read()).toMatchObject({ paused: true, match: { revision: 0 } });
    expect(await second.read()).toEqual({ closed: 4001 });
    court.occurrence++;
    first.send(turn);
    expect(await first.read()).toEqual({ closed: 4001 });
});

it('closes idle players when their destination expires', async () => {
    const court = new Destination(await startReferee(), 'chess');
    court.closesAt = Date.now() + 1000;
    const first = await court.connect('a');
    expect(await first.read()).toMatchObject({ ready: 1 });
    expect(await first.read()).toEqual({ closed: 4004 });
});

it('refuses a different court binding on an already connected socket', async () => {
    const court = new Destination(await startReferee(), 'chess');
    const first = await court.connect('a');
    await first.read();
    court.courtId = 'another';
    first.send({ kind: 'interrupt' });
    expect(await first.read()).toEqual({ closed: 4001 });
});

it('delivers the same completed game to both players and a returning seat', async () => {
    const court = new Destination(await startReferee(), 'four-in-a-row');
    const first = await court.connect('a');
    await first.read();
    const second = await court.connect('b');
    const { match } = await first.read();
    await second.read();
    if (!isApiJsonObject(match)) {
        throw new Error('Expected the starting board');
    }

    const finish = { id: match.id, revision: 7, result: { winner: 0, reason: 'Four in a row' } };
    for (const [revision, action] of [0, 1, 0, 1, 0, 1, 0].entries()) {
        const player = revision % 2 === 0 ? first : second;
        player.send({ kind: 'turn', id: match.id, revision, action });
        const board = await first.read();
        expect(board).toMatchObject({ match: revision === 6 ? finish : { revision: revision + 1 } });
        expect((await second.read()).match).toEqual(board.match);
    }

    const resumed = await court.connect('b', { reconnect: true });
    expect(await resumed.read()).toMatchObject({ seat: 1, match: finish });
});
