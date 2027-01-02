import type { RoomViewAudience } from '@shared-server/rallar-system/room-viewing/room-view-audience.ts';
import type { RoomViewer } from '@shared-server/rallar-system/room-viewing/watched-room-viewing.ts';
import { toRoomViewingWatchPath } from '@shared/api/room-viewing/room-view.ts';
import type { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';
import type { Hono } from 'hono';
import type { WSContext, WSEvents } from 'hono/ws';

import type { RegisterWsRoutesInput } from '../routes/ws-routes.ts';

export interface RoomViewingWatchDependencies {
    readonly audience: Pick<RoomViewAudience, 'take'>;
    readonly upgrade: RegisterWsRoutesInput['upgradeWebSocket'];
}

const WATCH_PATH = toRoomViewingWatchPath(':viewingId');

/** For somebody outside the room who has the viewing's id and nothing else: no account, no seat, and nothing to send. */
export function registerRoomViewingWatch(app: Hono, { audience, upgrade }: RoomViewingWatchDependencies): void {
    app.get(WATCH_PATH, async (context) => {
        if (context.req.header('upgrade')?.toLowerCase() !== 'websocket') {
            return context.text('WebSocket required', 426);
        }
        const place = audience.take(context.req.param('viewingId'));
        if (place === null) {
            return context.text('Viewing capacity reached', 503);
        }
        try {
            return await upgrade(context, toViewerEvents(place));
        }
        catch (error) {
            place.leave();
            throw error;
        }
    });
}

function toViewerEvents(place: RoomViewAudience.Place): WSEvents<ConnectionContext.Socket> {
    return {
        onOpen: (_, socket) => place.join(toRoomViewer(socket)),
        onMessage: (_, socket) => {
            place.leave();
            socket.close(1008, 'viewers-only-watch');
        },
        onClose: () => place.leave(),
        onError: () => place.leave()
    };
}

function toRoomViewer(socket: WSContext<ConnectionContext.Socket>): RoomViewer {
    return {
        offer: (frame) => {
            if ((socket.raw?.getBufferedAmount?.() ?? 0) === 0) {
                socket.send(frame);
            }
        },
        write: (frame) => socket.send(frame),
        close: (code, reason) => socket.close(code, reason)
    };
}
