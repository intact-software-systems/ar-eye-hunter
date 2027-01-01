import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestContext } from 'vitest';

import { runOwnedTestProcess, type OwnedTestProcessOutcome } from './owned-test-process.ts';
import { writeInstallWithoutOwners } from './write-install-without-owners.ts';

const controllerDirectory = path.resolve(__dirname, '../../../scripts/hosted-rallar/controller');

export const API_ENVIRONMENT = `DATABASE_URL=postgres://rallar:${'a'.repeat(64)}@127.0.0.1:5432/rallar_api_v1
RALLAR_AUTH_CREDENTIAL_SECRET=${'x'.repeat(32)}
RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET=stable-operator-token
RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS=operations-admin
CORS_ORIGINS=https://old.example.test
RALLAR_UNKNOWN=dropped
`;
export const CONTROL_ENVIRONMENT = `PORT=5180
RALLAR_BLACK_BOX_ADMIN_TOKEN=stable-admin-token
RALLAR_BLACK_BOX_ALLOWED_ORIGINS=https://old.example.test
`;

const APPS_BY_SERVICE = {
    api: {
        'rallar-api-v1.service': 'api-v1',
        'rallar-api-v1-2.service': 'api-v1',
        'rallar-api-v1-3.service': 'api-v1'
    },
    games: {
        'rallar-ar-eye-hunter-server-v1.service': 'ar-eye-hunter-server-v1',
        'rallar-relic-hunter-server-v1.service': 'relic-hunter-server-v1'
    },
    control: {
        'rallar-black-box-control.service': 'rallar-black-box-control-server'
    }
} as const;

export type ControllerRole = keyof typeof APPS_BY_SERVICE;

export interface ControllerRun {
    /** What the new build answers when it is asked about its configuration. */
    readonly check: 'accepts' | 'refuses' | 'refuses-the-first';
    /** What the build answers when it is asked whether a migration waits. */
    readonly migrations: 'may-wait' | 'none-waits';
    /** What the run's npm ci does. A killed one takes the whole run with it. */
    readonly install: 'succeeds' | 'fails' | 'is-killed';
    readonly environment: Readonly<Record<string, string>>;
}

export interface ControllerHost {
    /** The host's one clone, which the servers ran from before each build had a folder. */
    readonly cloneDir: string;
    /** The repository that the clone fetches from, with the newest commit checked out. */
    readonly sourceDir: string;
    /** Where the controller lock and the notes of the completed API rollouts are. */
    readonly lockDir: string;
    readonly buildsDir: string;
    readonly unitDir: string;
    readonly authorityDir: string;
    readonly linkDir: string;
    readonly apiEnvironmentFile: string;
    readonly relicEnvironmentFile: string;
    readonly arEyeEnvironmentFile: string;
    readonly controlEnvironmentFile: string;
    /** Where the control server stores its runs. */
    readonly controlStateDir: string;
    /** A copy of the environment file the last check was given. */
    readonly checkedEnvironmentFile: string;
    readonly temporaryDir: string;
    /** The host's processes, as /proc shows them. */
    readonly processDir: string;
    /** Lists a process that works in the folder. */
    readonly addProcess: (id: number, workDir: string) => Promise<void>;
    /** Merges a build with this name; a build without the check is one from before the servers could be asked. */
    readonly merge: (name: string, hasCheck: boolean) => Promise<string>;
    /** Writes a file that the next merge brings. */
    readonly writeSource: (file: string, text: string) => Promise<void>;
    /** Ends what an intercepted command waits for in the temporary folder. */
    readonly removeTemporaryFile: (name: string) => Promise<void>;
    readonly restart: (check: ControllerRun['check']) => Promise<OwnedTestProcessOutcome>;
    readonly rollOut: (run: ControllerRun) => Promise<OwnedTestProcessOutcome>;
    /** What the workflow "Undo API Update" starts on the server. */
    readonly undo: (action: 'undo' | 'release the hold', run: ControllerRun) => Promise<OwnedTestProcessOutcome>;
    /** Starts the headless workers of this host, as a workflow does after a rollout, or as another role by mistake. */
    /** The worker's environment file, and the files beside it. */
    readonly readWorkerEnvironment: () => Promise<Readonly<Record<string, string>>>;
    readonly refuseRunTokens: () => Promise<void>;
    readonly startWorkers: (asRole?: ControllerRole) => Promise<OwnedTestProcessOutcome>;
    /** The commands of the last run that reach outside the script, in order. */
    readonly readCommands: () => Promise<readonly string[]>;
    /** Puts bash lines in front of a command: they may end the call, or leave it to the command itself. */
    readonly interceptCommand: (command: string, lines: string) => Promise<void>;
    /**
     * The build each unit file would start at this moment, as after a reboot: `cannot start` without that build's own
     * packages, `stays stopped` while its store failure file is there.
     */
    readonly readStartableBuilds: () => Promise<Readonly<Record<string, string>>>;
    /** The same as it was while the last npm ci ran. */
    readonly readStartableBuildsDuringInstall: () => Promise<Readonly<Record<string, string>>>;
    /** The same as it was at the start of each migration of the last run, with the folder the migration ran in. */
    readonly readMigrations: () => Promise<readonly HostMigration[]>;
    /** The folder the role's units name. */
    readonly readRunningBuildDir: () => Promise<string>;
    readonly git: (args: readonly string[]) => Promise<string>;
}

