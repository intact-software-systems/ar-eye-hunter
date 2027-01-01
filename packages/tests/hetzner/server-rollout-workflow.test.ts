import { load } from 'js-yaml';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import {
    chmod,
    copyFile,
    cp,
    mkdir,
    mkdtemp,
    readFile,
    rm,
    stat,
    writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TestContext } from 'vitest';

import { runOwnedTestProcess } from './owned-test-process.ts';
import { runWorkflowSteps } from './run-workflow-steps.ts';

interface ServerHost {
    readonly source: string;
    readonly runnerHome: string;
    readonly hostHome: string;
    readonly summaryFile: string;
    readonly previousCommit: string;
    readonly mainCommit: string;
    readonly sideCommit: string;
    readonly environment: Readonly<Record<string, string>>;
}

interface ServerRollout {
    readonly commit: string;
    readonly environment?: Readonly<Record<string, string>>;
    readonly privateKey?: string;
    readonly stepNames?: readonly string[];
}

const repoRoot = path.resolve(__dirname, '../../..');
const privateKey = 'fixture-private-key';
const invitationCode = 'summer-party-2027';
// As a phone can paste them, with a space at the end of a line and an empty line. The quote must arrive as it is.
const backupSettings = 'RALLAR_BACKUP_S3_BUCKET=fixture-bucket \n\nRALLAR_BACKUP_S3_SECRET_KEY=fixture\'secret-key\nRALLAR_BACKUP_ENCRYPTION_KEY=fixture-key\n';
const alertsUrl = 'json://user:fixture-token@messages.example.test/?a=1&b=2';
/** One for each server; a server gets its own alone. */
const heartbeatUrls = {
    api: 'https://outside.example.test/api',
    control: 'https://outside.example.test/control',
    games: 'https://outside.example.test/games'
};
const adminClientIds = 'user-7,user-8';

// The host side: ssh and scp act on a folder, 08 and 03 state what they were called with, and curl answers for the
// servers with the build that 08 last started.
const commandPorts = {
    ssh: `printf '%s\\n' "$*" >> "$HOST_HOME/ssh-calls"
shift 3
if [[ -n "\${REFUSE_LOGIN:-}" ]]; then echo 'Permission denied (publickey).' >&2; exit 255; fi
# The build folders belong to another user than the one who signs in.
export GIT_TEST_ASSUME_DIFFERENT_OWNER=1
if [[ -z "\${LOSE_CONNECTION:-}" ]]; then HOME="$HOST_HOME" exec bash -c "$*"; fi
HOME="$HOST_HOME" bash -c "$*" | head -n 1 >/dev/null || true
exit 255`,
    scp: `target="\${!#}"
cp -r "\${@:$#-1:1}" "$HOST_HOME/\${target#*:~/}"`,
    ln: ':',
    systemctl: `if [[ "$1" == show ]]; then
	[[ "$*" == 'show --property=WorkingDirectory --value '*.service ]]
	cat "$HOST_HOME/\${!#}"
else
	echo "systemctl $*"
fi`,
    free: ':',
    journalctl: 'echo "private journal line"',
    sleep: ':',
    curl: `url="\${!#}"
case "$url" in
https://relic.rallar.intactss.com/api/time) cat "$HOST_HOME/relic-time" ;;
https://ar-eye.rallar.intactss.com/api/time) cat "$HOST_HOME/ar-eye-time" ;;
https://control.rallar.intactss.com/health) cat "$HOST_HOME/control-health" ;;
*) exit 22 ;;
esac`
};

