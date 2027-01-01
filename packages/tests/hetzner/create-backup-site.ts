import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

export interface CommandOutcome {
    readonly exitCode: number;
    /** Standard output and standard error together. */
    readonly output: string;
}

export interface BackupStatus {
    readonly state: 'healthy' | 'failing' | 'not-configured';
    readonly problems: readonly string[];
    readonly checkedAt: string;
    readonly newestBackup: Readonly<{ label: string; completedAt: string; repositoryBytes: number; }> | null;
    readonly newestArchivedWal: Readonly<{ name: string; archivedAt: string; }> | null;
    readonly waitingWal: Readonly<{ bytes: number; limitBytes: number; }> | null;
    readonly damagedWal: readonly string[];
    readonly newestVerification: Readonly<{ completedAt: string; result: 'passed' | 'failed'; damagedBackups: readonly string[]; }> | null;
}

/** An Ubuntu 24.04 server with systemd and its own PostgreSQL, in a container. */
export interface ServerMachine {
    readonly run: (script: string) => Promise<CommandOutcome>;
    /** Runs a script that has to succeed. */
    readonly expectRun: (script: string) => Promise<string>;
    readonly query: (sql: string) => Promise<string>;
    readonly writeBackupSettings: (changes: Readonly<Record<string, string>>) => Promise<void>;
    /** Does what a deploy and a rollout do for the backups, while no server runs. */
    readonly applyBackupSettings: () => Promise<string>;
    readonly restore: (options: string) => Promise<CommandOutcome>;
    readonly readStatus: () => Promise<BackupStatus>;
    /** Records the status now, without waiting for the minute. */
    readonly recordStatus: () => Promise<BackupStatus>;
    /** Runs the backup job now, without waiting for the quarter of an hour. */
    readonly runBackupJob: () => Promise<CommandOutcome>;
    /** Ends the machine at once, with its disk. */
    readonly lose: () => Promise<void>;
}

export interface BackupStorage {
    readonly run: (script: string) => Promise<string>;
    readonly disconnect: () => Promise<void>;
    readonly connect: () => Promise<void>;
}

export interface BackupSite {
    readonly storage: BackupStorage;
    readonly startMachine: (role: 'api' | 'games') => Promise<ServerMachine>;
    readonly remove: () => Promise<void>;
}

interface MachineInput {
    readonly name: string;
    readonly role: 'api' | 'games';
    readonly network: string;
    readonly directory: string;
}

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(__dirname, '../../..');
// An S3 server that checks TLS, the region and the signature of each request.
const STORAGE_IMAGE = 'versity/versitygw:v1.12.0@sha256:6c597c8e9f7aa4ea25ebc1c414349949d1b385a08eac84705e1ec2a876bb8158';
const STORAGE_HOST = 's3.backup.test';
const STORAGE_REGION = 'test-region';
const ACCESS_KEY = 'test-access-key-id';
const SECRET_KEY = 'synthetic-secret-key';
const BUCKET = 'backups';
const MACHINE_IMAGE = 'rallar-database-backup-machine';
// Much longer than any command of a machine takes, and short enough to tell where it stands before the test itself ends.
const COMMAND_LIMIT_MS = 300_000;
const DESCRIBE_LIMIT_MS = 30_000;
// The exit code that timeout(1) gives a command it ends.
const CUT_OFF_EXIT_CODE = 124;
// What systemd waits for, the processes that wait, and what PostgreSQL and the units wrote last.
const DESCRIBE_MACHINE = `date -u; systemctl list-jobs --no-pager; systemctl show -p ActiveState,SubState,ControlPID,MainPID,Job postgresql@16-main
    ps axf -o pid,stat,etimes,wchan:20,args; tail -n 5 /restore.log; tail -n 30 /var/log/postgresql/*.log; journalctl -n 60 --no-pager`;

export async function buildBackupMachineImage(): Promise<void> {
    await docker(['build', '--quiet', '--tag', MACHINE_IMAGE, '--network', 'host', path.join(__dirname, 'backup-machine')]);
}

