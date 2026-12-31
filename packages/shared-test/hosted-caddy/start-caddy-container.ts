import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout } from 'node:timers/promises';
import { promisify } from 'node:util';

export interface CaddyContainerInput {
    readonly caddyfile: string;
    /** Docker's arguments for how the container's ports are reached. */
    readonly network: readonly string[];
    /** The machine's own ports that Caddy opens on the host's network; none when Docker maps them. */
    readonly hostPorts: readonly number[];
}

export interface CaddyContainer {
    readonly name: string;
    stop(): Promise<void>;
}

/** The hosts' version on 2026-12-28. They install the newest of the stable channel, so theirs can be a later one. */
const CADDY_IMAGE = 'caddy:2.11.9-alpine';
/** Caddy logs it once it has opened all its ports. */
const STARTED_LOG_MESSAGE = '"serving initial configuration"';
const START_TIMEOUT_MS = 20_000;
const START_POLL_MS = 100;
const execFileAsync = promisify(execFile);

/** Resolves once this container's Caddy listens. Throws, with Caddy's log, when it does not start. */
export async function startCaddyContainer(
    { caddyfile, network, hostPorts }: CaddyContainerInput
): Promise<CaddyContainer> {
    await Promise.all(hostPorts.map(requireFreePort));
    const name = `rallar-caddy-${randomUUID()}`;
    const mount = `type=bind,src=${caddyfile},dst=/etc/caddy/Caddyfile,readonly`;
    const stop = async () => {
        await execFileAsync('docker', ['rm', '--force', name]);
    };
    try {
        await execFileAsync('docker', ['run', '--detach', '--name', name, ...network, '--mount', mount, CADDY_IMAGE]);
        await waitUntilCaddyListens(name);
    }
    catch (error) {
        await stop();
        throw error;
    }
    return { name, stop };
}

/**
 * Two Caddys on one port do not collide: each opens it for sharing, and the connections are split between them. So one that
 * an earlier run left behind would answer a part of them with its own configuration.
 */
async function requireFreePort(port: number): Promise<void> {
    const probe = createServer().listen(port);
    try {
        await once(probe, 'listening');
    }
    catch (cause) {
        throw new Error(`Port ${port} is taken, maybe by a container that an earlier run left behind (docker ps).`, {
            cause
        });
    }
    probe.close();
    await once(probe, 'close');
}

async function waitUntilCaddyListens(name: string): Promise<void> {
    const deadlineMs = Date.now() + START_TIMEOUT_MS;
    for (;;) {
        const { stdout: isRunning } = await execFileAsync('docker', [
            'inspect',
            '--format',
            '{{.State.Running}}',
            name
        ]);
        const { stdout, stderr } = await execFileAsync('docker', ['logs', name]);
        const log = stdout + stderr;
        if (isRunning.trim() !== 'true' || Date.now() >= deadlineMs) {
            throw new Error(`Caddy did not start in its container. Its log:\n${log}`);
        }
        if (log.includes(STARTED_LOG_MESSAGE)) {
            return;
        }
        await setTimeout(START_POLL_MS);
    }
}