const rolloutScript = `#!/usr/bin/env bash
set -euo pipefail
printf 'rollout role=%s commit=%s source=%s summarized=%s\\n' "\${RALLAR_CONTROLLER_ROLE:-unset}" "$RALLAR_REPO_REF" \\
  "$(cat source-marker)" "$(grep -c 'before this run' "$GITHUB_STEP_SUMMARY")" >> "$HOST_HOME/effects"
printf '%s' "\${RALLAR_BLACK_BOX_INVITATION_CODE:-}" > "$HOST_HOME/invitation-code"
env > "$HOST_HOME/rollout-environment"
[[ ! -e server-settings.env ]] || cp -p server-settings.env "$HOST_HOME/received-settings"
printf '%s' "\${RALLAR_API_ADMIN_CLIENT_IDS:-}" > "$HOST_HOME/admin-client-ids"
echo "==> Adding the new build's folder"
[[ "\${ROLLOUT_EXIT:-0}" == 0 ]] || exit "$ROLLOUT_EXIT"
printf '{"build":{"id":"%s"}}' "$RALLAR_REPO_REF" > "$HOST_HOME/relic-time"
printf '{"build":{"id":"%s"}}' "\${AR_EYE_BUILD:-$RALLAR_REPO_REF}" > "$HOST_HOME/ar-eye-time"
printf '{"ok":true,"build":{"id":"%s"}}' "\${CONTROL_BUILD:-$RALLAR_REPO_REF}" > "$HOST_HOME/control-health"
for _ in $(seq 1 2000); do echo 'a line of the npm install, long enough to fill a pipe that nobody reads any more'; done
echo 'rollout finished' >> "$HOST_HOME/effects"
./07-status-controller.sh
`;

async function createServerHost(context: TestContext): Promise<ServerHost> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-server-rollout-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const at = (name: string) => path.join(directory, name);
    for (const name of ['bin', 'runner-home', 'runner-temp', 'host-home', 'source']) {
        await mkdir(at(name));
    }
    for (const [name, body] of Object.entries(commandPorts)) {
        await writeFile(at(`bin/${name}`), `#!/usr/bin/env bash\nset -euo pipefail\n${body}\n`);
        await chmod(at(`bin/${name}`), 0o755);
    }
    const git = async (...args: readonly string[]) => {
        const result = await runOwnedTestProcess(context, {
            executable: 'git',
            args: ['-c', 'user.name=Test User', '-c', 'user.email=test@example.com', ...args],
            options: { cwd: at('source'), env: { PATH: process.env.PATH } }
        });
        return result.stdout.trim();
    };
    const commit = async (marker: string) => {
        const scripts = at('source/scripts/hosted-rallar/controller');
        await mkdir(scripts, { recursive: true });
        await writeFile(path.join(scripts, 'source-marker'), marker);
        for (
            const name of [
                '07-status-controller.sh',
                'rallar-build-folders.sh',
                'rallar-controller-role.sh',
                'rallar-controller-lock.sh',
                'rallar-replica-link.sh'
            ]
        ) {
            await copyFile(path.join(repoRoot, 'scripts/hosted-rallar/controller', name), path.join(scripts, name));
        }
        await writeFile(path.join(scripts, '08-rollout-controller.sh'), rolloutScript);
        await writeFile(
            path.join(scripts, '03-smoke-controller.sh'),
            '#!/usr/bin/env bash\nprintf "smoke role=%s\\n" "$RALLAR_CONTROLLER_ROLE" >> "$HOST_HOME/effects"\n'
        );
        await git('add', '.');
        await git('commit', '--quiet', '-m', marker);
        return await git('rev-parse', 'HEAD');
    };
    await git('init', '--quiet', '--initial-branch=main');
    const previousCommit = await commit('previous');
    const mainCommit = await commit('requested');
    await commit('newer');
    await git('update-ref', 'refs/remotes/origin/main', 'main');
    await git('switch', '--quiet', '--create', 'side');
    const sideCommit = await commit('side');
    await writeFile(at('host-home/relic-time'), '{"build":null}');
    await writeFile(at('host-home/ar-eye-time'), '{"build":null}');
    // The unit of the server that runs names a build folder; the clone beside it stands on the commit it was made with.
    await git('worktree', 'add', '--quiet', '--detach', at('host-home/build'), previousCommit);
    for (const service of ['rallar-black-box-control', 'rallar-relic-hunter-server-v1']) {
        await writeFile(at(`host-home/${service}.service`), `${at('host-home/build')}/scripts/hosted-rallar/controller\n`);
    }
    // A control server from before D1371 answers without a build.
    await writeFile(at('host-home/control-health'), '{"ok":true}');
    return {
        source: at('source'),
        runnerHome: at('runner-home'),
        hostHome: at('host-home'),
        summaryFile: at('summary'),
        previousCommit,
        mainCommit,
        sideCommit,
        environment: {
            PATH: `${at('bin')}:${process.env.PATH}`,
            HOME: at('runner-home'),
            HOST_HOME: at('host-home'),
            RUNNER_TEMP: at('runner-temp'),
            GITHUB_STEP_SUMMARY: at('summary'),
            RALLAR_CONTROLLER_LOCK_ROOT: at('host-home')
        }
    };
}

