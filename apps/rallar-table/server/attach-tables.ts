import type { HttpServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import { createDefaultBackgroundTimers } from '../../../packages/shared/resilience/timers.ts';
import { startRepeating } from '../../../packages/shared/resilience/timing/start-repeating.ts';
import { createTableHost } from './create-table-host.ts';
import type { TableSnapshotStore } from './persistence/table-snapshot-store.ts';

export function attachTables(server: HttpServer | null, target: string, snapshots?: () => Promise<TableSnapshotStore>) {
    if (!server) {
        return;
    }
    const sockets = new WebSocketServer({ noServer: true, maxPayload: 16384 });
    const host = createTableHost(target, snapshots);
    server.on('close', () => {
        host.close();
        sockets.close();
    });
    server.on('upgrade', (request, socket, head) => {
        const path = request.url;
        if (
            path !== '/table-play' && path !== '/table-offers' && path !== '/table-round' &&
            path !== '/table-display' && path !== '/table-station' &&
            path !== '/table-tournament'
        ) {
            return;
        }
        const origin = URL.parse(request.headers.origin ?? '');
        if (!origin || origin.host !== request.headers.host || !['https:', 'http:'].includes(origin.protocol)) {
            return socket.destroy();
        }
        sockets.handleUpgrade(request, socket, head, (ws) => {
            if (path === '/table-round' || path === '/table-play') {
                startHeartbeat(ws);
            }
            host.connect(ws, path);
        });
    });
}

function startHeartbeat(socket: WebSocket) {
    let waiting = false;
    socket.on('pong', () => {
        waiting = false;
    });
    const stop = startRepeating({
        timers: createDefaultBackgroundTimers(),
        firstRun: 'after-interval',
        intervalMs: 15000,
        run() {
            if (waiting) {
                return socket.terminate();
            }
            waiting = true;
            socket.ping();
        }
    });
    socket.once('close', stop);
}