export interface HostMigration {
    readonly directory: string;
    readonly startable: Readonly<Record<string, string>>;
}

export const GOOD_RUN: ControllerRun = { check: 'accepts', migrations: 'may-wait', install: 'succeeds', environment: {} };

/**
 * A host of one role in one directory, on which a build named `first` runs from the clone. The whole script runs with
 * real git; every path it writes, cleans or removes is inside the directory, and the commands that reach the system
 * are recorded instead of run.
 */
export async function createControllerHost(context: TestContext, role: ControllerRole): Promise<ControllerHost> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-controller-host-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const at = (name: string) => path.join(directory, name);
    const directories = ['bin', 'units', 'env', 'opt', 'tmp', 'artifacts', 'control', 'npm-cache', 'npm-logs', 'playwright/active', 'source', 'processes'];
    for (const name of directories) {
        await mkdir(at(name), { recursive: true });
    }
    for (const [name, storeName] of [['relic', 'relic_hunter_v1'], ['ar-eye', 'ar_eye_hunter_v1']]) {
        await writeFile(
            at(`env/${name}.env`),
            `DATABASE_URL=postgres://${storeName}:${'a'.repeat(64)}@127.0.0.1:5432/${storeName}\nCORS_ORIGINS=https://old.example.test\n`
        );
    }
    await writeFile(at('env/api.env'), API_ENVIRONMENT);
    if (role === 'control') {
        await writeFile(at('env/control.env'), CONTROL_ENVIRONMENT);
    }
    await writeFile(at('.gitconfig'), `[safe]\n\tdirectory = ${at('source/.git')}\n`);
    await writeCommandPorts(directory);
    const addProcess = async (id: number, workDir: string) => {
        await mkdir(at(`processes/${id}`));
        await symlink(workDir, at(`processes/${id}/cwd`));
    };
    await addProcess(1, '/');

    const git = async (args: readonly string[]) => {
        const result = await runOwnedTestProcess(context, {
            executable: 'git',
            args: ['-c', 'user.name=Test User', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args],
            options: { env: { PATH: process.env.PATH } }
        });
        return result.stdout.trim();
    };
    const merge = async (name: string, hasCheck: boolean) => {
        await writeBuildSource(at('source'), name, hasCheck);
        await git(['-C', at('source'), 'add', '--all']);
        await git(['-C', at('source'), 'commit', '--quiet', '-m', name]);
        return await git(['-C', at('source'), 'rev-parse', 'HEAD']);
    };
    await git(['init', '--quiet', '--initial-branch=main', at('source')]);
    await merge('first', true);
    await git(['clone', '--quiet', at('source'), at('opt/ar-eye-hunter')]);
    await mkdir(at('opt/ar-eye-hunter/node_modules'));
    await writeFile(at('opt/ar-eye-hunter/node_modules/installed'), 'first\n');
    for (const [service, app] of Object.entries(APPS_BY_SERVICE[role])) {
        await writeFile(at(`units/${service}`), `[Service]\nWorkingDirectory=${at('opt/ar-eye-hunter')}/apps/${app}\n`);
    }

    const environment = {
        PATH: `${at('bin')}:${process.env.PATH}`,
        HOME: directory,
        // The clone and the builds belong to another user on a host, and git refuses those unless it is told.
        GIT_TEST_ASSUME_DIFFERENT_OWNER: '1',
        TMPDIR: at('tmp'),
        RALLAR_CONTROLLER_ROLE: role,
        RALLAR_API_CORS_ORIGINS: 'https://new.example.test',
        RALLAR_BUN_SELF_TEST_VERSION: '1.4.4',
        RALLAR_CONTROLLER_LOCK_ROOT: at('lock'),
        RALLAR_CHECKOUT_DIR: at('opt/ar-eye-hunter'),
        RALLAR_BUILDS_DIR: at('opt/releases'),
        RALLAR_SYSTEMD_UNIT_DIR: at('units'),
        RALLAR_PROCESS_DIR: at('processes'),
        RALLAR_API_ENV_FILE: at('env/api.env'),
        RALLAR_CONTROL_ENV_FILE: at('env/control.env'),
        RALLAR_BLACK_BOX_SPA_ENV_FILE: at('env/spa.env'),
        RALLAR_RELIC_ENV_FILE: at('env/relic.env'),
        RALLAR_AR_EYE_ENV_FILE: at('env/ar-eye.env'),
        RALLAR_API_STORE_FAILURE_FILE: at('env/api.store-failure'),
        RALLAR_RELIC_STORE_FAILURE_FILE: at('env/relic.store-failure'),
        RALLAR_AR_EYE_STORE_FAILURE_FILE: at('env/ar-eye.store-failure'),
        RALLAR_API_SECRET_FILE: at('env/api.secrets.env'),
        RALLAR_REPLICA_LINK_AUTHORITY_DIR: at('authority'),
        RALLAR_REPLICA_LINK_DIR: at('link'),
        RALLAR_CADDYFILE: at('caddy/Caddyfile'),
        RALLAR_PLAYWRIGHT_ROOT: at('playwright'),
        RALLAR_DISTRIBUTED_ARTIFACT_DIR: at('artifacts'),
        RALLAR_ROLLOUT_CONTROL_STATE_DIR: at('control'),
        RALLAR_ROLLOUT_TMP_DIR: at('tmp'),
        RALLAR_ROLLOUT_NPM_CACHE_DIR: at('npm-cache'),
        RALLAR_ROLLOUT_NPM_LOG_DIR: at('npm-logs'),
        RALLAR_DEPLOYMENT_READINESS_PATH: at('readiness.json'),
        RALLAR_DATABASE_BACKUP_ENV_FILE: at('env/database-backup.env'),
        RALLAR_DATABASE_BACKUP_STATE_DIR: at('database-backup'),
        RALLAR_DATABASE_BACKUP_POSTGRES_DIR: at('postgresql')
    };
    const readRunningBuildDir = async () => {
        const unit = await readFile(at(`units/${Object.keys(APPS_BY_SERVICE[role])[0]}`), 'utf8');
        return /^WorkingDirectory=(.*)\/apps\//m.exec(unit)![1]!;
    };
    const runRollout = async ([script, ...args]: readonly string[], run: ControllerRun) => {
        await writeFile(at('commands.log'), '');
        await writeFile(at('migrations'), '');
        return await runOwnedTestProcess(context, {
            executable: 'bash',
            args: [path.join(controllerDirectory, script!), ...args],
            options: { cwd: directory, env: { ...environment, CHECK: run.check, MIGRATIONS: run.migrations, INSTALL: run.install, ...run.environment } }
        });
    };
    return {
        cloneDir: at('opt/ar-eye-hunter'),
        sourceDir: at('source'),
        lockDir: at('lock'),
        buildsDir: at('opt/releases'),
        unitDir: at('units'),
        authorityDir: at('authority'),
        linkDir: at('link'),
        apiEnvironmentFile: at('env/api.env'),
        relicEnvironmentFile: at('env/relic.env'),
        arEyeEnvironmentFile: at('env/ar-eye.env'),
        controlEnvironmentFile: at('env/control.env'),
        controlStateDir: at('control'),
        checkedEnvironmentFile: at('checked.env'),
        temporaryDir: at('tmp'),
        processDir: at('processes'),
        addProcess,
        merge,
        writeSource: async (file, text) => {
            await mkdir(path.dirname(at(`source/${file}`)), { recursive: true });
            await writeFile(at(`source/${file}`), text);
        },
        removeTemporaryFile: (name) => rm(at(`tmp/${name}`)),
        readWorkerEnvironment: async () => {
            const files = Object.entries(await readDirectory(at('env')));
            return Object.fromEntries(files.filter(([name]) => name.includes('worker')));
        },
        refuseRunTokens: () => writeFile(at('refuses-run-tokens'), ''),
        startWorkers: async (asRole = role) => {
            await writeFile(at('commands.log'), '');
            return await runOwnedTestProcess(context, {
                executable: 'bash',
                args: [path.join(controllerDirectory, '09-start-headless-workers.sh')],
                options: {
                    cwd: directory,
                    env: {
                        ...environment,
                        RALLAR_CONTROLLER_ROLE: asRole,
                        RALLAR_HEADLESS_ENV_FILE: at('env/workers.env'),
                        RALLAR_BLACK_BOX_USERNAME: 'worker',
                        RALLAR_BLACK_BOX_PASSWORD: 'synthetic',
                        RALLAR_WAIT_FOR_HEADLESS_WORKERS: '0'
                    }
                }
            });
        },
        restart: async (check) => {
            await writeFile(at('commands.log'), '');
            return await runOwnedTestProcess(context, {
                executable: 'bash',
                args: [path.join(controllerDirectory, '06-restart-controller.sh')],
                options: { cwd: directory, env: { ...environment, CHECK: check } }
            });
        },
        rollOut: (run) => runRollout(['08-rollout-controller.sh'], run),
        undo: (action, run) => runRollout(['25-undo-api-rollout.sh', action], run),
        readCommands: async () => (await readFile(at('commands.log'), 'utf8')).trim().split('\n'),
        readStartableBuilds: async () => {
            const result = await runOwnedTestProcess(context, { executable: 'bash', args: [at('read-startable-builds')], options: {} });
            return toRecord(result.stdout);
        },
        readStartableBuildsDuringInstall: async () => toRecord(await readFile(at('startable-during-install'), 'utf8')),
        readMigrations: async () => {
            const migrations = (await readFile(at('migrations'), 'utf8')).split('migrated in ').slice(1);
            return migrations.map((migration) => {
                const [folder, ...builds] = migration.split('\n');
                return { directory: folder!, startable: toRecord(builds.join('\n')) };
            });
        },
        interceptCommand: async (command, lines) => await interceptCommand(at('bin'), command, lines),
        readRunningBuildDir,
        git
    };
}

