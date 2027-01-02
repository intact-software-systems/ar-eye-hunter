import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { isDefinitiveApiMutationFailure } from '@shared-web/browser/api/is-definitive-api-mutation-failure.ts';
import { readApiView } from '@shared-web/browser/api/read-api-view.ts';
import { sendApiHttpRequest } from '@shared-web/browser/api/send-api-http-request.ts';
import { toRequestFailureMessage } from '@shared-web/browser/auth/to-session-end-message.ts';
import { readStateGroupSnapshot } from '@shared-web/browser/state-read/point-read.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { WebSocketOpenError } from '@shared/websocket/web-socket-open-error.ts';

import { createApiMutationDenial } from '../api/create-api-mutation-denial.ts';

const NO_ANSWER = 'No answer from the server. Check your connection and try again.';
const SESSION: AuthSession = {
    clientId: 'alice',
    username: 'alice',
    sessionId: 'alice-session',
    accessToken: 'test',
    expiresAtEpochMs: 9_999_999_999_999
};

/** What the server, or what stands before it, does with a request to the path. */
const ANSWERS: Readonly<Record<string, (request: IncomingMessage, response: ServerResponse) => void>> = {
    '/hangs-up': (request) => request.socket.destroy(),
    '/breaks-off': (request, response) => {
        response.writeHead(200, { 'content-type': 'application/json', 'content-length': '100' });
        response.write('{"half":', () => request.socket.destroy());
    },
    '/silent': () => {},
    '/gateway-502': (_, response) => response.writeHead(502).end(),
    '/gateway-504': (_, response) => response.writeHead(504).end('<html>Gateway timeout</html>'),
    '/no-database': (_, response) => response.writeHead(503).end(JSON.stringify({ error: 'The service is unavailable', code: 'database-unavailable' })),
    '/no-game': (_, response) => response.writeHead(503).end('{"error":"Game unavailable."}'),
    '/no-relay': (_, response) => response.writeHead(502).end('{"error":"ICE configuration is temporarily unavailable"}'),
    '/deep': (_, response) => response.writeHead(409).end(toDeeplyNestedDenial()),
    '/refused': (_, response) => response.writeHead(409).end('{"error":"Conflict","code":"town-full"}')
};

let server: Server;
let baseUrl = '';
let closedBaseUrl = '';

beforeAll(async () => {
    server = createServer((request, response) => ANSWERS[request.url ?? '']?.(request, response));
    baseUrl = await listen(server);
    const closed = createServer();
    closedBaseUrl = await listen(closed);
    await new Promise((resolve) => closed.close(resolve));
});

afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
});

describe('What a player reads of a request the server did not answer', () => {
    it.each([
        { failure: 'nothing listens at the address', send: () => get('/view', closedBaseUrl) },
        { failure: 'the connection ends before the answer', send: () => get('/hangs-up') },
        { failure: 'the connection ends within the answer', send: () => get('/breaks-off') },
        { failure: 'the answer takes longer than the page waits', send: () => readView('/silent', 50) },
        { failure: 'the state of a room is read and nothing listens', send: readRoomWithoutServer },
        { failure: 'a proxy finds no server behind it', send: () => get('/gateway-502') },
        { failure: 'a proxy waits too long for the server', send: () => get('/gateway-504') }
    ])('is plain when $failure, and the technical error stays', async ({ send }) => {
        const error = await readFailure<object | ApiJsonValue>(send());

        expect(toRequestFailureMessage(error, SESSION)).toBe(NO_ANSWER);
        expect(error.message).not.toBe(NO_ANSWER);
    });

    it('is plain when the WebSocket did not open', () => {
        expect(toRequestFailureMessage(new WebSocketOpenError('WebSocket error. Type: error'), SESSION)).toBe(NO_ANSWER);
    });
});

describe('What a player reads of any other failure', () => {
    it.each(['/refused', '/no-database', '/no-game', '/no-relay'])('is the server\'s answer at %s as before', async (path) => {
        const error = await readFailure(get(path));

        expect(error).toBeInstanceOf(ApiHttpError);
        expect(toRequestFailureMessage(error, SESSION)).toBe(error.message);
    });

    it('is the server\'s refusal, which ends the action, also when its details are too deep to decode', async () => {
        const error = await readFailure(get('/deep'));

        expect(error).toBeInstanceOf(ApiHttpError);
        expect(isDefinitiveApiMutationFailure(error)).toBe(true);
    });

    it('is the wait the server asks for', () => {
        const refusal = new ApiHttpError('POST', '/x', 429, JSON.stringify(createApiMutationDenial('rate-limited', 429)));

        expect(toRequestFailureMessage(refusal, SESSION)).toBe('Denied.');
    });

    it('does not put a fault of the page down to the server', async () => {
        const unsendable = { amount: 1n };
        const fault = await readFailure(
            sendApiHttpRequest({ baseUrl, path: '/refused', method: 'POST', body: unsendable, options: { authSession: SESSION } })
        );

        expect(fault).toBeInstanceOf(TypeError);
        expect(toRequestFailureMessage(fault, SESSION)).toBe(fault.message);
        expect(toRequestFailureMessage(new TypeError('Invalid event acknowledgement.'), SESSION))
            .toBe('Invalid event acknowledgement.');
    });

    it('keeps words of its own, also when no answer caused it', async () => {
        const cause = await readFailure(get('/view', closedBaseUrl));
        expect(toRequestFailureMessage(new Error('The town was not created.', { cause }), SESSION))
            .toBe('The town was not created.');
    });
});

async function listen(target: Server): Promise<string> {
    await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(target.address() as AddressInfo).port}`;
}

function toDeeplyNestedDenial(): string {
    const denial = createApiMutationDenial('town-full', 409);
    const details = '{"in":'.repeat(20_000) + '{}' + '}'.repeat(20_000);
    return JSON.stringify(denial).replace('"details":null', `"details":${details}`);
}

function get(path: string, from = baseUrl): Promise<object> {
    return sendApiHttpRequest({ baseUrl: from, path, method: 'GET', body: undefined, options: { authSession: SESSION } });
}

function readView(path: string, timeoutMs: number) {
    return readApiView({ baseUrl, path, session: SESSION, signal: new AbortController().signal, timeoutMs });
}

function readRoomWithoutServer() {
    configureApiClient({ apiBaseUrl: closedBaseUrl });
    return readStateGroupSnapshot('town', { applicationId: 'app', workspaceId: 'default' }, { authSession: SESSION });
}

async function readFailure<T>(request: Promise<T>): Promise<Error> {
    return await request.then(() => Promise.reject(new Error('The request was answered.')), toError);
}
