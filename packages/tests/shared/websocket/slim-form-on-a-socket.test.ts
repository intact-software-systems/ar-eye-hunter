import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALSlimWireText } from '@shared/al-contracts/wire-form/to-al-slim-wire-text.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { attachTestWebSocket } from './attach-test-web-socket.ts';
import { TestWebSocket } from './test-web-socket.ts';

beforeEach(() => {
    vi.stubGlobal('WebSocket', TestWebSocket);
});

afterEach(() => {
    vi.unstubAllGlobals();
    TestWebSocket.instances.length = 0;
});

describe('a page\'s socket', () => {
    it('sends every message in the slim form, from the first one on', async () => {
        const { client, socket } = await connectPage();
        const message = toMessage('a');

        client.sendAsJsonString(JSON.stringify(message));

        expect(socket.sent).toEqual([toALSlimWireText(message)]);
    });

    it.each(['{ "pong": true }', '[1, 2]', '"al5"', '7', 'null'])('sends %s, which is no message, as it is', async (text) => {
        const { client, socket } = await connectPage();

        client.sendAsJsonString(text);

        expect(socket.sent).toEqual([text]);
    });
});

describe('the server\'s side of a socket', () => {
    it.each(['sendEncoded', 'trySendEncodedToContext'] as const)('answers slim with %s once it has read slim there, and JSON before', (send) => {
        const server = createReadingServer();
        const page = connect(server, 'page');
        const message = toMessage('a');

        sendWith(server, send, message);
        page.receive(toALSlimWireText(toMessage('from-the-page'))!);
        sendWith(server, send, message);

        expect(page.sent).toEqual([JSON.stringify(message), toALSlimWireText(message)]);
        expect(server.read).toEqual(['from-the-page']);
    });

    it('keeps answering JSON to a page that writes JSON, and to one whose slim text it cannot read', () => {
        const server = createReadingServer();
        const page = connect(server, 'page');
        const message = toMessage('a');

        page.receive(JSON.stringify(toMessage('from-the-page')));
        page.receive('al5{}');
        sendWith(server, 'sendEncoded', message);

        expect(page.sent).toEqual([JSON.stringify(message)]);
        expect(server.read).toEqual(['from-the-page', 'al5{}']);
    });

    it('sends one message in the form of each connection, and reports the bytes each one took', () => {
        const server = createReadingServer();
        const older = connect(server, 'older');
        const newer = connect(server, 'newer');
        const reported: number[] = [];
        server.onWebsocketCallbacksDo('frames', { onFrameSent: (frame) => reported.push(frame.byteLength) });
        const message = toMessage('å');
        newer.receive(toALSlimWireText(toMessage('from-the-page'))!);

        const encoded = server.encode(message);
        server.sendEncoded('older', encoded);
        server.sendEncoded('newer', encoded);
        server.trySendEncodedToContext(server.connections.get('newer')!, encoded);

        const slim = toALSlimWireText(message)!;
        const texts = [JSON.stringify(message), slim, slim];
        expect([...older.sent, ...newer.sent]).toEqual(texts);
        expect(reported).toEqual(texts.map((text) => Buffer.byteLength(text)));
    });

    it('writes the slim form of one message once for all the connections that read it', () => {
        const encoded = createReadingServer().encode(toMessage('a'));

        expect(encoded.toSlim()).toBe(encoded.toSlim());
    });

    it('starts again with JSON on the next connection of the same page', () => {
        const server = createReadingServer();
        const message = toMessage('a');
        connect(server, 'page').receive(toALSlimWireText(toMessage('from-the-page'))!);

        const next = connect(server, 'page');
        sendWith(server, 'sendEncoded', message);

        expect(next.sent).toEqual([JSON.stringify(message)]);
    });

    it('sends what is no message as it is, on a connection that reads the slim form too', () => {
        const server = createReadingServer();
        const page = connect(server, 'page');
        page.receive(toALSlimWireText(toMessage('from-the-page'))!);

        server.sendEncoded('page', server.encode({ route: { topicId: 'no-message' } }));

        expect(page.sent).toEqual(['{"route":{"topicId":"no-message"}}']);
    });
});

async function connectPage() {
    const client = new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort());
    const connected = client.connect();
    await Promise.resolve();
    const socket = TestWebSocket.instances.at(-1)!;
    socket.open();
    await connected;
    return { client, socket };
}

/** A server that notes the payload of each message it read, and the text of each one it could not read. */
class ReadingServer extends JsonWebSocketServer {
    readonly read: string[] = [];
}

function createReadingServer(): ReadingServer {
    const server = new ReadingServer();
    server.onMessageDo('read', {
        onMessage: async (_connection, decode) => {
            const value = decode();
            server.read.push(typeof value === 'string' ? value : JSON.parse((value as ALMessage).payload.resource).name);
        }
    });
    return server;
}

function connect(server: JsonWebSocketServer, id: string): TestWebSocket {
    const socket = new TestWebSocket(id);
    attachTestWebSocket(server, new ConnectionContext({ id, socket }));
    socket.open();
    return socket;
}

function sendWith(server: JsonWebSocketServer, send: 'sendEncoded' | 'trySendEncodedToContext', message: ALMessage): void {
    const encoded = server.encode(message);
    if (send === 'sendEncoded') {
        server.sendEncoded('page', encoded);
        return;
    }
    expect(server.trySendEncodedToContext(server.connections.get('page')!, encoded)).toBe(true);
}

function toMessage(name: string): ALMessage {
    return newALUnicastMessage({
        createdAtEpochMs: 1_700_000_000_000,
        senderId: 'sender',
        route: { topicId: 'notes', resourceId: 'note-1', contextId: 'notes' },
        toPeerId: 'page',
        typeId: 'note.v1',
        resource: { name }
    });
}
