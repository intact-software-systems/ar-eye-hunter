import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';
import {
    ConnectionContext,
    JsonWebSocketServer
} from '@shared/websocket/json-web-socket-server.ts';

import { attachTestWebSocket } from './attach-test-web-socket.ts';
import { TestWebSocket } from './test-web-socket.ts';

describe('JSON websocket subscription wire limits', () => {
    it('preserves parse-error observers when no decoded-message subscription is installed', () => {
        vi.stubGlobal('WebSocket', TestWebSocket);
        const server = new JsonWebSocketServer();
        const socket = new TestWebSocket('server');
        attachTestWebSocket(server, new ConnectionContext({ id: 'self', socket }));
        const errors: string[] = [];
        server.onWebsocketCallbacksDo('parse-errors', {
            onParseError: (_context, raw) => {
                errors.push(raw);
            }
        });
        socket.receive('not-json');
        expect(errors).toEqual(['not-json']);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        TestWebSocket.instances.length = 0;
    });

    it('rejects oversized client frames before parsing and keeps accepting bounded traffic', async () => {
        vi.stubGlobal('WebSocket', TestWebSocket);
        const client = new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort());
        const rejected: string[] = [];
        const delivered: unknown[] = [];
        client.onWebSocketMessageDo('alm', {
            maxMessageBytes: AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes,
            onRejected: async (reason) => {
                rejected.push(reason.code);
            },
            onMessage: async (value) => {
                delivered.push(value);
            }
        });
        const connecting = client.connect();
        await Promise.resolve();
        const socket = TestWebSocket.instances[0];
        socket.open();
        await connecting;
        const parse = vi.spyOn(JSON, 'parse');

        socket.receive(' '.repeat(AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes + 1));
        expect(parse).not.toHaveBeenCalled();
        expect(rejected).toEqual(['oversized']);
        expect(delivered).toEqual([]);
        socket.receive('{}');
        await vi.waitFor(() => expect(delivered).toEqual([{}]));
        client.close();
    });

    it('limits server ALM subscriptions without limiting generic JSON subscribers', async () => {
        vi.stubGlobal('WebSocket', TestWebSocket);
        const server = new JsonWebSocketServer();
        const socket = new TestWebSocket('server');
        const connection = new ConnectionContext({ id: 'self', socket });
        attachTestWebSocket(server, connection);
        const delivered: unknown[] = [];
        server.onMessageDo('alm', {
            maxMessageBytes: 4,
            onMessage: async (_context, decode) => {
                delivered.push(decode());
            }
        });
        const parse = vi.spyOn(JSON, 'parse');
        expect((await server.dispatchConnectionMessage(connection, '"éé"'))?.code).toBe('oversized');
        expect(parse).not.toHaveBeenCalled();
        expect(delivered).toEqual([]);

        const generic: unknown[] = [];
        server.onMessageDo('generic', {
            onMessage: async (_context, decode) => {
                generic.push(decode());
            }
        });
        expect((await server.dispatchConnectionMessage(connection, '"éé"'))?.code).toBe('oversized');
        await vi.waitFor(() => expect(generic).toEqual(['éé']));
        socket.receive('"é"');
        await vi.waitFor(() => expect(delivered).toEqual(['é']));
    });

    it('parses a message once, however many callbacks decode it and however often', async () => {
        const server = new JsonWebSocketServer();
        const connection = new ConnectionContext({ id: 'self', socket: new TestWebSocket('server') });
        attachTestWebSocket(server, connection);
        const decoded: unknown[] = [];
        const parseErrors: string[] = [];
        server.onWebsocketCallbacksDo('errors', { onParseError: (_context, rawText) => parseErrors.push(rawText) });
        server.onMessageDo('twice', {
            onMessage: async (_context, decode) => {
                decoded.push(decode(), decode());
            }
        });
        server.onMessageDo('once', {
            onMessage: async (_context, decode) => {
                decoded.push(decode());
            }
        });

        await server.dispatchConnectionMessage(connection, '{"ok":1}');
        expect(decoded).toEqual([{ ok: 1 }, { ok: 1 }, { ok: 1 }]);
        // Each parse makes a new object, so one object for all is one parse.
        expect(new Set(decoded).size).toBe(1);
        expect(parseErrors).toEqual([]);

        await server.dispatchConnectionMessage(connection, 'not-json');
        expect(parseErrors).toEqual(['not-json']);
        expect(decoded.slice(3)).toEqual(['not-json', 'not-json', 'not-json']);
    });

    it('restores a slim message once for its callbacks, and hands on a slim text it cannot read as any other bad text', async () => {
        const server = new JsonWebSocketServer();
        const connection = new ConnectionContext({ id: 'self', socket: new TestWebSocket('server') });
        attachTestWebSocket(server, connection);
        const decoded: unknown[] = [];
        const parseErrors: string[] = [];
        server.onWebsocketCallbacksDo('errors', { onParseError: (_context, rawText) => parseErrors.push(rawText) });
        server.onMessageDo('twice', {
            onMessage: async (_context, decode) => {
                decoded.push(decode(), decode());
            }
        });

        await server.dispatchConnectionMessage(connection, 'al5{"id":{"msgId":"m"}}\n{"a":1}');
        await server.dispatchConnectionMessage(connection, 'al5{"id":{"msgId":"m"}}');

        expect(decoded[0]).toMatchObject({ id: { msgId: 'm', traceId: 'm' }, payload: { resource: '{"a":1}' } });
        expect(decoded[1]).toBe(decoded[0]);
        expect(parseErrors).toEqual(['al5{"id":{"msgId":"m"}}']);
        expect(decoded.slice(2)).toEqual(['al5{"id":{"msgId":"m"}}', 'al5{"id":{"msgId":"m"}}']);
    });

    it('checks native binary sizes without Blob conversion or JSON coercion', async () => {
        vi.stubGlobal('WebSocket', TestWebSocket);
        const server = new JsonWebSocketServer();
        const socket = new TestWebSocket('server');
        const connection = new ConnectionContext({ id: 'self', socket });
        attachTestWebSocket(server, connection);
        const delivered: unknown[] = [];
        server.onMessageDo('alm', {
            maxMessageBytes: 4,
            onMessage: async (_context, decode) => {
                delivered.push(decode());
            }
        });
        const blob = new Blob(['oversized']);
        const text = vi.spyOn(blob, 'text');
        const parse = vi.spyOn(JSON, 'parse');
        for (const data of [blob, new ArrayBuffer(5), new Uint8Array(5)]) {
            expect((await server.dispatchConnectionMessage(connection, data))?.code).toBe('oversized');
        }
        expect(delivered).toEqual([]);
        expect(text).not.toHaveBeenCalled();
        expect(parse).not.toHaveBeenCalled();
    });
});
