import { once } from 'node:events';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface ReceivedMessage {
    readonly title: string;
    readonly body: string;
    readonly atEpochMs: number;
}

export interface ReceivedPing {
    readonly path: string;
    readonly body: string;
    readonly atEpochMs: number;
}

export interface AlertReceiver {
    readonly port: number;
    readonly messages: readonly ReceivedMessage[];
    readonly pings: readonly ReceivedPing[];
    /** Refuses every message with a server error until it is called with false. */
    readonly refuseMessages: (isRefusing: boolean) => void;
    readonly stop: () => Promise<void>;
}

/** Stands in for the message service (Apprise's `json://` address) and for the outside check's ping address. */
export async function startAlertReceiver(): Promise<AlertReceiver> {
    const messages: ReceivedMessage[] = [];
    const pings: ReceivedPing[] = [];
    let isRefusingMessages = false;
    const server = createServer(async (request, response) => {
        const body = await readBody(request);
        const path = request.url ?? '';
        if (path.startsWith('/ping')) {
            pings.push({ path, body, atEpochMs: Date.now() });
        }
        else if (isRefusingMessages) {
            response.statusCode = 503;
        }
        else {
            const { title, message } = JSON.parse(body) as { readonly title: string; readonly message: string; };
            messages.push({ title, body: message, atEpochMs: Date.now() });
        }
        response.end();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return {
        port: (server.address() as AddressInfo).port,
        messages,
        pings,
        refuseMessages: (isRefusing) => {
            isRefusingMessages = isRefusing;
        },
        stop: async () => {
            server.closeAllConnections();
            server.close();
            await once(server, 'close');
        }
    };
}

async function readBody(request: IncomingMessage): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
        chunks.push(chunk as Buffer);
    }
    return Buffer.concat(chunks).toString('utf8');
}