/** Holds the controller lock as a rollout that still runs does, until the test ends. */
async function holdControllerLock(context: TestContext, host: ServerHost, lockScript: string): Promise<void> {
    const holder = spawn('bash', ['-c', 'source "$LOCK_SCRIPT" && rallar_lock_controller && echo held && cat'], {
        env: { ...host.environment, LOCK_SCRIPT: lockScript },
        stdio: ['pipe', 'pipe', 'inherit']
    });
    context.onTestFinished(() => {
        holder.kill('SIGKILL');
    });
    const [firstOutput] = await once(holder.stdout, 'data', { signal: context.signal });
    expect(String(firstOutput)).toBe('held\n');
}

function rollOutGames(context: TestContext, host: ServerHost, rollout: ServerRollout): Promise<string> {
    return runWorkflowSteps(context, {
        workflow: 'deploy-hetzner-games.yml',
        job: 'deploy',
        stepNames: rollout.stepNames,
        expressions: {
            'inputs.commit': rollout.commit,
            'secrets.HETZNER_GAMES_SSH_PRIVATE_KEY': rollout.privateKey ?? privateKey,
            'secrets.HETZNER_GAMES_KNOWN_HOSTS': 'relic.rallar.intactss.com ssh-ed25519 fixture',
            'secrets.RALLAR_DATABASE_BACKUP_SETTINGS': backupSettings,
            'secrets.RALLAR_ALERTS_URL': alertsUrl,
            'secrets.RALLAR_ALERTS_HEARTBEAT_URL_GAMES': heartbeatUrls.games,
            'runner.temp': host.environment.RUNNER_TEMP
        },
        cwd: host.source,
        environment: { ...host.environment, ...rollout.environment }
    });
}

function rollOutControl(context: TestContext, host: ServerHost, rollout: ServerRollout): Promise<string> {
    return runWorkflowSteps(context, {
        workflow: 'deploy-hetzner-control.yml',
        job: 'deploy',
        stepNames: rollout.stepNames,
        expressions: {
            'inputs.commit': rollout.commit,
            'secrets.HETZNER_CONTROL_SSH_PRIVATE_KEY': rollout.privateKey ?? privateKey,
            'secrets.HETZNER_CONTROL_KNOWN_HOSTS': 'control.rallar.intactss.com ssh-ed25519 fixture',
            'secrets.RALLAR_ALERTS_URL': alertsUrl,
            'secrets.RALLAR_ALERTS_HEARTBEAT_URL_CONTROL': heartbeatUrls.control,
            'runner.temp': host.environment.RUNNER_TEMP
        },
        cwd: host.source,
        environment: { ...host.environment, ...rollout.environment }
    });
}

interface WorkflowConcurrency {
    readonly group: string;
    readonly 'cancel-in-progress': boolean;
    readonly queue: string;
}

async function readConcurrency(workflow: string): Promise<WorkflowConcurrency> {
    const document = load(await readFile(path.join(repoRoot, '.github/workflows', workflow), 'utf8')) as { readonly concurrency: WorkflowConcurrency; };
    return document.concurrency;
}

interface ApiRollout {
    readonly stepNames: readonly string[];
    readonly environment?: Readonly<Record<string, string>>;
}

