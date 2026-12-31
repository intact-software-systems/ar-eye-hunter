import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

export interface HostedApiCaddyfileInput {
    readonly destination: string;
    /** The site address the API is served at, as a Caddyfile states it. */
    readonly apiHost: string;
    readonly apiReplicaPorts: readonly number[];
}

const REPOSITORY = path.resolve(import.meta.dirname, '../../..');

/**
 * Writes the api role's Caddyfile with the rollout's own function, so that a test or a measurement meets the hosted rules
 * and no copy of them. Only the hosts and the replicas' ports differ. The stand-in keeps the function from formatting the
 * file with a Caddy that need not be installed.
 */
export async function writeHostedApiCaddyfile(
    { destination, apiHost, apiReplicaPorts }: HostedApiCaddyfileInput
): Promise<void> {
    const script = `source scripts/hosted-rallar/controller/rallar-controller-role.sh
caddy() { :; }
RALLAR_API_REPLICA_PORTS=(${apiReplicaPorts.join(' ')})
apply_rallar_controller_role
write_rallar_role_caddyfile`;
    await promisify(execFile)('bash', ['-c', script], {
        cwd: REPOSITORY,
        env: {
            PATH: process.env.PATH,
            RALLAR_CADDYFILE: destination,
            RALLAR_CONTROLLER_ROLE: 'api',
            RALLAR_API_HOST: apiHost,
            RALLAR_BLACKBOX_HOST: 'http://spa.example.test'
        }
    });
}
