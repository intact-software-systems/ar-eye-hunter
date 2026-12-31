import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, expect, it, onTestFinished } from 'vitest';

import { startCaddyContainer, type CaddyContainerInput } from '@shared-test/hosted-caddy/start-caddy-container.ts';

const TIMEOUT_MS = 60_000;

let directory: string;
let caddyfile: string;

beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'rallar-caddy-container-'));
    caddyfile = path.join(directory, 'Caddyfile');
});

afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
});

it('refuses a port that another listener would share with it, as a Caddy left behind does', async () => {
    const other = await openSharedListener();
    const { port } = other.address() as AddressInfo;
    await writeFile(caddyfile, `{\n\tadmin off\n}\nhttp://localhost:${port} {\n\trespond ours\n}\n`);

    await expect(startAndStop({ caddyfile, network: ['--network', 'host'], hostPorts: [port] }))
        .rejects.toThrow(`Port ${port} is taken`);
    expect(other.listening).toBe(true);
    expect(await readContainersOfCaddyfile()).toBe('');
}, TIMEOUT_MS);

it('fails with the log of a Caddy that did not start, and leaves no container', async () => {
    await writeFile(caddyfile, ':80 {\n\tno_such_directive\n}\n');

    await expect(startAndStop({ caddyfile, network: [], hostPorts: [] }))
        .rejects.toThrow('unrecognized directive: no_such_directive');
    expect(await readContainersOfCaddyfile()).toBe('');
}, TIMEOUT_MS);

/** Caddy opens its ports this way, so that a second Caddy on one gets a part of its connections instead of failing. */
async function openSharedListener(): Promise<Server> {
    const server = createServer().listen({ port: 0, reusePort: true });
    onTestFinished(() => void server.close());
    await once(server, 'listening');
    return server;
}

/** Stops the container that a missing refusal starts. */
async function startAndStop(input: CaddyContainerInput): Promise<void> {
    const container = await startCaddyContainer(input);
    await container.stop();
}

async function readContainersOfCaddyfile(): Promise<string> {
    const { stdout } = await promisify(execFile)('docker', ['ps', '--all', '--quiet', '--filter', `volume=${caddyfile}`]);
    return stdout;
}
