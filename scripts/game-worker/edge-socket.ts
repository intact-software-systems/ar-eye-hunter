import type { WebSocket } from '@cloudflare/workers-types/index.ts';
import { EventEmitter } from 'node:events';

export class EdgeSocket extends EventEmitter {
    private readonly channel: WebSocket;

    constructor(channel: WebSocket) {
        super();
        this.channel = channel;
        channel.addEventListener('message', (event) => {
            if (typeof event.data !== 'string' || new TextEncoder().encode(event.data).length > 16384) {
                this.close(4002);
                return;
            }
            this.emit('message', event.data);
        });
        channel.addEventListener('close', () => this.emit('close'));
        channel.addEventListener('error', () => this.terminate());
    }

    get readyState() {
        return this.channel.readyState;
    }
    send(message: string) {
        this.channel.send(message);
    }
    close(code = 1000, reason?: string) {
        this.channel.close(code === 1013 ? 4013 : code, reason);
    }
    terminate() {
        this.close(4000);
    }
}
