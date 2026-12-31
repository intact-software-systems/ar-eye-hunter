import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';

export interface CaddyContainerInput {
    readonly caddyfile: string;
    /** Docker's arguments for how the container's ports are reached. */
    readonly network: readonly string[];
}

export interface CaddyContainer {
    readonly name: string;
    stop(): Promise<void>;
}

const CADDY_IMAGE = 'caddy:2.11.9-alpine';
const execFileAsync = promisify(execFile);

/** Resolves once the container runs, which is before Caddy answers. */
export async function startCaddyContainer({ caddyfile, network }: CaddyContainerInput): Promise<CaddyContainer> {
    const name = `rallar-caddy-${randomUUID()}`;
    const mount = `type=bind,src=${caddyfile},dst=/etc/caddy/Caddyfile,readonly`;
    await execFileAsync('docker', [
        'run',
        '--detach',
        '--rm',
        '--name',
        name,
        ...network,
        '--mount',
        mount,
        CADDY_IMAGE
    ]);
    return {
        name,
        stop: async () => {
            await execFileAsync('docker', ['rm', '--force', name]);
        }
    };
}