/** Storage and machines on a network of their own. */
export async function createBackupSite(): Promise<BackupSite> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-database-backup-'));
    const network = path.basename(directory).toLowerCase();
    const storageName = `${network}-storage`;
    const containers = [storageName];

    await writeStorageCertificate(directory);
    await docker(['network', 'create', network]);
    await docker([
        ...['run', '--detach', '--name', storageName, '--network', network, '--network-alias', STORAGE_HOST],
        ...['--volume', `${directory}:/tls:ro`, STORAGE_IMAGE, '--access', ACCESS_KEY, '--secret', SECRET_KEY],
        ...['--region', STORAGE_REGION, '--port', ':443', '--cert', '/tls/server.crt', '--key', '/tls/server.key', 'posix', '/tmp']
    ]);
    await docker(['exec', storageName, 'mkdir', `/tmp/${BUCKET}`]);

    return {
        storage: {
            run: (script) => docker(['exec', storageName, 'sh', '-c', script]),
            disconnect: async () => void await docker(['network', 'disconnect', network, storageName]),
            connect: async () => void await docker(['network', 'connect', '--alias', STORAGE_HOST, network, storageName])
        },
        startMachine: async (role) => {
            const name = `${network}-machine-${containers.length}`;
            containers.push(name);
            return await startMachine({ name, role, network, directory });
        },
        remove: async () => {
            await runCommand('docker', ['rm', '--force', '--volumes', ...containers]);
            await runCommand('docker', ['network', 'rm', network]);
            await rm(directory, { recursive: true, force: true });
        }
    };
}

async function startMachine({ name, role, network, directory }: MachineInput): Promise<ServerMachine> {
    await docker([
        ...['run', '--detach', '--name', name, '--network', network, '--privileged', '--cgroupns', 'private'],
        ...['--tmpfs', '/run', '--tmpfs', '/tmp', '--volume', `${repoRoot}/scripts/hosted-rallar/controller:/controller:ro`, MACHINE_IMAGE]
    ]);
    const run = (script: string) => runInMachine(name, role, script);
    const expectRun = async (script: string) => {
        const outcome = await run(script);
        if (outcome.exitCode !== 0) {
            throw new Error(`${script}\nended with ${outcome.exitCode}:\n${outcome.output}`);
        }
        return outcome.output.trim();
    };
    const readStatus = async () => JSON.parse(await expectRun('cat /var/lib/rallar-database-backup/status.json')) as BackupStatus;

    await docker(['cp', path.join(directory, 'authority.crt'), `${name}:/usr/local/share/ca-certificates/authority.crt`]);
    // On a machine whose network does not reach the PostgreSQL package archive, name a pgBackRest that is already built.
    if (process.env.RALLAR_TEST_PGBACKREST) {
        await copyFile(process.env.RALLAR_TEST_PGBACKREST, path.join(directory, 'pgbackrest'));
        await docker(['cp', path.join(directory, 'pgbackrest'), `${name}:/usr/bin/pgbackrest`]);
    }
    // systemd clears /tmp while it starts, so nothing else may run before that.
    await expectRun('for i in {1..60}; do pg_isready -q && break; sleep 1; done; pg_isready -q && update-ca-certificates >/dev/null');

    return {
        run,
        expectRun,
        query: (sql) => expectRun(`cd / && runuser -u postgres -- psql -Atq -v ON_ERROR_STOP=1 -d rallar_api_v1 -c "${sql}"`),
        writeBackupSettings: async (changes) => {
            const settings = { ...BACKUP_SETTINGS, ...changes };
            const lines = Object.entries(settings).map(([key, value]) => `${key}=${value}`).join('\n');
            await expectRun(`install -d -m 0700 /etc/rallar && printf '%s\\n' '${lines}' >/etc/rallar/database-backup.env`);
        },
        applyBackupSettings: () =>
            expectRun('source /controller/database-backup/configure-database-backup.sh; prepare_rallar_database_backup; apply_rallar_database_backup'),
        restore: (options) => run(`/controller/23-restore-database.sh ${options} 2>&1`),
        readStatus,
        recordStatus: async () => {
            await expectRun('systemctl start rallar-database-backup-status.service');
            return await readStatus();
        },
        runBackupJob: () => run('systemctl start rallar-database-backup.service || { journalctl -u rallar-database-backup -n 20 --no-pager; exit 1; }'),
        lose: async () => void await docker(['rm', '--force', '--volumes', name])
    };
}

