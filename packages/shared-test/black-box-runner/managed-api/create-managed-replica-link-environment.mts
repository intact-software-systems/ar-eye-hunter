import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ManagedApiServerPlan } from './with-managed-api-server-plans.mts';

/**
 * How far above its API port a managed process listens for replica links, unless
 * `RALLAR_BB_REPLICA_LINK_PORT_OFFSET` says otherwise.
 */
const DEFAULT_LINK_PORT_OFFSET = 100;
/** Makes the certificates of the hosted servers, and so the one place that says when a link's certificate starts. */
const CERTIFICATE_SCRIPT = fileURLToPath(
    new URL('../../../../scripts/hosted-rallar/controller/rallar-replica-link.sh', import.meta.url)
);
/** Certificates that end sooner are made anew, so that no run outlives the ones it starts with. */
const REUSE_VALID_SECONDS = String(24 * 60 * 60);

/**
 * The plans whose processes reach each other through PostgreSQL, each with the replica link settings it must have.
 * The process that calls this starts and stops theirs, so the certificates and keys are removed when it exits.
 */
export function configureManagedReplicaLinks(
    plans: readonly ManagedApiServerPlan[],
    artifactDir: string,
    environment: Readonly<Record<string, string | undefined>>
): readonly ManagedApiServerPlan[] {
    if (!plans.some(hasPostgresPubSub)) {
        return plans;
    }
    const toLinkEnvironment = createManagedReplicaLinkEnvironment(artifactDir, environment);
    process.once('exit', () => rmSync(toCertificateDirectory(artifactDir), { recursive: true, force: true }));
    return plans.map((plan) =>
        hasPostgresPubSub(plan) ? { ...plan, env: { ...plan.env, ...toLinkEnvironment(plan.port) } } : plan
    );
}

/**
 * The replica link settings of the managed API processes of one run, from the certificates made for `artifactDir`, now
 * when there are none: a private authority and one certificate for the host the processes all run on, made by
 * the script that makes them on the hosted servers, and a link port per process. The certificates lie in the system's
 * temporary directory and not in `artifactDir`, since a run's artifacts are uploaded and private keys must not be.
 * Answers the environment for the process on `apiPort`.
 */
export function createManagedReplicaLinkEnvironment(
    artifactDir: string,
    environment: Readonly<Record<string, string | undefined>>
): (apiPort: number) => Record<string, string> {
    const directory = toCertificateDirectory(artifactDir);
    if (!hasCurrentCertificates(directory)) {
        createCertificates(directory);
    }
    const offset = Number(environment['RALLAR_BB_REPLICA_LINK_PORT_OFFSET'] ?? DEFAULT_LINK_PORT_OFFSET);
    return (apiPort) => ({
        RALLAR_REPLICA_LINK_LISTEN_HOSTNAME: '127.0.0.1',
        RALLAR_REPLICA_LINK_LISTEN_PORT: String(apiPort + offset),
        RALLAR_REPLICA_LINK_ADVERTISED_ADDRESS: `wss://127.0.0.1:${apiPort + offset}`,
        RALLAR_REPLICA_LINK_CERTIFICATE_PATH: join(directory, 'link.crt'),
        RALLAR_REPLICA_LINK_PRIVATE_KEY_PATH: join(directory, 'link.key'),
        RALLAR_REPLICA_LINK_CA_PATH: join(directory, 'ca.crt')
    });
}

function toCertificateDirectory(artifactDir: string): string {
    const run = createHash('sha256').update(resolve(artifactDir)).digest('hex').slice(0, 16);
    return join(tmpdir(), 'rallar-managed-replica-links', run);
}

function hasPostgresPubSub(plan: ManagedApiServerPlan): boolean {
    return plan.env.RALLAR_DB_PUBSUB === 'postgres';
}

function hasCurrentCertificates(directory: string): boolean {
    const certificate = join(directory, 'link.crt');
    return existsSync(certificate) &&
        spawnSync('openssl', ['x509', '-checkend', REUSE_VALID_SECONDS, '-noout', '-in', certificate]).status === 0;
}

/**
 * Makes them beside `directory` and moves them there whole. Of two processes that start at once the first one's stand:
 * the second finds them there, removes its own and uses those, so that both present certificates of one authority.
 */
function createCertificates(directory: string): void {
    mkdirSync(dirname(directory), { recursive: true });
    const made = mkdtempSync(`${directory}-`);
    const { status, stderr, error } = spawnSync('bash', [
        '-c',
        'source "$1"; create_rallar_replica_link_authority "$2" && create_rallar_replica_link_certificate "$2"',
        'managed-replica-links',
        CERTIFICATE_SCRIPT,
        made
    ], { encoding: 'utf8' });
    if (status !== 0) {
        rmSync(made, { recursive: true, force: true });
        throw new Error(`The replica link certificates cannot be made: ${error?.message ?? stderr}`);
    }
    if (hasCurrentCertificates(directory)) {
        rmSync(made, { recursive: true, force: true });
        return;
    }
    rmSync(directory, { recursive: true, force: true });
    renameSync(made, directory);
}