async function writeBuildSource(source: string, name: string, hasCheck: boolean): Promise<void> {
    await writeFile(path.join(source, 'build-name'), `${name}\n`);
    await writeFile(path.join(source, '.gitignore'), 'node_modules\n');
    await writeFile(path.join(source, 'package-lock.json'), '{"packages":{"node_modules/playwright":{"version":"1.0.0"}}}\n');
    await cp(controllerDirectory, path.join(source, 'scripts/hosted-rallar/controller'), { recursive: true });
    await mkdir(path.join(source, 'apps/rallar-black-box'), { recursive: true });
    await writeFile(path.join(source, 'apps/rallar-black-box/package.json'), '{}\n');
    for (const app of ['api-v1', 'relic-hunter-server-v1', 'ar-eye-hunter-server-v1', 'rallar-black-box-control-server']) {
        const src = path.join(source, 'apps', app, 'src');
        await rm(src, { recursive: true, force: true });
        await mkdir(src, { recursive: true });
        await writeFile(path.join(src, 'main.ts'), `${name}\n`);
        if (hasCheck) {
            await writeFile(path.join(src, 'check-configuration.ts'), 'export {};\n');
        }
    }
}

async function interceptCommand(bin: string, command: string, lines: string): Promise<void> {
    const intercepted = path.join(bin, 'intercepted');
    await mkdir(intercepted, { recursive: true });
    if (existsSync(path.join(bin, command))) {
        await rename(path.join(bin, command), path.join(intercepted, command));
    }
    else {
        await symlink(path.join('/usr/bin', command), path.join(intercepted, command));
    }
    await writeFile(path.join(bin, command), `#!/bin/bash\n${lines}\nexec "${intercepted}/${command}" "$@"\n`, { mode: 0o755 });
}

