import { execFile, spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { chown, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

import { publicOrigins } from '../../../../scripts/public-apps/public-root.ts';
import {
    createManagedReplicaLinkEnvironment
} from '../../../shared-test/black-box-runner/managed-api/create-managed-replica-link-environment.mts';
import type { AlertReceiver } from './alert-receiver.ts';

const run = promisify(execFile);
const repoRoot = path.resolve(__dirname, '../../../..');
const controllerDirectory = path.join(repoRoot, 'scripts/hosted-rallar/controller');
const POSTGRES_BINARIES = '/usr/lib/postgresql/16/bin';
const API_HOST = 'api.alerts.test';
const BLACKBOX_HOST = 'blackbox.alerts.test';

export const API_PORTS = [58_080, 58_081, 58_082] as const;
const POSTGRES_PORT = 55_432;
const HTTPS_PORT = 58_443;

export interface AlertsHost {
    readonly startApi: (port: number) => Promise<void>;
    readonly stopApi: (port: number) => Promise<void>;
    /** Stops a server from answering while it keeps its port, or lets it go on. */
    readonly setApiHanging: (port: number, isHanging: boolean) => void;
    readonly startPostgres: () => Promise<void>;
    readonly stopPostgres: () => Promise<void>;
    readonly startCaddy: (certificateDays: number) => Promise<void>;
    readonly stopCaddy: () => Promise<void>;
    /** Starts the alerts with a fault over after this many seconds. */
    readonly startAlerts: (overSeconds: number) => Promise<void>;
    readonly stopAlerts: () => Promise<void>;
    /** Records the state of the backups, as their minute job does. */
    readonly recordBackupStatus: (problems: readonly string[]) => Promise<void>;
    /** Runs a statement in the API's database as its superuser. */
    readonly runStatement: (statement: string) => Promise<void>;
    readonly databaseUrl: string;
    /** A file system of 64 MiB with room for 1,000 files, which the disk alerts watch. */
    readonly diskDir: string;
    readonly dispose: () => Promise<void>;
}

/** The API machine in one directory: the real servers and the real alerts, with the message service at the receiver. */
export async function createAlertsHost(receiver: AlertReceiver): Promise<AlertsHost> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-live-alerts-'));
    await run('chmod', ['0755', directory]);
    const at = (name: string) => path.join(directory, name);
    await mkdir(at('disk'));
    await run('mount', ['-t', 'tmpfs', '-o', 'size=64m,nr_inodes=1000', 'tmpfs', at('disk')]);
    await createPostgresCluster(at('postgres'));

    const processes = createHostProcesses(directory);
    const toLinkEnvironment = createManagedReplicaLinkEnvironment(directory, {});
    let isPostgresRunning = false;
    const stopPostgres = async () => {
        if (isPostgresRunning) {
            await runAsPostgres('pg_ctl', ['-D', at('postgres'), '-m', 'fast', '-w', 'stop']);
            isPostgresRunning = false;
        }
    };
    const databaseUrl = `postgres://rallar:alerts@127.0.0.1:${POSTGRES_PORT}/rallar_api_v1`;
    return {
        databaseUrl,
        diskDir: at('disk'),
        runStatement: async (statement) => {
            await run('psql', [databaseUrl, '-c', statement]);
        },
        startApi: (port) =>
            processes.startRestarting(
                `api-${port}`,
                ['bun', 'run', 'src/main.ts'],
                createApiOptions(port, { ...toLinkEnvironment(port), DATABASE_URL: databaseUrl })
            ),
        stopApi: (port) => processes.stop(`api-${port}`),
        setApiHanging: (port, isHanging) => processes.signal(`api-${port}`, isHanging ? 'SIGSTOP' : 'SIGCONT'),
        recordBackupStatus: (problems) => writeBackupStatus(directory, problems),
        startPostgres: async () => {
            await runAsPostgres('pg_ctl', ['-D', at('postgres'), '-l', at('postgres/server.log'), '-w', 'start']);
            isPostgresRunning = true;
        },
        stopPostgres,
        startCaddy: async (certificateDays) => {
            await writeCaddyFiles(directory, certificateDays);
            await processes.start('caddy', ['caddy', 'run', '--config', at('Caddyfile'), '--adapter', 'caddyfile'], {});
        },
        stopCaddy: () => processes.stop('caddy'),
        startAlerts: async (overSeconds) => {
            await writeBackupStatus(directory, []);
            await writeAlerts(directory, receiver.port, overSeconds);
            await run(at('alerts/rallar-alert-message.sh'), ['start']);
            await processes.start('monit', ['monit', '-I', '-c', at('alerts/monitrc')], {});
        },
        stopAlerts: () => processes.stop('monit'),
        dispose: async () => {
            await processes.stopAll();
            await stopPostgres();
            await run('umount', [at('disk')]);
            await rm(directory, { recursive: true, force: true });
        }
    };
}

interface HostProcesses {
    readonly start: (name: string, command: readonly string[], options: SpawnOptions) => Promise<ChildProcess>;
    /** As systemd does with `Restart=always` and `RestartSec=5`. */
    readonly startRestarting: (name: string, command: readonly string[], options: SpawnOptions) => Promise<void>;
    readonly signal: (name: string, signal: NodeJS.Signals) => void;
    readonly stop: (name: string) => Promise<void>;
    readonly stopAll: () => Promise<void>;
}

/** The running programs by name, each with its output in a log of the directory. */
function createHostProcesses(directory: string): HostProcesses {
    const running = new Map<string, ChildProcess>();
    const start: HostProcesses['start'] = async (name, [executable, ...args], options) => {
        const child = spawn(executable!, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
        const log = createWriteStream(path.join(directory, `${name}.log`), { flags: 'a' });
        child.stdout?.pipe(log, { end: false });
        child.stderr?.pipe(log, { end: false });
        await once(child, 'spawn');
        running.set(name, child);
        return child;
    };
    const startRestarting: HostProcesses['startRestarting'] = async (name, command, options) => {
        const child = await start(name, command, options);
        child.once('exit', async () => {
            await sleep(5_000);
            if (running.get(name) === child) {
                await startRestarting(name, command, options);
            }
        });
    };
    const stop = async (name: string) => {
        const child = running.get(name);
        running.delete(name);
        if (child !== undefined && child.exitCode === null && child.signalCode === null) {
            const exited = once(child, 'exit');
            child.kill('SIGTERM');
            await exited;
        }
    };
    return {
        start,
        startRestarting,
        signal: (name, signal) => {
            running.get(name)?.kill(signal);
        },
        stop,
        stopAll: async () => {
            await Promise.all([...running.keys()].map(stop));
        }
    };
}

function createApiOptions(port: number, environment: Readonly<Record<string, string>>): SpawnOptions {
    return {
        cwd: path.join(repoRoot, 'apps/api-v1'),
        env: {
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            PORT: String(port),
            RALLAR_API_CONFIGURATION_PROFILE: 'prod',
            CORS_ORIGINS: ['rallar-table', 'rallar-game-night', 'rallar-cards', 'rallar-party']
                .flatMap(publicOrigins).join(','),
            RALLAR_ICE_MODE: 'local',
            RALLAR_HTTP_HOSTNAME: '127.0.0.1',
            RALLAR_API_REPLICA_COUNT: String(API_PORTS.length),
            RALLAR_AUTH_CREDENTIAL_SECRET: 'x'.repeat(32),
            RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: 'synthetic-operator-token',
            RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS: 'alerts-operator',
            ...environment
        }
    };
}

async function runAsPostgres(program: string, args: readonly string[]): Promise<void> {
    await run('runuser', ['-u', 'postgres', '--', path.join(POSTGRES_BINARIES, program), ...args]);
}

async function createPostgresCluster(directory: string): Promise<void> {
    const { stdout } = await run('id', ['-u', 'postgres']);
    await mkdir(directory);
    await chown(directory, Number(stdout), Number(stdout));
    await runAsPostgres('initdb', ['-D', directory, '-A', 'trust']);
    await writeFile(
        path.join(directory, 'postgresql.conf'),
        `port = ${POSTGRES_PORT}\nlisten_addresses = '127.0.0.1'\nunix_socket_directories = '${directory}'\nmax_connections = 100\n`
    );
}

/** Creates the API's role and database in the running cluster, with every migration. */
export async function migrateApiDatabase(databaseUrl: string): Promise<void> {
    const administrator = `postgres://postgres@127.0.0.1:${POSTGRES_PORT}/postgres`;
    await run('psql', [administrator, '-c', 'create role rallar superuser login password \'alerts\'']);
    await run('psql', [administrator, '-c', 'create database rallar_api_v1 owner rallar']);
    await run('npx', ['prisma', 'migrate', 'deploy'], {
        cwd: path.join(repoRoot, 'apps/api-v1'),
        env: { ...process.env, DATABASE_URL: databaseUrl }
    });
}

async function writeCaddyFiles(directory: string, certificateDays: number): Promise<void> {
    const at = (name: string) => path.join(directory, name);
    await run('openssl', [
        ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', String(certificateDays), '-subj', `/CN=${API_HOST}`],
        ...['-addext', `subjectAltName=DNS:${API_HOST},DNS:${BLACKBOX_HOST}`, '-keyout', at('caddy.key'), '-out', at('caddy.crt')]
    ]);
    await runControllerLines('write_rallar_role_caddyfile', { RALLAR_CADDYFILE: at('Caddyfile') });
    const hostedCaddyfile = await readFile(at('Caddyfile'), 'utf8');
    const sites = hostedCaddyfile.replaceAll(/^\S+\.test \{$/gmu, `$&\n\ttls ${at('caddy.crt')} ${at('caddy.key')}`);
    await writeFile(at('Caddyfile'), `{\n\tadmin off\n\tauto_https off\n\thttps_port ${HTTPS_PORT}\n}\n${sites}`);
}

/** Runs lines after the controller's own files, with the API role and the ports of this host applied. */
async function runControllerLines(lines: string, environment: Readonly<Record<string, string>>): Promise<void> {
    await run('bash', [
        '-Eeuo',
        'pipefail',
        '-c',
        `source ./rallar-controller-role.sh
source ./rallar-alerts.sh
RALLAR_API_REPLICA_PORTS=(${API_PORTS.join(' ')})
apply_rallar_controller_role
${lines}`
    ], {
        cwd: controllerDirectory,
        env: {
            ...process.env,
            RALLAR_CONTROLLER_ROLE: 'api',
            RALLAR_API_HOST: API_HOST,
            RALLAR_BLACKBOX_HOST: BLACKBOX_HOST,
            ...environment
        }
    });
}

/** One state for the whole run, so its time lies ahead and does not get old. */
async function writeBackupStatus(directory: string, problems: readonly string[]): Promise<void> {
    await writeFile(
        path.join(directory, 'backup-status.json'),
        JSON.stringify({
            state: problems.length === 0 ? 'healthy' : 'failing',
            problems,
            checkedAt: '2099-01-01T00:00:00Z',
            newestArchivedWal: null
        })
    );
}

/** Writes the alerts of the API role with the controller's own function. */
async function writeAlerts(directory: string, receiverPort: number, overSeconds: number): Promise<void> {
    const at = (name: string) => path.join(directory, name);
    await writeFile(
        at('alerts.secrets.env'),
        `RALLAR_ALERTS_URL='json://127.0.0.1:${receiverPort}/alert'\nRALLAR_ALERTS_HEARTBEAT_URL='http://127.0.0.1:${receiverPort}/ping'\n`,
        { mode: 0o600 }
    );
    await runControllerLines('write_rallar_alerts_files "$PWD"', {
        RALLAR_ALERTS_OVER_SECONDS: String(overSeconds),
        RALLAR_ALERTS_SECRET_FILE: at('alerts.secrets.env'),
        RALLAR_ALERTS_PROGRAM_DIR: at('alerts'),
        // On the small disk, so that a full disk is one on which no message can be written.
        RALLAR_ALERTS_STATE_DIR: at('disk/alerts-state'),
        RALLAR_ALERTS_RUNTIME_DIR: directory,
        RALLAR_ALERTS_DISK_PATH: at('disk'),
        RALLAR_ALERTS_BACKUP_STATUS_FILE: at('backup-status.json'),
        RALLAR_ALERTS_HTTPS_PORT: String(HTTPS_PORT),
        RALLAR_ALERTS_POSTGRES_SOCKET_DIR: at('postgres'),
        RALLAR_ALERTS_POSTGRES_PORT: String(POSTGRES_PORT)
    });
}
