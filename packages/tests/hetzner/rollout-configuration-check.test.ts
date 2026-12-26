import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TestContext } from 'vitest';

import { runOwnedTestProcess, type OwnedTestProcessOutcome } from './owned-test-process.ts';
import { writeInstallWithoutOwners } from './write-install-without-owners.ts';

const rolloutScript = path.resolve(__dirname, '../../../scripts/hosted-rallar/controller/08-rollout-controller.sh');
const relicService = 'rallar-relic-hunter-server-v1.service';
const API_ENVIRONMENT = `DATABASE_URL=postgres://rallar:${'a'.repeat(64)}@127.0.0.1:5432/rallar_api_v1
RALLAR_AUTH_CREDENTIAL_SECRET=${'x'.repeat(32)}
RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET=stable-operator-token
RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS=operations-admin
CORS_ORIGINS=https://old.example.test
RALLAR_UNKNOWN=dropped
`;
const CONTROL_ENVIRONMENT = `PORT=5180
RALLAR_BLACK_BOX_ADMIN_TOKEN=stable-admin-token
RALLAR_BLACK_BOX_ALLOWED_ORIGINS=https://old.example.test
`;
const COMMIT = 'abcdef0123456789abcdef0123456789abcdef01';

interface ControllerHost {
    readonly unitDir: string;
    readonly authorityDir: string;
    readonly linkDir: string;
    readonly apiEnvironmentFile: string;
    readonly controlEnvironmentFile: string;
    readonly controlStateDir: string;
    /** A copy of the environment file the last check was given. */
    readonly checkedEnvironmentFile: string;
    readonly temporaryDir: string;
    readonly rollOut: (check: 'accepts' | 'refuses' | 'refuses-the-first') => Promise<OwnedTestProcessOutcome>;
    /** The commands of the last rollout that reach outside the script, in order. */
    readonly readCommands: () => Promise<readonly string[]>;
}

/**
 * A host of one role in one directory: the whole rollout script runs, with every path it writes or cleans inside that
 * directory and the commands that reach the system recorded instead of run.
 */
