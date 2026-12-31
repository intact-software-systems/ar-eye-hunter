import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';

import {
    endMarkedProcesses,
    readBusyPorts,
    readMarkedProcessIds,
    spawnMarkedRun
} from '../../../../../../tests/playwright/alm/edge-reliable-rtc/joint-trial/run-processes.ts';

const MARK = `test-${process.pid}`;
/** Starts one process in its own group and one in a group of a session of its own, as a browser is, and ends itself. */
const PARENT = `
    const { spawn } = require('node:child_process');
    const wait = 'process.on("SIGTERM", () => {}); process.stdout.write("up"); setTimeout(() => {}, 60000)';
    const children = [false, true].map((detached) => spawn(process.execPath, ['-e', wait], { detached, stdio: ['ignore', 'pipe', 'ignore'] }));
    Promise.all(children.map((child) => new Promise((up) => child.stdout.once('data', up)))).then(() => process.exit(3));
`;

afterEach(async () => {
    await endMarkedProcesses(MARK, 0);
});

describe('the processes of one run', () => {
    it('are found and ended after their parent is gone, also those that ignore the polite signal, and no others', async () => {
        const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
        const run = spawnMarkedRun({ command: ['-e', PARENT], directory: process.cwd(), mark: MARK });
        await once(run, 'exit');
        expect(readMarkedProcessIds(MARK)).toHaveLength(2);

        await endMarkedProcesses(MARK, 200);

        expect(readMarkedProcessIds(MARK)).toEqual([]);
        expect(other.exitCode ?? other.signalCode).toBeNull();
        other.kill();
    });
});

describe('the ports of a run', () => {
    it('are busy while anybody listens there, on whatever address', async () => {
        const server = createServer().listen(0, '127.0.0.1');
        await once(server, 'listening');
        const address = server.address();
        const port = typeof address === 'object' ? address!.port : 0;

        expect(readBusyPorts([port])).toEqual([port]);
        server.close();
        await once(server, 'close');
        expect(readBusyPorts([port])).toEqual([]);
    });
});
