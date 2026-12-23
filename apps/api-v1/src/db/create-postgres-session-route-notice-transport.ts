import type { SessionRouteHandover } from '@shared-server/rallar-system/websocket/session-route/session-route-handover.ts';
import { decodeSessionRouteNotice } from '@shared-server/rallar-system/websocket/session-route/session-route-notice.ts';

import type { ApiV1DatabaseNotificationPort } from './api-v1-database-lifecycle.ts';
import { createPostgresNoticeTransport } from './create-postgres-notice-transport.ts';

/** Its own channel, so the other notices' subscribers never parse a claim or a release. */
export const API_V1_SESSION_ROUTE_CHANNEL = 'ws-session-route';

export function createPostgresSessionRouteNoticeTransport(
    notification: ApiV1DatabaseNotificationPort
): SessionRouteHandover.NoticeTransport {
    return createPostgresNoticeTransport({
        notification,
        decode: decodeSessionRouteNotice,
        resubscriptionMessage: 'PostgreSQL session route notice listener subscribed again'
    });
}
