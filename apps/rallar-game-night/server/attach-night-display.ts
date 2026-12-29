import type { HttpServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';

import type { ScreenPairing } from '../../../packages/shared-server/game/screen-pairing/screen-pairing.ts';
import { createDefaultBackgroundTimers } from '../../../packages/shared/resilience/timers.ts';
import { startRepeating } from '../../../packages/shared/resilience/timing/start-repeating.ts';

import { createNightDisplay } from './night-display.ts';

export function attachNightDisplay(server: HttpServer | null, target: string) {
    if (!server) {
        return;
    }
    const sockets = new WebSocketServer({ noServer: true, maxPayload: 16384 });
    const display = createNightDisplay(target);
    const stop = startRepeating({
        timers: createDefaultBackgroundTimers(),
        firstRun: 'after-interval',
        intervalMs: 15000,
        run: () => display.expire()
    });
    server.on('close', () => {
        stop();
        sockets.close();
    });
    server.on('upgrade', (request, socket, head) => {
        if (request.url !== '/night-display') {
            return;
        }
        const origin = URL.parse(request.headers.origin ?? '');
        if (!origin || origin.host !== request.headers.host || !['http:', 'https:'].includes(origin.protocol)) {
            return socket.destroy();
        }
        sockets.handleUpgrade(request, socket, head, (ws) => {
            const timeout = setTimeout(() => ws.terminate(), 6000);
            ws.once('close', () => clearTimeout(timeout));
            ws.on('error', () => ws.terminate());
            ws.once('message', (frame) => reply(ws, display, frame.toString()));
        });
    });
}

async function reply(ws: WebSocket, display: ScreenPairing, frame: string) {
    try {
        const response = await display.respond('display', JSON.parse(frame));
        if (ws.readyState === WebSocket.OPEN) {
            if (!response) {
                return ws.close(1013);
            }
            ws.send(JSON.stringify(response));
            ws.close();
        }
    }
    catch {
        ws.close(1011);
    }
}
