import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import type { ManagedApiServerPlan } from './with-managed-api-server-plans.mts';

/**
 * How far above its API port a managed process listens for replica links, unless
 * `RALLAR_BB_REPLICA_LINK_PORT_OFFSET` says otherwise.
 */
const DEFAULT_LINK_PORT_OFFSET = 100;
const NEW_KEY = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes'];
const VALID_DAYS = '2';
/** Certificates that end sooner are made anew, so that no run outlives the ones it starts with. */
const REUSE_VALID_SECONDS = String(24 * 60 * 60);

/** The plans whose processes reach each other through PostgreSQL, each with the replica link settings it must have. */
export function configureManagedReplicaLinks(
    plans: readonly ManagedApiServerPlan[],
    artifactDir: string,
    environment: Readonly<Record<string, string | undefined>>
): readonly ManagedApiServerPlan[] {
    if (!plans.some(hasPostgresPubSub)) {
        return plans;
    }
    const toLinkEnvironment = createManagedReplicaLinkEnvironment(artifactDir, environment);
    return plans.map((plan) =>
        hasPostgresPubSub(plan) ? { ...plan, env: { ...plan.env, ...toLinkEnvironment(plan.port) } } : plan
    );
}

/**
 * The replica link settings of the managed API processes of one run, from the certificates made for `artifactDir`, now
 * when there are none: a private authority and one certificate for the host the processes all run on, made with
 * `openssl` as a deployment's scripts would, and a link port per process. The certificates lie in the system's
 * temporary directory and not in `artifactDir`, since a run's artifacts are uploaded and private keys must not be.
 * Answers the environment for the process on `apiPort`.
 */
export function createManagedReplicaLinkEnvironment(
    artifactDir: string,
    environment: Readonly<Record<string, string | undefined>>
): (apiPort: number) => Record<string, string> {
    const run = createHash('sha256').update(resolve(artifactDir)).digest('hex').slice(0, 16);
    const directory = join(tmpdir(), 'rallar-managed-replica-links', run);
    if (!hasCurrentCertificates(directory)) {
        createCertificates(directory);
    }
    const offset = Number(environment['RALLAR_BB_REPLICA_LINK_PORT_OFFSET'] ?? DEFAULT_LINK_PORT_OFFSET);
    return (apiPort) => ({
        RALLAR_REPLICA_LINK_LISTEN_HOSTNAME: '127.0.0.1',
        RALLAR_REPLICA_LINK_LISTEN_PORT: String(apiPort + offset),
        RALLAR_REPLICA_LINK_ADVERTISED_ADDRESS: `wss://127.0.0.1:${apiPort + offset}`,
        RALLAR_REPLICA_LINK_CERTIFICATE_PATH: join(directory, 'host.crt'),
        RALLAR_REPLICA_LINK_PRIVATE_KEY_PATH: join(directory, 'host.key'),
        RALLAR_REPLICA_LINK_CA_PATH: join(directory, 'ca.crt')
    });
}

function hasPostgresPubSub(plan: ManagedApiServerPlan): boolean {
    return plan.env.RALLAR_DB_PUBSUB === 'postgres';
}

function hasCurrentCertificates(directory: string): boolean {
    const certificate = join(directory, 'host.crt');
    return existsSync(certificate) &&
        runOpenssl(['x509', '-checkend', REUSE_VALID_SECONDS, '-noout', '-in', certificate]).exitCode === 0;
}

/**
 * Makes them beside `directory` and moves them there whole. Of two processes that start at once the first one's stand:
 * the second finds them there, removes its own and uses those, so that both present certificates of one authority.
 */
function createCertificates(directory: string): void {
    mkdirSync(dirname(directory), { recursive: true });
    const made = mkdtempSync(`${directory}-`);
    const path = (name: string): string => join(made, name);
    requireOpenssl([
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
        VALID_DAYS
    ]);
    writeFileSync(path('host.ext'), 'subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth,clientAuth\n');
    requireOpenssl([
        'req',
        ...NEW_KEY,
        '-keyout',
        path('host.key'),
        '-out',
        path('host.csr'),
        '-subj',
        '/CN=managed host'
    ]);
    requireOpenssl([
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
        VALID_DAYS,
        '-extfile',
        path('host.ext')
    ]);
    if (hasCurrentCertificates(directory)) {
        rmSync(made, { recursive: true, force: true });
        return;
    }
    rmSync(directory, { recursive: true, force: true });
    renameSync(made, directory);
}

function requireOpenssl(args: readonly string[]): void {
    const { exitCode, stderr } = runOpenssl(args);
    if (exitCode !== 0) {
        throw new Error(`openssl ${args[0]} failed: ${stderr}`);
    }
}

function runOpenssl(args: readonly string[]): { readonly exitCode: number | null; readonly stderr: string; } {
    const { status, stderr, error } = spawnSync('openssl', args, { encoding: 'utf8' });
    return { exitCode: status, stderr: error?.message ?? stderr };
}
