import type { CachedClientStateService } from '@shared-server/rallar-system/client-state/snapshot/cached-client-state-service.ts';
import { readPrincipalSessionIds } from '@shared-server/rallar-system/websocket/read-principal-session-ids.ts';
import type { RallarServerWsRouterOptions } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts';
import type { DecideSessionRouteDelivery } from '@shared-server/rallar-system/websocket/session-route/session-route-delivery.ts';
import type { ClientPrincipalRef } from '@shared/api/client-types.ts';
import type { WsDeliveryDiagnosticsSink } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';

import type { ApiV1DatabaseConfiguration } from '../configuration/api-v1-configuration.ts';
import type { ApiV1DatabaseNotificationPort } from '../db/api-v1-database-lifecycle.ts';
import { API_V1_LIVE_WS_NOTICE_CHANNEL } from '../db/api-v1-live-ws-notice-transport.ts';
import { createPostgresLiveWsNoticeTransport } from '../db/create-postgres-live-ws-notice-transport.ts';
import { myPublisherId } from '../runtime/runtime-identity.ts';

export interface CreateApiV1WsLivePublicationInput {
    readonly mode: ApiV1DatabaseConfiguration['pubSub'];
    readonly notification: ApiV1DatabaseNotificationPort | null;
    readonly nowEpochMs: () => number;
    readonly deliveryDiagnostics: WsDeliveryDiagnosticsSink;
    /** The session route's decision for a unicast's addressee; it reads nothing. */
    readonly decideDelivery: DecideSessionRouteDelivery;
    /** The uncached read of a principal's sessions, for a notice addressed to a principal. */
    readonly clientStates: Pick<CachedClientStateService, 'readCurrentSnapshot'>;
}

export function createApiV1WsLivePublication(
    input: CreateApiV1WsLivePublicationInput
): RallarServerWsRouterOptions['livePublication'] {
    if (input.mode !== 'postgres') {
        return undefined;
    }
    if (!input.notification) {
        throw new TypeError('PostgreSQL live WS publication requires the database notification port.');
    }
    const readClientSnapshot = (ref: ClientPrincipalRef) => input.clientStates.readCurrentSnapshot(ref);
    return {
        transport: createPostgresLiveWsNoticeTransport(input.notification, input.nowEpochMs),
        channel: API_V1_LIVE_WS_NOTICE_CHANNEL,
        publisherId: myPublisherId,
        readPrincipalSessionIds: (ref) =>
            readPrincipalSessionIds(ref, { nowEpochMs: input.nowEpochMs, readClientSnapshot }),
        decideDelivery: input.decideDelivery,
        deliveryDiagnostics: input.deliveryDiagnostics
    };
}
