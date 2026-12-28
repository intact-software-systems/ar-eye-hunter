import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * How far above its API port a managed process listens for replica links, unless
 * `RALLAR_BB_REPLICA_LINK_PORT_OFFSET` says otherwise.
 */
const DEFAULT_LINK_PORT_OFFSET = 100;
const NEW_KEY = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes'];

/**
 * The replica link settings of the managed API processes of one run: a private authority and one certificate for
 * the host they all run on, made with `openssl` as a deployment's scripts would, and a link port per process.
 * Answers the environment for the process on `apiPort`.
 */
export function createManagedReplicaLinkEnvironment(
    artifactDir: string,
    environment: Readonly<Record<string, string | undefined>>
): (apiPort: number) => Record<string, string> {
    const directory = join(artifactDir, 'replica-link-certificates');
    mkdirSync(directory, { recursive: true });
    const path = (name: string): string => join(directory, name);
    runOpenssl([
        'req',
        '-x509',
        ...NEW_KEY,
        '-keyout',
        path('ca.key'),
        '-out',
        path('ca.crt'),
        '-subj',
        '/CN=managed link authority',
        '-days',
        '2'
    ]);
    writeFileSync(path('host.ext'), 'subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth,clientAuth\n');
    runOpenssl(['req', ...NEW_KEY, '-keyout', path('host.key'), '-out', path('host.csr'), '-subj', '/CN=managed host']);
    runOpenssl([
        'x509',
        '-req',
        '-in',
        path('host.csr'),
        '-CA',
        path('ca.crt'),
        '-CAkey',
        path('ca.key'),
        '-CAcreateserial',
        '-out',
        path('host.crt'),
        '-days',
        '2',
        '-extfile',
        path('host.ext')
    ]);
    const offset = Number(environment['RALLAR_BB_REPLICA_LINK_PORT_OFFSET'] ?? DEFAULT_LINK_PORT_OFFSET);
    return (apiPort) => ({
        RALLAR_REPLICA_LINK_LISTEN_HOSTNAME: '127.0.0.1',
        RALLAR_REPLICA_LINK_LISTEN_PORT: String(apiPort + offset),
        RALLAR_REPLICA_LINK_ADVERTISED_ADDRESS: `wss://127.0.0.1:${apiPort + offset}`,
        RALLAR_REPLICA_LINK_CERTIFICATE_PATH: path('host.crt'),
        RALLAR_REPLICA_LINK_PRIVATE_KEY_PATH: path('host.key'),
        RALLAR_REPLICA_LINK_CA_PATH: path('ca.crt')
    });
}

function runOpenssl(args: readonly string[]): void {
    const result = Bun.spawnSync({ cmd: ['openssl', ...args], stdout: 'pipe', stderr: 'pipe' });
    if (result.exitCode !== 0) {
        throw new Error(`openssl ${args[0]} failed: ${result.stderr.toString()}`);
    }
}
