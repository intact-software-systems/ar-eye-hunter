import { expect, test } from 'bun:test';

import { canBindLoopback, startControlServer } from './support/control-api-test-server.ts';

// Every 127.x.x.x address reaches a server on all interfaces, and only its own address reaches one bound to 127.0.0.1.
test('RALLAR_HTTP_HOSTNAME binds the control server to the address a fronting proxy reaches', async () => {
    expect(await canBindLoopback()).toBe(true);
    const server = await startControlServer({ RALLAR_HTTP_HOSTNAME: '127.0.0.1' });
    try {
        const { port } = new URL(server.baseUrl);

        expect((await fetch(`http://127.0.0.1:${port}/health`)).status).toBe(200);
        await expect(fetch(`http://127.0.0.2:${port}/health`)).rejects.toThrow();
    }
    finally {
        await server.stop();
    }
});