/** A command that does not end fails with the state of the machine, so that the log of the test names what it waited for. */
async function runInMachine(name: string, role: string, script: string): Promise<CommandOutcome> {
    const command = ['exec', '--env', `RALLAR_CONTROLLER_ROLE=${role}`, name, 'bash', '-Eeuo', 'pipefail', '-c', script];
    const outcome = await runCommand('docker', command, COMMAND_LIMIT_MS);
    if (outcome.exitCode === CUT_OFF_EXIT_CODE) {
        const state = await runCommand('docker', ['exec', name, 'bash', '-c', `{ ${DESCRIBE_MACHINE}; } 2>&1`], DESCRIBE_LIMIT_MS);
        throw new Error(`${script}\ndid not end within ${COMMAND_LIMIT_MS / 1000} s:\n${outcome.output}\nThe machine then:\n${state.output}`);
    }
    return outcome;
}

const BACKUP_SETTINGS = {
    RALLAR_BACKUP_S3_ENDPOINT: STORAGE_HOST,
    RALLAR_BACKUP_S3_REGION: STORAGE_REGION,
    RALLAR_BACKUP_S3_BUCKET: BUCKET,
    RALLAR_BACKUP_S3_ACCESS_KEY: ACCESS_KEY,
    RALLAR_BACKUP_S3_SECRET_KEY: SECRET_KEY,
    RALLAR_BACKUP_ENCRYPTION_KEY: 'synthetic-encryption-key-of-a-test-machine'
};

async function writeStorageCertificate(directory: string): Promise<void> {
    const at = (name: string) => path.join(directory, name);
    const key = ['-newkey', 'rsa:2048', '-nodes'];
    await writeFile(at('names'), `subjectAltName=DNS:${STORAGE_HOST}\n`);
    await openssl(['req', '-x509', ...key, '-days', '2', '-subj', '/CN=Test authority', '-keyout', at('authority.key'), '-out', at('authority.crt')]);
    await openssl(['req', ...key, '-subj', `/CN=${STORAGE_HOST}`, '-keyout', at('server.key'), '-out', at('server.csr')]);
    await openssl([
        ...['x509', '-req', '-in', at('server.csr'), '-CA', at('authority.crt'), '-CAkey', at('authority.key'), '-CAcreateserial'],
        ...['-days', '2', '-extfile', at('names'), '-out', at('server.crt')]
    ]);
}

async function openssl(args: readonly string[]): Promise<void> {
    await execFileAsync('openssl', [...args]);
}

async function docker(args: readonly string[]): Promise<string> {
    const { stdout } = await execFileAsync('docker', [...args], { maxBuffer: 16 * 1024 * 1024 });
    return stdout.trim();
}

/** Runs a command in the repository's own folder, whatever its exit code. Without a limit it may take as long as it likes. */
export async function runCommand(command: string, args: readonly string[], limitMs = 0): Promise<CommandOutcome> {
    const options = { cwd: repoRoot, maxBuffer: 16 * 1024 * 1024, timeout: limitMs, killSignal: 'SIGKILL' } as const;
    return await new Promise((resolve) => {
        execFile(command, [...args], options, (error, stdout, stderr) => {
            const failedExitCode = typeof error?.code === 'number' ? error.code : 1;
            const exitCode = error === null ? 0 : error.signal === options.killSignal ? CUT_OFF_EXIT_CODE : failedExitCode;
            resolve({ exitCode, output: `${stdout}${stderr}` });
        });
    });
}
