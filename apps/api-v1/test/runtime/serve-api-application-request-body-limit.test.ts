import { expect, test } from 'bun:test';

import { IN_MEMORY_API_STARTUP_TIMEOUT_MS, startInMemoryApiProcess } from './in-memory-api-process.ts';

const LIMIT_BYTES = 1_048_576;

test('the served API reads a request body of 1 MiB and answers 413 to a longer one', async () => {
    const api = await startInMemoryApiProcess();
    const writeLogin = async (body: BodyInit) => {
        const response = await fetch(`${api.baseUrl}/api/auth/login/requests/${crypto.randomUUID()}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body
        });
        await response.text();
        return response.status;
    };
    try {
        expect({
            atTheLimit: await writeLogin(' '.repeat(LIMIT_BYTES)),
            oneByteMore: await writeLogin(' '.repeat(LIMIT_BYTES + 1)),
            longerWithoutDeclaredLength: await writeLogin(toChunkedBody(LIMIT_BYTES * 2))
        }).toEqual({ atTheLimit: 400, oneByteMore: 413, longerWithoutDeclaredLength: 413 });
    }
    finally {
        api.child.kill('SIGKILL');
    }
}, IN_MEMORY_API_STARTUP_TIMEOUT_MS);

function toChunkedBody(byteLength: number): ReadableStream<Uint8Array> {
    const chunk = new Uint8Array(65_536).fill(0x20);
    let remaining = byteLength;
    return new ReadableStream({
        pull(controller) {
            if (remaining <= 0) {
                controller.close();
                return;
            }
            controller.enqueue(chunk);
            remaining -= chunk.byteLength;
        }
    });
}
