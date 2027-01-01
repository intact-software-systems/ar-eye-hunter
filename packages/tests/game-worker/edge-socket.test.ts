import type { WebSocket } from '@cloudflare/workers-types/index.ts';
import { expect, it } from 'vitest';

import { EdgeSocket } from '../../../scripts/game-worker/edge-socket.ts';

function openChannel() {
    const closes: (number | string | undefined)[][] = [];
    const channel: Partial<WebSocket> = {
        addEventListener: () => {},
        close: (code, reason) => void closes.push([code, reason])
    };
    return { closes, socket: new EdgeSocket(channel as WebSocket) };
}

it('tells the player why the game closed their connection', () => {
    const { closes, socket } = openChannel();
    socket.close(4004, 'left');
    expect(closes).toEqual([[4004, 'left']]);
});
