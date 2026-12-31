import { once } from 'node:events';
import { createServer } from 'node:http';

import { bundlePageScript } from '../../bundle-page-script.ts';

export interface IdleRoomPageServer {
    close(): Promise<void>;
}

const SCRIPT_PATH = '/idle-room-page.js';
const PAGE =
    `<!doctype html><meta charset="utf-8"><title>Idle room</title><script type="module" src="${SCRIPT_PATH}"></script>`;

/** A real server, because Playwright answers every preflight itself once a context has a route, and those bytes count. */
export async function openIdleRoomPageServer(port: number): Promise<IdleRoomPageServer> {
    const script = await bundlePageScript('tests/playwright/wire-meter/idle-room/idle-room-page.ts');
    const server = createServer((request, response) => {
        const isScript = request.url === SCRIPT_PATH;
        response.setHeader('content-type', isScript ? 'text/javascript' : 'text/html');
        response.end(isScript ? script : PAGE);
    });
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
    return {
        close: async () => {
            server.close();
            server.closeAllConnections();
            await once(server, 'close');
        }
    };
}
