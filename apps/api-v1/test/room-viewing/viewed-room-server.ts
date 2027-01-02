import { websocket, type BunWebSocketData } from 'hono/bun';
import assert from 'node:assert/strict';

import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { InMemoryGroupStateEventStore } from '@shared-server/rallar-system/state-events/in-memory-group-state-event-store.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { ROOM_VIEW_TOPIC, toRoomViewingWatchPath } from '@shared/api/room-viewing/room-view.ts';
import { decodeMemberRoomViewing, type RoomViewing } from '@shared/api/room-viewing/room-viewing.ts';

import {
    createLiveValue,
    FAST_ROOM
} from '../../../../packages/tests/shared-server/rallar-system/communication/fast-message-fixture.ts';
import { seedDeadLinkRoom } from '../../../../packages/tests/shared-server/rallar-system/topology/dead-link-report/rtc-dead-link-report-test-fixtures.ts';
import { connectTestSession, type ConnectedTestSession } from '../composition/connect-test-session.ts';
import {
    issueTracedTestSession,
    preparePGliteTracedRallarServer,
    type PGliteTracedRallarServer
} from '../db/pglite-traced-rallar-test-runtime.ts';

const PLAYERS = ['ada', 'ben'] as const;
const VIEWING_PATH =
    `/api/state/apps/${FAST_ROOM.applicationId}/workspaces/${FAST_ROOM.workspaceId}/groups/${FAST_ROOM.groupId}/viewing`;

export interface ConnectedPlayer extends ConnectedTestSession {
    readonly session: AuthSession;
}

/** What one viewer's page got over a real connection. */
export interface ConnectedViewer {
    readonly socket: WebSocket;
    readonly frames: string[];
    readonly closed: Promise<Pick<CloseEvent, 'code' | 'reason'>>;
}

/** The default server with a listener of its own, and a room with the players `ada` and `ben`, both connected. */
export class ViewedRoomServer {
    readonly api: PGliteTracedRallarServer;
    readonly listener: Bun.Server<BunWebSocketData>;
    readonly players: Readonly<Record<typeof PLAYERS[number], ConnectedPlayer>>;
    private requests = 0;
    private views = 0;

    constructor(api: PGliteTracedRallarServer, players: ViewedRoomServer['players']) {
        this.api = api;
        this.players = players;
        this.listener = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: api.app.fetch, websocket }) as Bun.Server<
            BunWebSocketData
        >;
    }

    async readViewing(player: ConnectedPlayer): Promise<RoomViewing.Member> {
        const response = await this.api.app.request(VIEWING_PATH, { headers: toHeaders(player.session) });
        return decodeMemberRoomViewing(await response.json());
    }

    async agree(player: ConnectedPlayer): Promise<void> {
        const { subjectId, choiceToken } = await this.readViewing(player);
        await this.change(player, { action: 'agree', subjectId: 'match-1', replaces: subjectId, choiceToken });
    }

    async change(player: ConnectedPlayer, change: object): Promise<void> {
        const path = `${VIEWING_PATH}/requests/viewed-room-request-${++this.requests}`;
        const response = await this.api.app.request(path, {
            method: 'POST',
            headers: toHeaders(player.session),
            body: JSON.stringify(change)
        });
        const outcome = await response.text();
        assert.ok(response.ok && !outcome.includes('refused'), `The change answered ${response.status}: ${outcome}`);
    }

    /** Sends the view as the player's page does, over the player's own connection. */
    async sendView({ socket, session }: ConnectedPlayer, view: object): Promise<void> {
        const message = createLiveValue(`view-${++this.views}`, {
            topicId: ROOM_VIEW_TOPIC,
            senderId: session.sessionId
        });
        const payload = {
            ...message.payload,
            typeId: ROOM_VIEW_TOPIC,
            resource: JSON.stringify({ subjectId: 'match-1', view })
        };
        await socket.receive(JSON.stringify({ ...message, payload }));
    }

    async watch(viewingId: string): Promise<ConnectedViewer> {
        const socket = new WebSocket(`ws://127.0.0.1:${this.listener.port}${toRoomViewingWatchPath(viewingId)}`);
        const frames: string[] = [];
        socket.addEventListener('message', ({ data }) => frames.push(String(data)));
        const closed = new Promise<CloseEvent>((resolve) => socket.addEventListener('close', resolve));
        await new Promise((resolve, reject) => {
            socket.addEventListener('open', resolve);
            socket.addEventListener('error', () => reject(new Error('The connection was not opened')));
        });
        return { socket, frames, closed: closed.then(({ code, reason }) => ({ code, reason })) };
    }

    async stop(): Promise<void> {
        PLAYERS.forEach((player) => this.players[player].forget());
        await this.listener.stop(true);
        await this.api.stop();
    }
}

export async function startViewedRoomServer(): Promise<ViewedRoomServer> {
    const api = await preparePGliteTracedRallarServer({});
    api.rallar.mountWebSocket(api.app);
    api.rallar.mountRest(api.app);
    api.rallar.start();
    const { runtime } = api.rallar;
    const [ada, ben] = [await issueTracedTestSession(runtime, 'ada'), await issueTracedTestSession(runtime, 'ben')];
    const groups = new GroupStateRepository(
        new PSqlRuntimeStateRepository(api.sql),
        new InMemoryGroupStateEventStore()
    );
    await seedDeadLinkRoom({
        groups,
        groupRef: FAST_ROOM,
        players: [ada, ben].map(({ clientId, sessionId }) => ({ principalId: clientId, sessionId })),
        nowEpochMs: Date.now()
    });
    for (const session of await groups.listPresenceSessions(FAST_ROOM)) {
        await groups.insertPresenceAdmission({
            ...FAST_ROOM,
            principalId: session.principalId,
            admittedSessions: [session].map(({ sessionId, generationId, generationVersion, connectedAtEpochMs }) => ({
                sessionId,
                generationId,
                generationVersion,
                connectedAtEpochMs
            })),
            updatedAtEpochMs: 1
        });
    }
    const connect = async (session: AuthSession): Promise<ConnectedPlayer> => ({
        ...await connectTestSession(runtime, session.sessionId, session.clientId),
        session
    });
    return new ViewedRoomServer(api, { ada: await connect(ada), ben: await connect(ben) });
}

function toHeaders({ accessToken, clientId }: AuthSession): Record<string, string> {
    return { 'content-type': 'application/json', authorization: `Bearer ${accessToken}`, 'x-client-id': clientId };
}