async function createControllerHost(
    context: TestContext,
    input: { readonly role: 'api' | 'games' | 'control'; readonly hasCheck: boolean; }
): Promise<ControllerHost> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-controller-host-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const at = (name: string) => path.join(directory, name);
    const directories = ['bin', 'units', 'env', 'checkout/.git', 'tmp', 'artifacts', 'control', 'npm-cache', 'npm-logs', 'playwright/active'];
    for (const name of directories) {
        await mkdir(at(name), { recursive: true });
    }
    for (const app of ['api-v1', 'relic-hunter-server-v1', 'ar-eye-hunter-server-v1']) {
        await mkdir(at(`checkout/apps/${app}`), { recursive: true });
    }
    for (const [name, role] of [['relic', 'relic_hunter_v1'], ['ar-eye', 'ar_eye_hunter_v1']]) {
        await writeFile(at(`env/${name}.env`), `DATABASE_URL=postgres://${role}:${'a'.repeat(64)}@127.0.0.1:5432/${role}\n`);
    }
    await writeFile(at('env/api.env'), API_ENVIRONMENT);
    if (input.role === 'control') {
        await writeFile(at('env/control.env'), CONTROL_ENVIRONMENT);
    }
    await writeFile(at(`units/${relicService}`), 'the old unit\n');
    await writeInstallWithoutOwners(at('bin'), at('owners.log'));
    await writeFile(
        at('bin/record-command'),
        `#!/usr/bin/env bash
name="$(basename "$0")"
printf '%s %s\\n' "\${name}" "$*" >>"${at('commands.log')}"
case "\${name}:$*" in
id:-u) echo 0 ;;
systemd-run:*)
	for argument in "$@"; do
		case "\${argument}" in
		--property=EnvironmentFile=/etc/rallar/*) ;; # The control unit names the live file.
		--property=EnvironmentFile=/*) cp "\${argument#--property=EnvironmentFile=}" "${at('checked.env')}" ;;
		--property=Environment=RALLAR_REPLICA_LINK_*_PATH=*) [[ -s "\${argument##*_PATH=}" ]] || { echo "\${argument##*=} is missing" >&2; exit 1; } ;;
		esac
	done
	[[ "\${CHECK}" != refuses-the-first || "$*" == *:8190* ]] || exit 0
	[[ "\${CHECK}" == accepts ]] || { echo 'RALLAR_REPLICA_LINK_CA_PATH is missing.' >&2; exit 1; }
	;;
git:*'rev-parse --short HEAD') echo abcdef0 ;;
git:*rev-parse*) echo ${COMMIT} ;;
git:*'show -s --format=%ct HEAD') echo 1799999000 ;;
git:*/deno.json) exit 1 ;;
git:*/src/check-configuration.ts) exit ${input.hasCheck ? 0 : 1} ;;
git:*rallar-bun-runtime.sh) echo 'RALLAR_MIN_BUN_VERSION="\${RALLAR_MIN_BUN_VERSION:-1.4.4}"' ;;
dpkg-query:*) printf installed ;;
curl:*'-D '*)
	# The public control address: the headers go to the file after -D, the status to the output.
	printf 'access-control-allow-origin: https://blackbox.rallar.intactss.com\\r\\n' >"$3"
	printf 200
	;;
esac
`,
        { mode: 0o755 }
    );
    const recorded = ['id', 'git', 'npm', 'bun', 'rsync', 'caddy', 'systemctl', 'systemd-run', 'runuser', 'curl', 'chown', 'dpkg-query', 'free', 'journalctl'];
    for (const command of recorded) {
        await symlink('record-command', at(`bin/${command}`));
    }
    const rollOut = async (check: string) => {
        await writeFile(at('commands.log'), '');
        return await runOwnedTestProcess(context, {
            executable: 'bash',
            args: [rolloutScript],
            options: {
                env: {
                    PATH: `${at('bin')}:${process.env.PATH}`,
                    TMPDIR: at('tmp'),
                    CHECK: check,
                    RALLAR_CONTROLLER_ROLE: input.role,
                    RALLAR_API_CORS_ORIGINS: 'https://new.example.test',
                    RALLAR_BUN_SELF_TEST_VERSION: '1.4.4',
                    RALLAR_CONTROLLER_LOCK_ROOT: at('lock'),
                    RALLAR_CHECKOUT_DIR: at('checkout'),
                    RALLAR_SYSTEMD_UNIT_DIR: at('units'),
                    RALLAR_API_ENV_FILE: at('env/api.env'),
                    RALLAR_CONTROL_ENV_FILE: at('env/control.env'),
                    RALLAR_BLACK_BOX_SPA_ENV_FILE: at('env/spa.env'),
                    RALLAR_RELIC_ENV_FILE: at('env/relic.env'),
                    RALLAR_AR_EYE_ENV_FILE: at('env/ar-eye.env'),
                    RALLAR_RELIC_STORE_FAILURE_FILE: at('env/relic.store-failure'),
                    RALLAR_AR_EYE_STORE_FAILURE_FILE: at('env/ar-eye.store-failure'),
                    RALLAR_API_SECRET_FILE: at('env/api.secrets.env'),
                    RALLAR_REPLICA_LINK_AUTHORITY_DIR: at('authority'),
                    RALLAR_REPLICA_LINK_DIR: at('link'),
                    RALLAR_CADDYFILE: at('Caddyfile'),
                    RALLAR_PLAYWRIGHT_ROOT: at('playwright'),
                    RALLAR_DISTRIBUTED_ARTIFACT_DIR: at('artifacts'),
                    RALLAR_ROLLOUT_CONTROL_STATE_DIR: at('control'),
                    RALLAR_ROLLOUT_TMP_DIR: at('tmp'),
                    RALLAR_ROLLOUT_NPM_CACHE_DIR: at('npm-cache'),
                    RALLAR_ROLLOUT_NPM_LOG_DIR: at('npm-logs')
                }
            }
        });
    };
    return {
        unitDir: at('units'),
        authorityDir: at('authority'),
        linkDir: at('link'),
        apiEnvironmentFile: at('env/api.env'),
        controlEnvironmentFile: at('env/control.env'),
        controlStateDir: at('control'),
        checkedEnvironmentFile: at('checked.env'),
        temporaryDir: at('tmp'),
        rollOut,
        readCommands: async () => (await readFile(at('commands.log'), 'utf8')).trim().split('\n')
    };
}

