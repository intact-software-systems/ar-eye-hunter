import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { createPSqlNewerWsConnectionReader } from '@shared-server/rallar-system/client-state/connection-holder/postgres/create-p-sql-newer-ws-connection-reader.ts';
import type { ReplicaLinkService } from '@shared-server/rallar-system/replica-link/replica-link-service.ts';
import { createReplicaLinkSessionRouteNoticeTransport } from '@shared-server/rallar-system/websocket/session-route/create-replica-link-session-route-notice-transport.ts';
import { SessionRouteHandover } from '@shared-server/rallar-system/websocket/session-route/session-route-handover.ts';
import { SessionRouteView } from '@shared-server/rallar-system/websocket/session-route/session-route-view.ts';
import { createDefaultBackgroundTimers } from '@shared/resilience/timers.ts';
import type { WsDeliveryDiagnosticsSink } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';

import type { ApiV1DatabaseConfiguration } from '../configuration/api-v1-configuration.ts';
import type { ApiV1DatabaseNotificationPort } from '../db/api-v1-database-lifecycle.ts';
import {
    API_V1_SESSION_ROUTE_CHANNEL,
    createPostgresSessionRouteNoticeTransport
} from '../db/create-postgres-session-route-notice-transport.ts';
import {
    createApiV1WsConnectionHolderLeases,
    createApiV1WsSessionHolderReader
} from './create-api-v1-ws-connection-holder-leases.ts';

export interface CreateApiV1SessionRouteHandoverInput {
    readonly holderId: string;
    readonly socketServer: SessionRouteHandover.Dependencies['socketServer'];
    readonly database: PSqlSql;
    readonly mode: ApiV1DatabaseConfiguration['pubSub'];
    readonly notification: ApiV1DatabaseNotificationPort | null;
    readonly links: Pick<ReplicaLinkService, 'sendNotice' | 'onNoticeDo'>;
    readonly isOwnLeaseValid: () => boolean;
    readonly deliveryDiagnostics: WsDeliveryDiagnosticsSink;
}

export function createApiV1SessionRouteHandover(input: CreateApiV1SessionRouteHandoverInput): SessionRouteHandover {
    const nowMs = () => performance.now();
    const cluster = createApiV1SessionRouteCluster(input);
    // Without other processes nobody can take the session over, so a lapsed lease takes nothing from this one.
    const isOwnLeaseValid = cluster === undefined ? () => true : input.isOwnLeaseValid;
    return new SessionRouteHandover({
        view: new SessionRouteView({ holderId: input.holderId, nowMs, isOwnLeaseValid }),
        socketServer: input.socketServer,
        cluster,
        timers: createDefaultBackgroundTimers(),
        nowMs,
        onDeliveryRefused: () => input.deliveryDiagnostics({ kind: 'unicast-refused-lease-lapsed' }),
        onFailure: (error) => console.error('Session route handover failed:', error),
        onPublishedAgain: (failedCount) =>
            console.log(`Session route notices are published by NOTIFY again; ${failedCount} were not.`)
    });
}

/** Only PostgreSQL pub/sub joins API processes; without it this process holds every socket there is. */
function createApiV1SessionRouteCluster(
    input: CreateApiV1SessionRouteHandoverInput
): SessionRouteHandover.Cluster | undefined {
    if (input.mode !== 'postgres') {
        return undefined;
    }
    if (input.notification === null) {
        throw new TypeError('PostgreSQL session route notices require the database notification port.');
    }
    return {
        links: createReplicaLinkSessionRouteNoticeTransport(input.links),
        notify: createPostgresSessionRouteNoticeTransport(input.notification),
        channel: API_V1_SESSION_ROUTE_CHANNEL,
        sessionHolders: createApiV1WsSessionHolderReader(input.database),
        leases: createApiV1WsConnectionHolderLeases(input.database),
        newerConnections: createPSqlNewerWsConnectionReader(input.database)
    };
}
