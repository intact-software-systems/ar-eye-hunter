import type { CDPSession } from '@playwright/test';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { BrowserHttpRecorder } from '@shared-test/wire-meter/browser-http-recorder.ts';

const API = 'https://api.test:1';
const ROOM_RENEWAL = '/api/state/apps/a/workspaces/w/groups/g/sessions/s/heartbeat/requests/r';
const CLIENT_RENEWAL = '/api/state/apps/a/workspaces/w/clients/c/instances/i/sessions/s/heartbeat/requests/r';
const FROM_MS = 1_000;
const TO_MS = 2_000;

beforeEach(() => {
    vi.useFakeTimers({ now: FROM_MS });
});

afterEach(() => {
    vi.useRealTimers();
});

interface AnswerInput {
    readonly url: string;
    readonly method?: string;
    readonly body?: string;
    readonly travelledHeaders?: Readonly<Record<string, string>>;
}

/** The browser's end of the debugging protocol: it tells the events, and gives a body to who asks for it. */
async function openRecordedSession() {
    const bodies = new Map<string, string>();
    const session = Object.assign(new EventEmitter(), {
        send: (method: string, input?: { readonly requestId: string; }) => {
            const body = bodies.get(input?.requestId ?? '');
            return method === 'Network.enable' || body !== undefined
                ? Promise.resolve({ body, base64Encoded: false })
                : Promise.reject(new Error('No resource with given identifier found'));
        }
    });
    const recorder = new BrowserHttpRecorder('api.test:1');
    await recorder.start(session as EventEmitter & CDPSession);
    let requestCount = 0;
    const request = ({ url, method = 'POST' }: Pick<AnswerInput, 'url' | 'method'>): string => {
        const requestId = String(requestCount += 1);
        session.emit('Network.requestWillBeSent', {
            requestId,
            request: { url, method, headers: { a: '1' }, postData: method === 'POST' ? 'å' : undefined }
        });
        return requestId;
    };
    return {
        recorder,
        session,
        request,
        answer: (input: AnswerInput): string => {
            const { body = '', travelledHeaders } = input;
            const requestId = request(input);
            bodies.set(requestId, body);
            session.emit('Network.responseReceivedExtraInfo', { requestId, headers: travelledHeaders ?? {} });
            session.emit('Network.responseReceived', { requestId, response: { protocol: 'h2', headers: { shown: 'x' } } });
            session.emit('Network.dataReceived', { requestId, dataLength: 1 });
            session.emit('Network.dataReceived', { requestId, dataLength: Buffer.byteLength(body) - 1 });
            session.emit('Network.loadingFinished', { requestId, encodedDataLength: 40 });
            return requestId;
        }
    };
}

it('gives an answer\'s bytes on the wire, and before compression with the headers that travelled', async () => {
    const { recorder, answer } = await openRecordedSession();
    answer({
        url: `${API}${ROOM_RENEWAL}`,
        body: JSON.stringify({ activeSessions: [{}, {}] }),
        travelledHeaders: { ':status': '200', 'Content-Encoding': 'zstd', 'set-cookie': 'a\nb' }
    });

    expect(await recorder.readExchanges(FROM_MS, TO_MS)).toEqual([{
        atMs: FROM_MS,
        path: ROOM_RENEWAL,
        kind: 'request',
        protocol: 'h2',
        contentEncoding: 'zstd',
        receivedBytes: 40,
        sentBytes: `POST ${ROOM_RENEWAL} HTTP/1.1\r\na: 1\r\n\r\n`.length + 2,
        plainReceivedBytes: 'HTTP/1.1 200 OK\r\nContent-Encoding: zstd\r\nset-cookie: a\r\nset-cookie: b\r\n\r\n'.length +
            '{"activeSessions":[{},{}]}'.length,
        listedSessionCount: 2
    }]);
});

it('records a preflight as one, and the sessions of a room renewal only', async () => {
    const { recorder, answer } = await openRecordedSession();
    const body = JSON.stringify({ activeSessions: [{}] });
    answer({ url: `${API}${ROOM_RENEWAL}`, method: 'OPTIONS', body });
    answer({ url: `${API}${CLIENT_RENEWAL}`, body });
    answer({ url: `${API}${ROOM_RENEWAL}`, body: '{"code":"rate-limited"}' });
    answer({ url: `${API}${ROOM_RENEWAL}`, body: 'null' });

    const exchanges = await recorder.readExchanges(FROM_MS, TO_MS);
    expect(exchanges.map(({ kind, listedSessionCount }) => [kind, listedSessionCount])).toEqual([
        ['preflight', undefined],
        ['request', undefined],
        ['request', undefined],
        ['request', undefined]
    ]);
});

it('records a request without a whole answer, one per end, and nothing of another host', async () => {
    const { recorder, session, request, answer } = await openRecordedSession();
    const requestId = request({ url: `${API}${ROOM_RENEWAL}` });
    session.emit('Network.responseReceived', { requestId, response: { protocol: 'h2', headers: {} } });
    session.emit('Network.loadingFailed', { requestId });
    session.emit('Network.loadingFailed', { requestId });
    answer({ url: 'https://other.test:1/x' });

    expect(await recorder.readExchanges(FROM_MS, TO_MS)).toMatchObject([
        { path: ROOM_RENEWAL, protocol: undefined, receivedBytes: 0, plainReceivedBytes: 0 }
    ]);
});

it('counts an exchange in the window its answer ended in', async () => {
    const { recorder, answer } = await openRecordedSession();
    vi.setSystemTime(FROM_MS - 1);
    answer({ url: `${API}/before` });
    vi.setSystemTime(TO_MS - 1);
    answer({ url: `${API}/in` });
    vi.setSystemTime(TO_MS);
    answer({ url: `${API}/after` });

    expect((await recorder.readExchanges(FROM_MS, TO_MS)).map(({ path }) => path)).toEqual(['/in']);
});