describe('the configuration check of a rollout', () => {
    it('stops nothing and changes no unit when the new build refuses its configuration', async (context) => {
        const host = await createControllerHost(context, { role: 'games', hasCheck: true });

        const refusal = await host.rollOut('refuses').then(() => undefined, (error: { readonly stderr: string; }) => error);

        const commands = await host.readCommands();
        expect(commands.filter((command) => /^systemctl (stop|disable|enable --now rallar|daemon-reload)/.test(command))).toEqual([]);
        expect(commands.filter((command) => command.includes('prisma'))).toEqual([]);
        expect(refusal?.stderr).toContain('RALLAR_REPLICA_LINK_CA_PATH is missing.');
        expect(refusal?.stderr).toContain(`::error::${relicService}: the new build refuses its configuration`);
        expect(await readdir(host.unitDir)).toEqual([relicService]);
        expect(await readFile(path.join(host.unitDir, relicService), 'utf8')).toBe('the old unit\n');
    });

    it('stops nothing when only the first of two builds refuses', async (context) => {
        const host = await createControllerHost(context, { role: 'games', hasCheck: true });

        await expect(host.rollOut('refuses-the-first')).rejects.toThrow('the new build refuses its configuration');

        expect((await host.readCommands()).filter((command) => command.startsWith('systemctl stop'))).toEqual([]);
    });

    it('asks with new certificates, and puts them in place only when the build accepts', async (context) => {
        const host = await createControllerHost(context, { role: 'games', hasCheck: true });
        await host.rollOut('accepts');
        const present = await readDirectory(host.linkDir);
        expect(Object.keys(present)).toEqual(['ca.crt', 'link.crt', 'link.key']);
        await rm(host.authorityDir, { recursive: true });

        await expect(host.rollOut('refuses')).rejects.toThrow();
        expect(await readDirectory(host.linkDir)).toEqual(present);
        expect(await readdir(host.authorityDir)).toEqual([]);

        await host.rollOut('accepts');
        const replaced = await readDirectory(host.linkDir);
        expect(Object.keys(replaced)).toEqual(['ca.crt', 'link.crt', 'link.key']);
        expect(replaced['ca.crt']).not.toBe(present['ca.crt']);
        expect(replaced['ca.crt']).toBe((await readDirectory(host.authorityDir))['ca.crt']);
    });

    it('asks an API build with the environment this rollout would install, and leaves the live one alone', async (context) => {
        const host = await createControllerHost(context, { role: 'api', hasCheck: true });

        await expect(host.rollOut('refuses')).rejects.toThrow();

        const commands = await host.readCommands();
        expect(commands.filter((command) => command.startsWith('systemd-run '))).toHaveLength(3);
        expect(commands.filter((command) => command.startsWith('systemctl stop'))).toEqual([]);
        expect(await readFile(host.apiEnvironmentFile, 'utf8')).toBe(API_ENVIRONMENT);
        const checked = await readFile(host.checkedEnvironmentFile, 'utf8');
        expect(checked).toContain('CORS_ORIGINS=https://new.example.test,');
        expect(checked).toContain('RALLAR_API_CONFIGURATION_PROFILE=prod\n');
        expect(checked).not.toContain('RALLAR_UNKNOWN');
        // The staged copy holds the secrets, so nothing of it may stay behind.
        expect(await readdir(host.temporaryDir)).toEqual([]);
        expect(await readdir(host.linkDir)).toEqual([]);
    });

    it('asks each game server\'s build with the unit it will start with, then stops and starts both', async (context) => {
        const host = await createControllerHost(context, { role: 'games', hasCheck: true });

        await host.rollOut('accepts');

        const commands = await host.readCommands();
        const checks = commands.filter((command) => command.startsWith('systemd-run '));
        expect(checks).toHaveLength(2);
        const unit = await readFile(path.join(host.unitDir, relicService), 'utf8');
        // The checked certificates are the ones that go to the live folder, still in the folder they were prepared in.
        const stagedLinkDir = /CA_PATH=(\S+)\/ca\.crt/.exec(checks[0]!)![1]!;
        expect(path.dirname(path.dirname(stagedLinkDir))).toBe(host.linkDir);
        const kept = unit.split('[Service]\n')[1]!.split('\n\n')[0]!.split('\n').filter((line) =>
            !/^(Type|Restart|RestartSec|TimeoutStopSec|ExecStart)=/.test(line)
        );
        expect(kept).toContain('Environment=RALLAR_REPLICA_LINK_ADVERTISED_ADDRESS=wss://127.0.0.1:8190');
        expect(kept).toContain('User=rallar');
        expect(checks[0]).toBe(
            `systemd-run --quiet --pipe --wait --collect --property=RuntimeMaxSec=60 ${
                kept.map((line) => `--property=${line}`).join(' ').replaceAll(`=${host.linkDir}/`, `=${stagedLinkDir}/`)
            } ` +
                '/usr/local/bin/bun run src/check-configuration.ts'
        );
        expect(checks[1]).toContain('--property=Environment=RALLAR_REPLICA_LINK_ADVERTISED_ADDRESS=wss://127.0.0.1:8191 ');
        const lastCheck = commands.lastIndexOf(checks[1]!);
        expect(commands.indexOf(`systemctl stop ${relicService}`)).toBeGreaterThan(lastCheck);
        expect(commands.indexOf(`systemctl enable --now ${relicService}`)).toBeGreaterThan(lastCheck);
    });

    it('leaves the servers and their folder alone for a build that cannot be asked', async (context) => {
        const host = await createControllerHost(context, { role: 'games', hasCheck: false });

        await expect(host.rollOut('accepts')).rejects.toThrow('apps/ar-eye-hunter-server-v1 has no configuration check');

        const commands = await host.readCommands();
        expect(commands.filter((command) => /^systemctl stop|^git .* checkout |^(npm|runuser) /.test(command))).toEqual([]);
    });
});

