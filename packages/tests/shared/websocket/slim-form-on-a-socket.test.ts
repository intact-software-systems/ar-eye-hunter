import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { toALWireText } from '@shared/al-contracts/wire-form/to-al-wire-text.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { attachTestWebSocket } from './attach-test-web-socket.ts';
import { TestWebSocket } from './test-web-socket.ts';

const MESSAGE: ALMessage = newALUnicastMessage({
    createdAtEpochMs: 1_700_000_000_000,
    senderId: 'sender',
    route: { topicId: 'notes', resourceId: 'note-1', contextId: 'notes' },
    toPeerId: 'page',
    typeId: 'note.v1',
    resource: { name: 'å' }
});
const SLIM = toALWireText(MESSAGE);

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

        client.sendAsJsonString(JSON.stringify(MESSAGE));

        expect(SLIM).toMatch(/^al5/);
        expect(socket.sent).toEqual([SLIM]);
    });

    it.each(['{"type":"ping","ts":1}', '[1,2]', '"al5"', '7', 'null'])('sends %s, which is no message, as it is', async (text) => {
        const { client, socket } = await connectPage();

        client.sendAsJsonString(text);

        expect(socket.sent).toEqual([text]);
    });
});

describe('the server\'s side of a socket', () => {
    it.each(['sendEncoded', 'trySendEncodedToContext'] as const)('sends with %s in the slim form to a page that has sent nothing', (send) => {
        const server = new JsonWebSocketServer();
        const page = connect(server, 'page');

        sendWith(server, send, MESSAGE);

        expect(page.sent).toEqual([SLIM]);
    });

    it('reads JSON and the slim form, and answers each in the slim form', () => {
        const server = new JsonWebSocketServer();
        const read: ALMessage[] = [];
        server.onMessageDo('read', { onMessage: async (_connection, decode) => void read.push(decodePersistedALMessageValue(decode())) });
        const page = connect(server, 'page');

        page.receive(JSON.stringify(MESSAGE));
        sendWith(server, 'sendEncoded', MESSAGE);
        page.receive(SLIM);
        sendWith(server, 'sendEncoded', MESSAGE);

        expect(read).toEqual([MESSAGE, MESSAGE]);
        expect(page.sent).toEqual([SLIM, SLIM]);
    });

    it('sends the slim form on the connection that takes the place of another', () => {
        const server = new JsonWebSocketServer();
        connect(server, 'page');
        const next = connect(server, 'page');

        sendWith(server, 'sendEncoded', MESSAGE);

        expect(next.sent).toEqual([SLIM]);
    });

    it('asks a restricted socket about the slim text, and reports its bytes', () => {
        const server = new JsonWebSocketServer();
        connect(server, 'page');
        const asked: string[] = [];
        const reported: number[] = [];
        const context = server.connections.get('page')!;
        context.socket.acceptsOutbound = (text) => asked.push(text) > 0;
        server.onWebsocketCallbacksDo('frames', { onFrameSent: (frame) => reported.push(frame.byteLength) });

        sendWith(server, 'trySendEncodedToContext', MESSAGE);

        expect(asked).toEqual([SLIM]);
        expect(reported).toEqual([Buffer.byteLength(SLIM)]);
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