/** The API's rollout of `main` with every other input left at an empty or switched-off value. */
function rollOutApi(context: TestContext, host: ServerHost, rollout: ApiRollout): Promise<string> {
    const switches = ['include_caddy', 'install_playwright', 'server_timing', 'preserve_public_settings', 'apply_topology'];
    const texts = [
        'rtc_topology_degree_limit',
        'rtc_topology_tree_min_size',
        'rtc_topology_mesh_min_size',
        'rtc_topology_mesh_param_k',
        'spa_url',
        'control_url',
        'api_base_url',
        'api_cors_origins',
        'control_cors_origins',
        'room_id',
        'runner_agent_prefix',
        'runner_agent_count',
        'application_id',
        'workspace_id'
    ];
    return runWorkflowSteps(context, {
        workflow: 'deploy-hetzner-controller.yml',
        job: 'deploy',
        stepNames: rollout.stepNames,
        expressions: {
            'inputs.ref': 'main',
            ...Object.fromEntries(switches.map((name) => [`inputs.${name}`, 'false'])),
            ...Object.fromEntries(texts.map((name) => [`inputs.${name}`, ''])),
            'runner.temp': host.environment.RUNNER_TEMP,
            'secrets.HETZNER_SSH_PRIVATE_KEY': privateKey,
            'secrets.HETZNER_KNOWN_HOSTS': 'api.example.test ssh-ed25519 fixture',
            'secrets.HETZNER_HOST': 'api.example.test',
            'secrets.HETZNER_USER': 'root',
            'secrets.RALLAR_BLACK_BOX_INVITATION_CODE': invitationCode,
            'secrets.RALLAR_DATABASE_BACKUP_SETTINGS': backupSettings,
            'secrets.RALLAR_ALERTS_URL': alertsUrl,
            'secrets.RALLAR_ALERTS_HEARTBEAT_URL_API': heartbeatUrls.api,
            'secrets.RALLAR_API_ADMIN_CLIENT_IDS': adminClientIds
        },
        cwd: host.source,
        environment: { ...host.environment, ...rollout.environment }
    });
}

