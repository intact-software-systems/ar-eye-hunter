import { requireApiAuthSession } from '@api-v1/src/services/request-auth-service.ts';
import type { TracedRallarServer } from '@api-v1/test/db/pglite-traced-rallar-test-runtime.ts';
import type { ArenaTournamentSnapshot } from '@ar-eye-hunter/arena-tournament-snapshot.ts';
import {
    ARENA_TOURNAMENT_SNAPSHOT_SENDER,
    decodeArenaTournamentFrame
} from '@ar-eye-hunter/arena-tournament-stream.ts';
import { AR_EYE_TOURNAMENT_DATA_BINDING } from '@ar-eye-hunter/server/arena-tournament-room.ts';
import { AppTopics } from '@shared/api/api-config.ts';

import { registerArenaTournamentRoutes } from '../src/arena-tournament-routes.ts';
import {
    ARENA_TOURNAMENT_GAME_PROFILE,
    createArenaTournamentServices
} from '../src/create-arena-tournament-services.ts';

/** What a prepared server needs to host arena matches. */
export const ARENA_TEST_CONFIGURATION = {
    group: { roomOwnedAppDataBindings: [{ ...AR_EYE_TOURNAMENT_DATA_BINDING }] },
    tournaments: { profiles: [{ ...ARENA_TOURNAMENT_GAME_PROFILE, noShowGraceMs: 600_000 }] }
};

export interface ArenaTestServerInput {
    readonly nowEpochMs: () => number;
    readonly onSnapshotPublished: (snapshot: ArenaTournamentSnapshot) => void;
}

/** Installs the arena on a prepared server as the application does, then mounts its routes and starts its workers. */
export function startArenaTestServer(
    server: TracedRallarServer,
    { nowEpochMs, onSnapshotPublished }: ArenaTestServerInput
): void {
    const { app, rallar } = server;
    const sessions = rallar.runtime.authSessionRepository;
    rallar.ws.defineTopic({
        topicId: AppTopics.serverRoomSnapshot,
        scope: 'room',
        fanout: 'live-only',
        participation: 'server',
        serverProducerIds: [ARENA_TOURNAMENT_SNAPSHOT_SENDER]
    });
    const services = createArenaTournamentServices({
        database: server.sql,
        groups: rallar.runtime.groupsRepository,
        sessions,
        appInbox: rallar.appInbox,
        ws: {
            publish: async (input) => {
                const receipt = await rallar.ws.publish(input);
                onSnapshotPublished(await decodeArenaTournamentFrame(JSON.parse(input.message.payload.resource)));
                return receipt;
            }
        },
        registerStop: (stop) => rallar.runtime.backgroundTasks.register(stop),
        outbox: rallar.runtime.outboxQueueReader,
        bindings: [AR_EYE_TOURNAMENT_DATA_BINDING],
        serviceId: 'arena-integration',
        nowEpochMs
    });
    registerArenaTournamentRoutes(app, {
        ...services,
        nowEpochMs,
        requireSession: (request) => requireApiAuthSession(request, sessions)
    });
    rallar.mountRest(app);
    rallar.start();
}
