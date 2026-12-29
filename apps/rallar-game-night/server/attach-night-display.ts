import type { HttpServer } from 'vite';
import { WebSocketServer } from 'ws';

import { createDefaultBackgroundTimers } from '../../../packages/shared/resilience/timers.ts';
import { startRepeating } from '../../../packages/shared/resilience/timing/start-repeating.ts';

import { connectDisplay, createNightDisplay } from './night-display.ts';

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
            connectDisplay(ws, display);
        });
    });
}