describe('the games server rollout workflow', () => {
    it('states what ran before, rolls out the commit with its own scripts, and confirms both servers', async (context) => {
        const host = await createServerHost(context);
        const output = await rollOutGames(context, host, { commit: host.mainCommit });

        expect(await readFile(path.join(host.hostHome, 'effects'), 'utf8')).toBe(
            `rollout role=games commit=${host.mainCommit} source=requested summarized=3\nrollout finished\nsmoke role=games\n`
        );
        const summary = await readFile(host.summaryFile, 'utf8');
        expect(summary).toContain('Running on relic.rallar.intactss.com before this run: `not stated`');
        expect(summary).toContain(`Installed on the server before this run: \`${host.previousCommit}\``);
        expect(summary).toContain(`Running on ar-eye.rallar.intactss.com after this run: \`${host.mainCommit}\``);
        expect(output).toContain('==> Adding the new build\'s folder');
    });

    it('keeps the private key and the servers\' own logs out of the public log and off every command line', async (context) => {
        const host = await createServerHost(context);
        const output = await rollOutGames(context, host, { commit: host.mainCommit });

        expect(output).not.toContain('private journal line');
        expect(output).not.toContain(privateKey);
        expect(await readFile(path.join(host.hostHome, 'ssh-calls'), 'utf8')).not.toContain(privateKey);
        expect((await stat(path.join(host.runnerHome, '.ssh/hetzner'))).mode & 0o777).toBe(0o600);
        const hostLog = path.join(host.hostHome, 'rallar-controller-rollout.log');
        expect(await readFile(hostLog, 'utf8')).toContain('private journal line');
        expect((await stat(hostLog)).mode & 0o777).toBe(0o600);
    });

    it.for(
        [
            { name: 'a branch name', toCommit: () => 'main', message: 'full 40-character commit' },
            { name: 'a short id', toCommit: (host: ServerHost) => host.mainCommit.slice(0, 9), message: 'full 40-character commit' },
            { name: 'a commit on another branch', toCommit: (host: ServerHost) => host.sideCommit, message: 'not on main' },
            { name: 'an unknown commit', toCommit: () => 'f'.repeat(40), message: 'not on main' }
        ]
    )('refuses $name before it connects', async ({ toCommit, message }, context) => {
        const host = await createServerHost(context);
        await expect(rollOutGames(context, host, { commit: toCommit(host) })).rejects.toMatchObject({ stderr: expect.stringContaining(message) });
        expect(existsSync(path.join(host.hostHome, 'ssh-calls'))).toBe(false);
    });

    it('names the secrets to add when they are missing', async (context) => {
        const host = await createServerHost(context);
        await expect(rollOutGames(context, host, { commit: host.mainCommit, privateKey: '' })).rejects.toMatchObject({
            stderr: expect.stringContaining('HETZNER_GAMES_SSH_PRIVATE_KEY')
        });
        expect(existsSync(path.join(host.hostHome, 'ssh-calls'))).toBe(false);
    });

    it('changes nothing on the server while an earlier rollout still runs there', async (context) => {
        const host = await createServerHost(context);
        await rollOutGames(context, host, { commit: host.mainCommit });
        const before = await readFile(path.join(host.hostHome, 'rallar-controller-rollout.log'), 'utf8');
        await rm(path.join(host.environment.RUNNER_TEMP, 'rollout-source'), { recursive: true });
        const lockScript = path.join(host.hostHome, 'rallar-controller/rallar-controller-lock.sh');
        await holdControllerLock(context, host, lockScript);
        await expect(rollOutGames(context, host, { commit: host.previousCommit })).rejects.toMatchObject({
            stderr: expect.stringContaining('Another rollout or test still runs')
        });
        expect(await readFile(path.join(host.hostHome, 'rallar-controller/source-marker'), 'utf8')).toBe('requested');
        expect(await readFile(path.join(host.hostHome, 'rallar-controller-rollout.log'), 'utf8')).toBe(before);
    });

    it('refuses a server that presents another host key', async (context) => {
        const host = await createServerHost(context);
        await rollOutGames(context, host, { commit: host.mainCommit, stepNames: ['Configure SSH'] });
        const { stdout } = await runOwnedTestProcess(context, {
            executable: 'ssh',
            args: ['-G', '-F', path.join(host.runnerHome, '.ssh/config'), 'relic.rallar.intactss.com'],
            options: {}
        });
        expect(stdout).toMatch(/^stricthostkeychecking (?:true|yes)$/m);
    });

    it('fails when the rollout fails', async (context) => {
        const host = await createServerHost(context);
        await expect(rollOutGames(context, host, { commit: host.mainCommit, environment: { ROLLOUT_EXIT: '7' } })).rejects.toMatchObject({ code: 7 });
        expect(await readFile(path.join(host.hostHome, 'effects'), 'utf8')).not.toContain('smoke');
    });

    it('fails when one server answers with another build', async (context) => {
        const host = await createServerHost(context);
        await expect(rollOutGames(context, host, { commit: host.mainCommit, environment: { AR_EYE_BUILD: host.previousCommit } }))
            .rejects.toMatchObject({ stderr: expect.stringContaining('ar-eye.rallar.intactss.com does not run the requested commit') });
    });

    it('finishes the rollout on the host when the connection is lost', async (context) => {
        const host = await createServerHost(context);
        const beforeRollout = [
            'Accept only a full commit on main',
            'Configure SSH',
            'Record what runs now',
            'Copy controller scripts',
            'Hand over the server settings',
            'Write the rollout settings'
        ];
        await rollOutGames(context, host, { commit: host.mainCommit, stepNames: beforeRollout });
        await expect(rollOutGames(context, host, {
            commit: host.mainCommit,
            stepNames: ['Run controlled rollout'],
            environment: { LOSE_CONNECTION: '1' }
        })).rejects.toMatchObject({ code: 255 });
        expect(await readFile(path.join(host.hostHome, 'effects'), 'utf8')).toContain('rollout finished');
    });
});