async function writeCommandPorts(directory: string): Promise<void> {
    const at = (name: string) => path.join(directory, name);
    await writeInstallWithoutOwners(at('bin'), at('owners.log'));
    await rename(at('bin/install'), at('bin/install-without-owners'));
    // The scripts have real system paths as defaults, and a test may run as root.
    for (const [command, program] of [['install', at('bin/install-without-owners')], ['rm', '/usr/bin/rm'], ['mv', '/usr/bin/mv']]) {
        await writeFile(
            at(`bin/${command}`),
            `#!/bin/bash
# The pages' folder has no setting; what is published into it is recorded.
if [[ "\${*: -1}" == /var/www/rallar-black-box* ]]; then
	echo "${command} $*" >>"${at('commands.log')}"
	exit 0
fi
for path in $(realpath -m -- "$@"); do
	[[ "\${path}" == "${directory}"/* || "\${path}" == "${directory}" ]] || {
		echo "${command} outside the test's host: \${path}" >&2
		exit 99
	}
done
exec "${program}" "$@"
`,
            { mode: 0o755 }
        );
    }
    await writeFile(
        at('read-startable-builds'),
        `for unit in "${at('units')}"/*.service; do
	folder='' failure_file='' build='' installed=''
	while IFS= read -r line; do
		case "\${line}" in
		WorkingDirectory=*) folder="\${line#*=}" ;;
		ConditionPathExists=!*) failure_file="\${line#*!}" ;;
		esac
	done <"\${unit}"
	[[ ! -e "\${folder}/src/main.ts" ]] || read -r build <"\${folder}/src/main.ts"
	[[ ! -e "\${folder%/apps/*}/node_modules/installed" ]] || read -r installed <"\${folder%/apps/*}/node_modules/installed"
	[[ -n "\${build}" && "\${build}" == "\${installed}" ]] || build='cannot start'
	[[ -z "\${failure_file}" || ! -e "\${failure_file}" ]] || build='stays stopped'
	echo "\${unit##*/}=\${build}"
done
`
    );
    await writeFile(
        at('bin/record-command'),
        `#!/bin/bash
name="\${0##*/}"
printf '%s %s\\n' "\${name}" "$*" >>"${at('commands.log')}"
case "\${name}:$*" in
id:-u) echo 0 ;;
systemd-run:*)
	cache_dir=''
	for argument in "$@"; do
		case "\${argument}" in
		--property=EnvironmentFile=/etc/rallar/*) ;; # The control unit names the live file.
		--property=EnvironmentFile=/*) cp "\${argument#--property=EnvironmentFile=}" "${at('checked.env')}" ;;
		--property=ReadWritePaths=*/bun-transpiler)
			cache_dir="\${argument#*ReadWritePaths=}"
			# systemd starts nothing when it cannot open a path that the unit may write.
			[[ -d "\${cache_dir}" ]] || { echo 'Failed to set up mount namespacing' >&2; exit 226; }
			;;
		--property=Environment=RALLAR_REPLICA_LINK_*_PATH=*) [[ -s "\${argument##*_PATH=}" ]] || { echo "\${argument##*=} is missing" >&2; exit 1; } ;;
		esac
	done
	[[ "\${CHECK}" != refuses-the-first || "$*" == *:8190* ]] || exit 0
	[[ "\${CHECK}" == accepts ]] || { echo 'RALLAR_REPLICA_LINK_CA_PATH is missing.' >&2; exit 1; }
	[[ -z "\${cache_dir}" ]] || echo translated >"\${cache_dir}/0123456789abcdef.pile"
	;;
runuser:*' prisma migrate deploy')
	{ echo "migrated in \${PWD}"; bash "${at('read-startable-builds')}"; } >>"${at('migrations')}"
	;;
runuser:*' prisma migrate status') [[ "\${MIGRATIONS}" == none-waits ]] || exit 1 ;;
runuser:*' -- npm '* | runuser:*' -- env '* | runuser:*' -- mkdir '*) exec "\${@:4}" ;;
npm:'--prefix '*' ci')
	rm -rf -- "\${2:?}/node_modules"
	mkdir "$2/node_modules"
	bash "${at('read-startable-builds')}" >"${at('startable-during-install')}"
	case "\${INSTALL}" in
	fails) echo 'npm error network' >&2; exit 1 ;;
	is-killed) kill -KILL "\${PPID}"; exit 1 ;;
	esac
	cp "$2/build-name" "$2/node_modules/installed"
	;;
dpkg-query:*) printf installed ;;
curl:*'-D '*)
	# The public control address: the headers go to the file after -D, the status to the output.
	printf 'access-control-allow-origin: https://blackbox.rallar.intactss.com\\r\\n' >"$3"
	printf 200
	;;
curl:*/tokens)
	# The control server's answer to a run token request: the token goes to the file after -o, the status to the output.
	while [[ "$1" != -o ]]; do shift; done
	if [[ -e "${at('refuses-run-tokens')}" ]]; then
		printf 401
	else
		printf '{"token":"run-token"}' >"$2"
		printf 201
	fi
	;;
esac
`,
        { mode: 0o755 }
    );
    const recorded = ['id', 'npm', 'bun', 'rsync', 'caddy', 'systemctl', 'systemd-run', 'runuser', 'curl', 'chown', 'dpkg-query', 'free', 'journalctl'];
    for (const command of recorded) {
        await symlink(at('bin/record-command'), at(`bin/${command}`));
    }
}

function toRecord(lines: string): Readonly<Record<string, string>> {
    return Object.fromEntries(lines.trim().split('\n').map((line) => line.split('=') as [string, string]));
}

export async function readDirectory(directory: string): Promise<Readonly<Record<string, string>>> {
    const names = await readdir(directory);
    return Object.fromEntries(await Promise.all(names.map(async (name) => [name, await readFile(path.join(directory, name), 'utf8')] as const)));
}
