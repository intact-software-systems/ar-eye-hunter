import { expect, test } from 'bun:test';

import { readFreePort } from '@shared-test/read-free-port.ts';

import { canBindLoopback, listenPort } from './support/control-api-test-server.ts';

// Linux gives 32768 and above to outgoing connections and to binds of port 0: a port read there can be taken
// before its reader binds it.
const EPHEMERAL_PORT_FLOOR = 32_768;
const PRIVILEGED_PORT_CEILING = 1_024;
const SAMPLED_PORTS = 128;
// A listener here leaves 127.0.0.1 free, so only a probe of every address finds it. Linux has all of 127.0.0.0/8.
const OTHER_LOOPBACK_HOST = process.platform === 'linux' ? '127.0.0.2' : '127.0.0.1';

test('free ports avoid the ephemeral range and ports already bound', async () => {
    if (!(await canBindLoopback())) {
        return;
    }

    const held: ReturnType<typeof listenPort>[] = [];
    try {
        for (let sample = 0; sample < SAMPLED_PORTS; sample += 1) {
            const port = readFreePort();
            expect(port).toBeGreaterThanOrEqual(PRIVILEGED_PORT_CEILING);
            expect(port).toBeLessThan(EPHEMERAL_PORT_FLOOR);
            held.push(listenPort('0.0.0.0', port));
        }
        const nextPort = readFreePort() + 1;
        held.push(listenPort(OTHER_LOOPBACK_HOST, nextPort));
        expect(readFreePort()).not.toBe(nextPort);
    }
    finally {
        for (const listener of held) {
            listener.stop();
        }
    }
});

test('no free port is read twice, by one test worker or by two', async () => {
    if (!(await canBindLoopback())) {
        return;
    }

    const drawn = (await Promise.all(['1', '2'].map(readPortsAsWorker))).flat();

    expect(drawn).toHaveLength(2 * SAMPLED_PORTS);
    expect(new Set(drawn).size).toBe(drawn.length);
});

/** The ports a test worker with this id reads when it binds none of them. */
async function readPortsAsWorker(workerId: string): Promise<number[]> {
    const child = Bun.spawn({
        cmd: [
            process.execPath,
            '-e',
            `import { readFreePort } from '@shared-test/read-free-port.ts';
            console.log(JSON.stringify(Array.from({ length: ${SAMPLED_PORTS} }, () => readFreePort())));`
        ],
        cwd: import.meta.dir,
        env: { ...process.env, BUN_TEST_WORKER_ID: workerId },
        stdout: 'pipe'
    });
    return JSON.parse(await new Response(child.stdout).text()) as number[];
}