describe('the control server rollout workflow', () => {
    it('rolls out the control server alone and confirms the build its health answer states', async (context) => {
        const host = await createServerHost(context);
        await rollOutControl(context, host, { commit: host.mainCommit });

        expect(await readFile(path.join(host.hostHome, 'effects'), 'utf8')).toBe(
            `rollout role=control commit=${host.mainCommit} source=requested summarized=2\nrollout finished\nsmoke role=control\n`
        );
        const summary = await readFile(host.summaryFile, 'utf8');
        expect(summary).toContain(`Installed on the server before this run: \`${host.previousCommit}\``);
        expect(summary).toContain('Running on control.rallar.intactss.com before this run: `not stated`');
        expect(summary).toContain('`/tmp/rallar-distributed-runs` on the server are deleted');
        expect(summary).toContain(`Running on control.rallar.intactss.com after this run: \`${host.mainCommit}\``);
        const calls = await readFile(path.join(host.hostHome, 'ssh-calls'), 'utf8');
        expect(calls).toContain('root@control.rallar.intactss.com');
        expect(calls).not.toContain('relic.rallar.intactss.com');
        expect(calls).not.toContain(privateKey);
    });

    it('fails when the server answers with another build', async (context) => {
        const host = await createServerHost(context);
        await expect(rollOutControl(context, host, { commit: host.mainCommit, environment: { CONTROL_BUILD: host.previousCommit } }))
            .rejects.toMatchObject({ stderr: expect.stringContaining('control.rallar.intactss.com does not run the requested commit') });
    });

    it('says in a plain sentence that the server refuses the login, and changes nothing', async (context) => {
        const host = await createServerHost(context);
        await expect(rollOutControl(context, host, { commit: host.mainCommit, environment: { REFUSE_LOGIN: '1' } })).rejects.toMatchObject({
            stderr: expect.stringMatching(/Permission denied[^]*::error::Could not sign in to control\.rallar\.intactss\.com.*HETZNER_CONTROL_KNOWN_HOSTS/)
        });
        expect(existsSync(path.join(host.hostHome, 'effects'))).toBe(false);
        expect(existsSync(path.join(host.hostHome, 'rallar-controller'))).toBe(false);
    });

    it('changes nothing on a server whose unit names no build', async (context) => {
        const host = await createServerHost(context);
        await writeFile(path.join(host.hostHome, 'rallar-black-box-control.service'), '\n');

        await expect(rollOutControl(context, host, { commit: host.mainCommit })).rejects.toMatchObject({
            stderr: expect.stringContaining('::error::Could not sign in to control.rallar.intactss.com and read the build its unit names')
        });
        expect(existsSync(path.join(host.hostHome, 'rallar-controller'))).toBe(false);
    });

    it('names its own secrets when they are missing', async (context) => {
        const host = await createServerHost(context);
        await expect(rollOutControl(context, host, { commit: host.mainCommit, privateKey: '' })).rejects.toMatchObject({
            stderr: expect.stringContaining('HETZNER_CONTROL_SSH_PRIVATE_KEY')
        });
        expect(existsSync(path.join(host.hostHome, 'ssh-calls'))).toBe(false);
    });

    it.for(['hetzner-supported-distributed-manifests.yml', 'hetzner-distributed-recipe.yml', 'github-free-distributed-recipe.yml'])(
        'never runs beside %s, which uses this server',
        async (workflow) => {
            const concurrency = await readConcurrency('deploy-hetzner-control.yml');
            expect(concurrency).toEqual(await readConcurrency(workflow));
            expect(concurrency).toMatchObject({ 'cancel-in-progress': false, queue: 'max' });
        }
    );
});

describe('the headless browser workflow', () => {
    async function startWorkers(context: TestContext, host: ServerHost, environment: Readonly<Record<string, string>> = {}): Promise<string> {
        const controller = path.join(host.hostHome, 'rallar-controller');
        await cp(path.join(host.source, 'scripts/hosted-rallar/controller'), controller, { recursive: true });
        await copyFile(path.join(repoRoot, 'scripts/hosted-rallar/controller/rallar-public-rollout.sh'), path.join(controller, 'rallar-public-rollout.sh'));
        await writeFile(path.join(controller, '10-stop-headless-workers.sh'), '#!/usr/bin/env bash\n');
        await writeFile(path.join(controller, '09-start-headless-workers.sh'), '#!/usr/bin/env bash\necho "workers started" >> "$HOST_HOME/effects"\n');
        return await runWorkflowSteps(context, {
            workflow: 'hetzner-headless-browsers.yml',
            job: 'manage',
            stepNames: ['Run headless browser operation'],
            expressions: { 'secrets.HETZNER_HOST': 'api.example.test', 'secrets.HETZNER_USER': 'root', 'inputs.action': 'start' },
            cwd: host.source,
            environment: { ...host.environment, RALLAR_ROLLOUT_BEFORE_HEADLESS_START: 'true', RALLAR_REPO_REF: host.mainCommit, ...environment }
        });
    }

    it('rolls out without the servers\' own log lines in the public log', async (context) => {
        const host = await createServerHost(context);

        expect(await startWorkers(context, host)).not.toContain('private journal line');
        expect(await readFile(path.join(host.hostHome, 'effects'), 'utf8')).toContain('workers started');
        expect(await readFile(path.join(host.hostHome, 'rallar-controller-rollout.log'), 'utf8')).toContain('private journal line');
    });

    it('starts no worker after a failed rollout', async (context) => {
        const host = await createServerHost(context);

        await expect(startWorkers(context, host, { ROLLOUT_EXIT: '7' })).rejects.toMatchObject({ code: 7 });
        expect(await readFile(path.join(host.hostHome, 'effects'), 'utf8')).not.toContain('workers started');
    });

    it('leaves the log of a rollout that still runs as it is, and is refused', async (context) => {
        const host = await createServerHost(context);
        const log = path.join(host.hostHome, 'rallar-controller-rollout.log');
        await writeFile(log, 'the first rollout\n');
        await holdControllerLock(context, host, path.join(repoRoot, 'scripts/hosted-rallar/controller/rallar-controller-lock.sh'));

        await expect(startWorkers(context, host)).rejects.toMatchObject({ stderr: expect.stringContaining('Controller mutation already in progress.') });
        expect(await readFile(log, 'utf8')).toBe('the first rollout\n');
    });
});

