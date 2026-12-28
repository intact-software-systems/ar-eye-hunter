import { SessionRouteHandover } from '@shared-server/rallar-system/websocket/session-route/session-route-handover.ts';
import { SessionRouteView } from '@shared-server/rallar-system/websocket/session-route/session-route-view.ts';
import { createDefaultBackgroundTimers } from '@shared/resilience/timers.ts';
import type { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { TEST_WS_CONNECTION_HOLDER_ID } from '../../../packages/tests/shared-server/rallar-system/client-state/connection-holder/test-support/test-ws-connection-holder.ts';

export interface TestSessionRouteHandover {
    readonly view: SessionRouteView;
    readonly sessionRoutes: SessionRouteHandover;
}

/** The production handover of one started process; `cluster` undefined is the process that shares no database. */
export function createTestSessionRouteHandover(
    socketServer: JsonWebSocketServer,
    cluster: SessionRouteHandover.Cluster | undefined,
    isOwnLeaseValid: () => boolean = () => true
): TestSessionRouteHandover {
    const nowMs = () => performance.now();
    const view = new SessionRouteView({ holderId: TEST_WS_CONNECTION_HOLDER_ID, nowMs, isOwnLeaseValid });
    const sessionRoutes = new SessionRouteHandover({
        view,
        socketServer,
        cluster,
        timers: createDefaultBackgroundTimers(),
        nowMs,
        onDeliveryRefused: () => undefined,
        onFailure: (error) => console.error(error),
        onPublishedAgain: () => undefined
    });
    sessionRoutes.start();
    return { view, sessionRoutes };
}