describe('the rollout of the control server', () => {
    it('stops and starts the control server alone, and keeps its tokens', async (context) => {
        const host = await createControllerHost(context, { role: 'control', hasCheck: true });

        const { stdout } = await host.rollOut('accepts');

        expect((await host.readCommands()).filter((command) => /^systemctl (?!status)|prisma/.test(command))).toEqual([
            'systemctl daemon-reload',
            'systemctl stop rallar-black-box-control.service',
            'systemctl daemon-reload',
            'systemctl enable --now rallar-black-box-control.service',
            'systemctl reload caddy.service'
        ]);
        expect(await readFile(host.controlEnvironmentFile, 'utf8')).toBe(
            CONTROL_ENVIRONMENT.replace('https://old.example.test', 'https://blackbox.rallar.intactss.com')
        );
        expect(stdout).toContain('Rollout complete');
    });

    it('stops and copies nothing when the new build refuses its configuration', async (context) => {
        const host = await createControllerHost(context, { role: 'control', hasCheck: true });
        await writeFile(path.join(host.controlStateDir, 'control-snapshot.json'), 'what the old build stored');

        await expect(host.rollOut('refuses')).rejects.toMatchObject({
            stderr: expect.stringContaining('::error::rallar-black-box-control.service: the new build refuses its configuration')
        });

        const commands = await host.readCommands();
        expect(commands.filter((command) => command.startsWith('systemd-run '))).toEqual([
            expect.stringMatching(/ --property=EnvironmentFile=\/etc\/rallar\/control-server\.env .*\/usr\/local\/bin\/bun run src\/check-configuration\.ts$/)
        ]);
        expect(commands.filter((command) => /^systemctl (?!status)/.test(command))).toEqual([]);
        expect(await readdir(host.unitDir)).toEqual([relicService]);
        expect(await readdir(host.controlStateDir)).toEqual(['control-snapshot.json']);
        expect(await readdir(host.temporaryDir)).toEqual([]);
    });

    it('copies the stored runs before it stops the server, names the copy and keeps the last five', async (context) => {
        const host = await createControllerHost(context, { role: 'control', hasCheck: true });
        const snapshotFile = path.join(host.controlStateDir, 'control-snapshot.json');
        await writeFile(snapshotFile, 'what the old build stored');
        for (const day of ['01', '02', '03', '04', '05']) {
            await writeFile(path.join(host.controlStateDir, `control-snapshot.json.before-202601${day}T000000Z`), day);
        }

        const { stdout } = await host.rollOut('accepts');

        const copies = (await readdir(host.controlStateDir)).filter((name) => name !== 'control-snapshot.json').sort();
        expect(copies).toHaveLength(5);
        expect(copies[0]).toBe('control-snapshot.json.before-20260102T000000Z');
        const copy = path.join(host.controlStateDir, copies[4]!);
        expect(await readFile(copy, 'utf8')).toBe('what the old build stored');
        expect(await readFile(snapshotFile, 'utf8')).toBe('what the old build stored');
        expect(copy).toMatch(/\.before-\d{8}T\d{6}Z-abcdef0$/);
        expect(stdout).toContain(`::notice::The stored runs from before this rollout are in ${copy}`);
    });

    it('stops nothing when the stored runs cannot be copied', async (context) => {
        const host = await createControllerHost(context, { role: 'control', hasCheck: true });
        // A folder is no file to copy, for root as well.
        await mkdir(path.join(host.controlStateDir, 'control-snapshot.json'));

        await expect(host.rollOut('accepts')).rejects.toThrow();

        expect((await host.readCommands()).filter((command) => /^systemctl (?!status)/.test(command))).toEqual([]);
        expect(await readdir(host.controlStateDir)).toEqual(['control-snapshot.json']);
    });
});

async function readDirectory(directory: string): Promise<Readonly<Record<string, string>>> {
    const names = await readdir(directory);
    return Object.fromEntries(await Promise.all(names.map(async (name) => [name, await readFile(path.join(directory, name), 'utf8')] as const)));
}