describe('the API controller workflow', () => {
    it('has the script that keeps the servers\' own log lines private beside the shared actions', async () => {
        const text = await readFile(path.join(repoRoot, '.github/workflows/deploy-hetzner-controller.yml'), 'utf8');
        const { jobs } = load(text) as {
            readonly jobs: { readonly deploy: { readonly steps: readonly { readonly with?: Readonly<Record<string, string>>; }[]; }; };
        };
        const checkout = jobs.deploy.steps.find((step) => step.with?.path === '.rallar-workflow');

        expect(checkout?.with?.['sparse-checkout'].trim().split('\n')).toEqual(['.github/actions', 'scripts/hosted-rallar/controller']);
    });

    it('connects and copies through the shared actions, taken from the workflow\'s own commit', async (context) => {
        const host = await createServerHost(context);
        await rollOutApi(context, host, { stepNames: ['Configure SSH', 'Copy controller scripts'] });
        expect(await readFile(path.join(host.runnerHome, '.ssh/known_hosts'), 'utf8')).toBe('api.example.test ssh-ed25519 fixture\n');
        expect(await readFile(path.join(host.hostHome, 'ssh-calls'), 'utf8')).toContain('root@api.example.test');
        expect(await readFile(path.join(host.hostHome, 'rallar-controller/source-marker'), 'utf8')).toBe('side');
        expect((await stat(path.join(host.hostHome, 'rallar-controller/08-rollout-controller.sh'))).mode & 0o111).not.toBe(0);
    });

    it('finishes the rollout on the host when the connection is lost', async (context) => {
        const host = await createServerHost(context);
        await rollOutApi(context, host, { stepNames: ['Configure SSH', 'Copy controller scripts', 'Write the rollout settings'] });
        await expect(rollOutApi(context, host, { stepNames: ['Run controlled rollout'], environment: { LOSE_CONNECTION: '1' } }))
            .rejects.toMatchObject({ code: 255 });
        expect(await readFile(path.join(host.hostHome, 'effects'), 'utf8')).toContain('rollout finished');
    });

    it('hands the rollout the invitation code and the administrators, off every command line, and leaves no copy behind', async (context) => {
        const host = await createServerHost(context);
        const output = await rollOutApi(context, host, {
            stepNames: ['Configure SSH', 'Copy controller scripts', 'Write the rollout settings', 'Run controlled rollout']
        });
        expect(await readFile(path.join(host.hostHome, 'invitation-code'), 'utf8')).toBe(invitationCode);
        expect(await readFile(path.join(host.hostHome, 'admin-client-ids'), 'utf8')).toBe(adminClientIds);
        const calls = await readFile(path.join(host.hostHome, 'ssh-calls'), 'utf8');
        for (const secret of [invitationCode, adminClientIds]) {
            expect(calls).not.toContain(secret);
            expect(output).not.toContain(secret);
        }
        await expect(stat(path.join(host.hostHome, 'rallar-controller-rollout.env'))).rejects.toMatchObject({ code: 'ENOENT' });
    });
});

