import { isTemporaryApiFailure } from '@shared-web/browser/api/read-api-view.ts';
import { BrowserActivity } from '@shared-web/browser/browser-activity.ts';
import { watchPageInterruption } from '@shared-web/browser/connection/server-clock/watch-page-interruption.ts';
import type { RallarFacade, RallarStartResult } from '@shared-web/browser/rallar.ts';
import type { RoomConnection } from '@shared-web/browser/rooms/connection/room-connection.ts';
import { toError } from '@shared/resilience/to-error.ts';

/**
 * A page with a session is not connected yet when the server cannot serve it just now, or when it was hidden meanwhile:
 * the way back asks the server again. Another tab that took the connection keeps it.
 */
export async function connectOrReturn(
    browser: RallarFacade,
    connection: RoomConnection,
    starting: Promise<RallarStartResult>
): Promise<RallarStartResult> {
    const watch = watchPageInterruption(new BrowserActivity());
    try {
        return await starting;
    }
    catch (error) {
        const goesOn = watch.stop() || isTemporaryApiFailure(toError(error));
        if (!browser.session() || !goesOn) {
            throw error;
        }
        if (connection.getState().kind !== 'replaced') {
            connection.enter();
        }
        return { session: undefined, connected: false };
    }
    finally {
        watch.stop();
    }
}
