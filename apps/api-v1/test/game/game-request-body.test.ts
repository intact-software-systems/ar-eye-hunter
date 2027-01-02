import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { request as openRequest } from 'node:http';

import {
    createTemporaryGameGuest,
    startTemporaryGameProcess,
    type TemporaryGameGuest,
    type TemporaryGameProcess
} from './temporary-game-process.ts';

interface GameAnswer {
    readonly status: number;
    readonly body: ApiJsonValue;
}

const START_TIMEOUT_MS = 60_000;
const TOO_LONG: GameAnswer = { status: 413, body: { error: 'Request too long.' } };

/** What a guest who holds a seat but has no page open gets once the body itself is accepted. */
const NOT_PRESENT: GameAnswer = { status: 403, body: { error: 'Game access has ended.' } };

const LIMIT_BYTES = 16_384;
const INVALID_TURN: GameAnswer = { status: 400, body: { error: 'Invalid turn' } };

let game: TemporaryGameProcess;
let guest: TemporaryGameGuest;

beforeAll(async () => {
    game = await startTemporaryGameProcess();
    guest = await createTemporaryGameGuest(game.baseUrl);
}, START_TIMEOUT_MS);

afterAll(() => {
    game?.child.kill('SIGKILL');
});

describe('the body of a turn', () => {
    for (const encoding of ['a declared length', 'chunks'] as const) {
        const submit = async (text: string): Promise<GameAnswer> => {
            const response = await fetch(toRequestUrl(), {
                method: 'POST',
                headers: { ...guest.headers, 'content-type': 'application/json' },
                body: encoding === 'chunks' ? toChunkedBody(text) : text
            });
            return toGameAnswer(response.status, await response.text());
        };

        test(`with ${encoding} reaches the game`, async () => {
            expect(await submit(JSON.stringify({ action: { kind: 'start' }, revision: 0 }))).toEqual(NOT_PRESENT);
        });

        test(`with ${encoding} may hold ${LIMIT_BYTES} bytes and no more`, async () => {
            expect(await submit('{}'.padEnd(LIMIT_BYTES))).toEqual(INVALID_TURN);
            expect(await submit('{}'.padEnd(LIMIT_BYTES + 1))).toEqual(TOO_LONG);
        });
    }

    test('is answered at the limit while more of it may follow', async () => {
        expect(await submitUnfinishedBody(toRequestUrl(), LIMIT_BYTES + 1)).toEqual(TOO_LONG);
    });
});

/** `Blob.stream()` would not do: Bun declares its length. */
function toChunkedBody(text: string): ReadableStream<Uint8Array> {
    return new ReadableStream({
        pull(controller) {
            controller.enqueue(new TextEncoder().encode(text));
            controller.close();
        }
    });
}

function toRequestUrl(): string {
    return game.baseUrl + guest.gamePath + '/requests/' + crypto.randomUUID();
}

function toGameAnswer(status: number, text: string): GameAnswer {
    return { status, body: text.startsWith('{') ? JSON.parse(text) : text };
}

/** Sends a chunked body without its end, and resolves with the answer that arrives all the same. */
function submitUnfinishedBody(url: string, byteLength: number): Promise<GameAnswer> {
    return new Promise((resolve, reject) => {
        const outgoing = openRequest(url, { method: 'POST', headers: { ...guest.headers, 'transfer-encoding': 'chunked' } });
        outgoing.on('error', reject);
        outgoing.on('response', async (response) => {
            const chunks = await Array.fromAsync(response);
            resolve(toGameAnswer(response.statusCode ?? 0, Buffer.concat(chunks).toString()));
            outgoing.destroy();
        });
        outgoing.write(' '.repeat(byteLength));
    });
}