describe('the settings a server gets from GitHub secrets', () => {
    const rollouts = {
        api: (context: TestContext, host: ServerHost) =>
            rollOutApi(context, host, {
                stepNames: ['Configure SSH', 'Copy controller scripts', 'Hand over the server settings', 'Write the rollout settings', 'Run controlled rollout']
            }),
        control: (context: TestContext, host: ServerHost) => rollOutControl(context, host, { commit: host.mainCommit }),
        games: (context: TestContext, host: ServerHost) => rollOutGames(context, host, { commit: host.mainCommit })
    };

    /** Reads the settings as the rollout does. */
    async function readSettings(context: TestContext, file: string): Promise<readonly string[]> {
        expect((await stat(file)).mode & 0o777).toBe(0o600);
        const { stdout } = await runOwnedTestProcess(context, {
            executable: 'bash',
            args: [
                '-euc',
                'source "$1"; printf "%s\\0" "$RALLAR_DATABASE_BACKUP_SETTINGS" "$RALLAR_ALERTS_URL" "$RALLAR_ALERTS_HEARTBEAT_URL"',
                'bash',
                file
            ],
            options: {}
        });
        return stdout.split('\0').slice(0, -1);
    }

    it.for(['api', 'control', 'games'] as const)(
        'reach the rollout of the role %s in a file of its own, and no log, argument or environment',
        async (role, context) => {
            const host = await createServerHost(context);
            const output = await rollouts[role](context, host);

            expect(await readSettings(context, path.join(host.hostHome, 'received-settings')))
                .toEqual([role === 'control' ? '' : backupSettings, alertsUrl, heartbeatUrls[role]]);
            expect(existsSync(path.join(host.hostHome, 'rallar-controller/server-settings.env'))).toBe(false);
            const shown = output.split('\n').filter((line) => !line.startsWith('::add-mask::')).join('\n');
            const calls = await readFile(path.join(host.hostHome, 'ssh-calls'), 'utf8');
            const environment = await readFile(path.join(host.hostHome, 'rollout-environment'), 'utf8');
            for (const place of [shown, calls, environment]) {
                expect(place).not.toMatch(/fixture-bucket|secret-key|fixture-key|fixture-token|outside\.example/);
            }
        }
    );

    // GitHub masks a secret of several lines line by line, so a value without its name would show.
    it('are masked value by value', async (context) => {
        const host = await createServerHost(context);
        const masks = (await rollouts.games(context, host)).split('\n').filter((line) => line.startsWith('::add-mask::'));

        expect(masks).toEqual(['fixture-bucket', 'fixture\'secret-key', 'fixture-key'].map((value) => `::add-mask::${value}`));
    });

    it('leave no copy behind when the rollout fails', async (context) => {
        const host = await createServerHost(context);
        await expect(rollOutGames(context, host, { commit: host.mainCommit, environment: { ROLLOUT_EXIT: '7' } })).rejects.toMatchObject({ code: 7 });

        expect(existsSync(path.join(host.hostHome, 'received-settings'))).toBe(true);
        expect(existsSync(path.join(host.hostHome, 'rallar-controller/server-settings.env'))).toBe(false);
    });

    it('go with the automatic rollout of the API as well', async (context) => {
        const host = await createServerHost(context);
        await rollOutApi(context, host, { stepNames: ['Configure SSH', 'Copy controller scripts'] });
        await runWorkflowSteps(context, {
            workflow: 'hetzner-distributed-recipe-runner.yml',
            job: 'run',
            stepNames: ['Hand over the server settings'],
            expressions: {
                'secrets.HETZNER_HOST': 'api.example.test',
                'secrets.HETZNER_USER': 'root',
                'secrets.RALLAR_DATABASE_BACKUP_SETTINGS': backupSettings,
                'secrets.RALLAR_ALERTS_URL': alertsUrl,
                'secrets.RALLAR_ALERTS_HEARTBEAT_URL_API': heartbeatUrls.api
            },
            cwd: host.source,
            environment: host.environment
        });

        expect(await readSettings(context, path.join(host.hostHome, 'rallar-controller/server-settings.env')))
            .toEqual([backupSettings, alertsUrl, heartbeatUrls.api]);
    });
});
