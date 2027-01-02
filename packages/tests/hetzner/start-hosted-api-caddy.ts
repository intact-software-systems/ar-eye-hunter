import { execFile } from 'node:child_process';
import { appendFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { startCaddyContainer } from '@shared-test/hosted-caddy/start-caddy-container.ts';
import { writeHostedApiCaddyfile } from '@shared-test/hosted-caddy/write-hosted-api-caddyfile.ts';

const apiReplicaPorts = [8080, 8081, 8082];

export interface HostedApiCaddy {
    /** The port of this machine that the API's site answers on, without TLS. */
    readonly port: number;
    stop(): Promise<void>;
}

/** The api role's own Caddyfile in the real Caddy. Its replicas' ports are a second site, which the given directives answer. */
export async function startHostedApiCaddy(replicaDirectives: readonly string[]): Promise<HostedApiCaddy> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-hosted-api-'));
    try {
        const caddyfile = path.join(directory, 'Caddyfile');
        // Without a host name Caddy serves the API without TLS.
        await writeHostedApiCaddyfile({ destination: caddyfile, apiHost: ':80', apiReplicaPorts });
        const replicaAddresses = apiReplicaPorts.map((replicaPort) => `:${replicaPort}`).join(', ');
        await appendFile(caddyfile, `\n${replicaAddresses} {\n\t${replicaDirectives.join('\n\t')}\n}\n`);
        const container = await startCaddyContainer({ caddyfile, network: ['--publish', '127.0.0.1::80'], hostPorts: [] });
        const { stdout } = await promisify(execFile)('docker', ['port', container.name, '80/tcp']);
        return { port: Number(stdout.trim().split(':').at(-1)), stop: container.stop };
    }
    finally {
        await rm(directory, { recursive: true, force: true });
    }
}
