import {
    mkdir,
    mkdtemp,
    readdir,
    readFile,
    rm,
    stat,
    symlink,
    writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import playwrightPackage from 'playwright/package.json';
import {
    describe,
    expect,
    it
} from 'vitest';
import type { TestContext } from 'vitest';

import { isJsonRecordValue } from '../../shared-test/rallar-bb-test/schema/json-schema-validation.ts';

import { runOwnedTestProcess, type OwnedTestProcessOutcome } from './owned-test-process.ts';

interface ControllerSelfTestInput {
    readonly scriptPath: string;
    readonly environment: NodeJS.ProcessEnv;
}

const repoRoot = path.resolve(__dirname, '../../..');
const rolloutScriptPath = path.join(repoRoot, 'scripts/hosted-rallar/controller/08-rollout-controller.sh');

const distributedRunnerWorkflowPath = '.github/workflows/hetzner-distributed-recipe-runner.yml';

async function runControllerSelfTest(context: TestContext, input: ControllerSelfTestInput): Promise<OwnedTestProcessOutcome> {
    return await runOwnedTestProcess(context, {
        executable: 'bash',
        args: [input.scriptPath],
        options: { env: { PATH: process.env.PATH, LANG: 'C', LC_ALL: 'C', ...input.environment } }
    });
}

// Hetzner controller orchestration owns the remaining deployment/source-binding checks.
// Replace each supplementary source check when an isolated entrypoint test proves its admission or deployment risk.
describe('Hetzner controller contracts and effects', () => {
    it('provides a provider-neutral wait script for externally started control agents', async () => {
        const script = await readFile(
            path.join(repoRoot, 'scripts/hosted-rallar/controller/16-wait-for-control-agents.sh'),
            'utf8'
        );

        expect(script).toContain('RALLAR_BLACK_BOX_AGENT_START_INDEX');
        expect(script).toContain(
            'RALLAR_BLACK_BOX_CONTROL_READ_TOKEN="${RALLAR_BLACK_BOX_CONTROL_READ_TOKEN:-${RALLAR_BLACK_BOX_CONTROL_TOKEN:-}}"'
        );
        expect(script).toContain('Authorization: Bearer ${RALLAR_BLACK_BOX_CONTROL_READ_TOKEN}');
        expect(script).toContain('Timed out waiting for external control agents');
        expect(script).not.toContain('systemctl is-active');
    });

    it('writes workflow-provided headless env values when restarting browsers', async () => {
        const workflow = await readFile(
            path.join(repoRoot, '.github/workflows/hetzner-headless-browsers.yml'),
            'utf8'
        );

        expect(workflow).toMatch(
            /restart\)[\s\S]*RALLAR_WRITE_HEADLESS_ENV=1 \.\/09-start-headless-workers\.sh/
        );
        expect(workflow).toContain(
            'RALLAR_BLACK_BOX_CONTROL_READ_TOKEN: ${{ secrets.RALLAR_BLACK_BOX_CONTROL_READ_TOKEN || secrets.RALLAR_BLACK_BOX_CONTROL_TOKEN }}'
        );
        expect(workflow).not.toContain('RALLAR_WRITE_HEADLESS_ENV=0 ./11-restart-headless-workers.sh');
    });

    it.each([
        { action: 'start', rollout_before_start: true, scripts: 'older-commit' },
        { action: 'restart', rollout_before_start: true, scripts: 'older-commit' },
        { action: 'start', rollout_before_start: false, scripts: '' },
        { action: 'stop', rollout_before_start: true, scripts: '' },
        { action: 'status', rollout_before_start: true, scripts: '' }
    ])('takes the scripts of the commit it rolls out ($action, rollout $rollout_before_start), and its own otherwise', async ({ scripts, ...inputs }) => {
        const workflow = await readFile(path.join(repoRoot, '.github/workflows/hetzner-headless-browsers.yml'), 'utf8');
        const ref = /uses: actions\/checkout@v7\n\s+with:\n\s+ref: \$\{\{ (.*) \}\}\n/.exec(workflow)?.[1];

        // An empty ref is the commit the workflow was started from.
        expect(ref === undefined ? '' : runInNewContext(ref, { inputs: { ...inputs, ref: 'older-commit' } })).toBe(scripts);
    });

    it('mints per-agent run tokens for regular headless browser starts', async () => {
        const workflow = await readFile(
            path.join(repoRoot, '.github/workflows/hetzner-headless-browsers.yml'),
            'utf8'
        );

        expect(workflow).toContain('name: Mint per-agent control run tokens');
        expect(workflow).toContain('if: inputs.action == \'start\' || inputs.action == \'restart\'');
        expect(workflow).toContain(
            'RALLAR_BLACK_BOX_CONTROL_AUTH_TOKEN: ${{ secrets.RALLAR_BLACK_BOX_CONTROL_READ_TOKEN || secrets.RALLAR_BLACK_BOX_CONTROL_TOKEN }}'
        );
        expect(workflow).toContain('control_http_url_from_control_url()');
        expect(workflow).toContain(
            'RALLAR_BLACK_BOX_RUN_ID="${RALLAR_BLACK_BOX_RUN_ID:-hetzner-headless-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}}"'
        );
        expect(workflow).toContain('/runs/${encoded_run_id}/agents/${encoded_agent_id}/tokens');
        expect(workflow).toContain('RALLAR_BLACK_BOX_AGENT_${local_index}_CONTROL_TOKEN');
        expect(workflow).toContain(
            'printf \'%s=%s\\n\' "${env_key}" "$(quote "${token}")" >> "${env_file}"'
        );
    });

    it('defaults to a TLS control URL for distributed-run admin API calls', async (context) => {
        const workflow = await readFile(path.join(repoRoot, distributedRunnerWorkflowPath), 'utf8');
        const { stdout } = await runOwnedTestProcess(context, {
            executable: 'bash',
            args: [
                '-c',
                'source "$1"; control_url /distributed-runs',
                'bash',
                path.join(repoRoot, 'scripts/hosted-rallar/controller/rallar-control-server.sh')
            ],
            options: { env: { PATH: process.env.PATH } }
        });

        expect(stdout).toBe('https://control.rallar.intactss.com/distributed-runs');
        expect(workflow).toContain('control_http_url:');
        expect(workflow).toContain('default: https://control.rallar.intactss.com');
        expect(workflow).toContain('RALLAR_CONTROL_HTTP_URL: ${{ inputs.control_http_url }}');
        expect(workflow).toContain(
            'printf \'RALLAR_CONTROL_HTTP_URL=%s\\n\' "$(quote "${RALLAR_CONTROL_HTTP_URL}")"'
        );
    });

    it('configures SSH keepalives for long Hetzner workflow operations', async () => {
        const distributedWorkflow = await readFile(
            path.join(repoRoot, distributedRunnerWorkflowPath),
            'utf8'
        );
        const headlessWorkflow = await readFile(
            path.join(repoRoot, '.github/workflows/hetzner-headless-browsers.yml'),
            'utf8'
        );

        for (const workflow of [distributedWorkflow, headlessWorkflow]) {
            expect(workflow).toContain('Host *');
            expect(workflow).toContain('ServerAliveInterval 30');
            expect(workflow).toContain('ServerAliveCountMax 20');
            expect(workflow).toContain('TCPKeepAlive yes');
        }
    });

    it('installs and executes controller scripts from the logged-in user home directory', async () => {
        const workflowPaths = [
            distributedRunnerWorkflowPath,
            '.github/workflows/hetzner-headless-browsers.yml'
        ];

        for (const workflowPath of workflowPaths) {
            const workflow = await readFile(path.join(repoRoot, workflowPath), 'utf8');

            expect(workflow).toContain('rallar_script_dir="${HOME}/rallar-controller"');
            expect(workflow).toContain('"${HETZNER_USER}@${HETZNER_HOST}:~/rallar-controller/"');
            expect(workflow).toContain(
                'ln -sf "${rallar_script_dir}/15-logs.sh" /usr/local/bin/rallar-logs'
            );
            expect(workflow).toContain('cd "${HOME}/rallar-controller"');
            expect(workflow).not.toMatch(/\/tmp\/rallar-controller(?:\/|\s|'|"|$)/);
        }
    });

    it('passes and waits on stable headless worker shard agent ranges', async () => {
        const workflow = await readFile(
            path.join(repoRoot, '.github/workflows/hetzner-headless-browsers.yml'),
            'utf8'
        );
        const runnerWorkflow = await readFile(
            path.join(repoRoot, distributedRunnerWorkflowPath),
            'utf8'
        );
        const script = await readFile(
            path.join(repoRoot, 'scripts/hosted-rallar/controller/09-start-headless-workers.sh'),
            'utf8'
        );

        expect(workflow).not.toContain('agent_start_index:');
        expect(workflow).toContain(
            'RALLAR_BLACK_BOX_AGENT_START_INDEX: ${{ vars.RALLAR_BLACK_BOX_AGENT_START_INDEX || \'1\' }}'
        );
        expect(runnerWorkflow).not.toContain(
            'RALLAR_BLACK_BOX_AGENT_START_INDEX: ${{ vars.RALLAR_BLACK_BOX_AGENT_START_INDEX || \'1\' }}'
        );
        expect(runnerWorkflow).toContain('RALLAR_BLACK_BOX_AGENT_START_INDEX: \'1\'');
        expect(script).toContain(
            'RALLAR_BLACK_BOX_AGENT_START_INDEX="${RALLAR_BLACK_BOX_AGENT_START_INDEX:-1}"'
        );
        expect(script).toContain('RALLAR_BLACK_BOX_CONTROL_READ_TOKEN');
        expect(script).toContain(
            'read_token="${RALLAR_BLACK_BOX_CONTROL_READ_TOKEN:-${RALLAR_BLACK_BOX_CONTROL_TOKEN:-}}"'
        );
        expect(script).toContain('curl "${curl_args[@]}" "${snapshot_url}"');
        expect(script).toContain('RALLAR_BLACK_BOX_AGENT_START_INDEX');
        expect(script).toContain('agent_start="${RALLAR_BLACK_BOX_AGENT_START_INDEX}"');
        expect(script).toContain('agent_end="$((agent_start + expected - 1))"');
        expect(script).toContain('select(.connected == true and (.agentId | startswith($prefix))');
        expect(script).toContain('($ordinal >= $start and $ordinal <= $end)');
    });

    it('cleans rollout transient disk pressure before installing dependencies', async (context) => {
        const tmp = await mkdtemp(path.join(tmpdir(), 'rallar-rollout-cleanup-'));
        context.onTestFinished(() => rm(tmp, { recursive: true, force: true }));
        const artifactDir = path.join(tmp, 'distributed-runs');
        const npmCacheDir = path.join(tmp, 'npm-cache');
        const npmLogDir = path.join(tmp, 'npm-logs');
        const controlStateDir = path.join(tmp, 'control-state');
        const playwrightTmpDir = path.join(tmp, 'playwright_chromiumdev_profile-old');

        await mkdir(path.join(artifactDir, 'old-run'), { recursive: true });
        await mkdir(npmCacheDir, { recursive: true });
        await mkdir(npmLogDir, { recursive: true });
        await mkdir(controlStateDir, { recursive: true });
        await mkdir(playwrightTmpDir, { recursive: true });
        await writeFile(path.join(artifactDir, 'old-run/report.json'), '{}\n');
        await writeFile(path.join(npmCacheDir, 'cache-entry'), 'cache\n');
        await writeFile(path.join(npmLogDir, 'debug.log'), 'log\n');
        await writeFile(path.join(controlStateDir, 'control-snapshot.json'), '{}\n');
        await writeFile(path.join(controlStateDir, 'control-snapshot.json.tmp-123'), '{}\n');
        await writeFile(path.join(playwrightTmpDir, 'LOCK'), 'profile\n');
        const rolloutScript = await readFile(rolloutScriptPath, 'utf8');
        const { stdout } = await runControllerSelfTest(context, {
            scriptPath: rolloutScriptPath,
            environment: {
                RALLAR_CHECKOUT_DIR: path.join(tmp, 'checkout'),
                RALLAR_BUILDS_DIR: path.join(tmp, 'releases'),
                RALLAR_SYSTEMD_UNIT_DIR: tmp,
                RALLAR_DISTRIBUTED_ARTIFACT_DIR: artifactDir,
                RALLAR_ROLLOUT_NPM_CACHE_DIR: npmCacheDir,
                RALLAR_ROLLOUT_NPM_LOG_DIR: npmLogDir,
                RALLAR_ROLLOUT_CONTROL_STATE_DIR: controlStateDir,
                RALLAR_ROLLOUT_TMP_DIR: tmp,
                RALLAR_ROLLOUT_SCRIPT_SELF_TEST: 'cleanup-disk-pressure'
            }
        });

        expect(rolloutScript).toMatch(
            /cleanup_rollout_disk_pressure\s+echo "==> Adding the new build's folder"/
        );
        expect(stdout).toContain('cleanedRolloutDiskPressure=true');
        await expect(stat(path.join(artifactDir, 'old-run'))).rejects.toThrow();
        await expect(stat(npmCacheDir)).rejects.toThrow();
        await expect(stat(npmLogDir)).rejects.toThrow();
        await expect(stat(path.join(controlStateDir, 'control-snapshot.json'))).resolves.toBeTruthy();
        await expect(
            stat(path.join(controlStateDir, 'control-snapshot.json.tmp-123'))
        ).rejects.toThrow();
        await expect(stat(playwrightTmpDir)).rejects.toThrow();
    });

    it('deploys the hosted API with timing and AppInbox phase timing logs only when server timing is selected, and keeps them through the rollout env sanitizer', async (context) => {
        const deployScript = await readFile(
            path.join(repoRoot, 'scripts/hosted-rallar/controller/02-deploy-controller.sh'),
            'utf8'
        );
        expect(deployScript).toContain('\nRALLAR_TIMING_LOGS=${RALLAR_API_TIMING_LOGS}\n');
        expect(deployScript).toContain('\nRALLAR_APP_INBOX_PHASE_TIMING=${RALLAR_API_APP_INBOX_PHASE_TIMING}\n');

        const directory = await mkdtemp(path.join(tmpdir(), 'rallar-api-env-sanitize-'));
        context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
        const envFile = path.join(directory, 'api-v1.env');
        await writeFile(
            envFile,
            [
                'PORT=8080',
                'RALLAR_TIMING_LOGS=1',
                'RALLAR_APP_INBOX_PHASE_TIMING=true',
                'RALLAR_UNEXPECTED_KEY=dropped',
                ''
            ].join('\n')
        );

        const { stdout } = await runControllerSelfTest(context, {
            scriptPath: rolloutScriptPath,
            environment: { RALLAR_API_ENV_FILE: envFile, RALLAR_ROLLOUT_SCRIPT_SELF_TEST: 'normalize-api-environment' }
        });

        expect(stdout).toContain('normalizedApiEnvironment=true');
        // Each replica unit sets its own PORT, so a shared PORT in the env file only misleads and is dropped.
        expect((await readFile(envFile, 'utf8')).trim().split('\n')).toEqual([
            'RALLAR_TIMING_LOGS=1',
            'RALLAR_APP_INBOX_PHASE_TIMING=true',
            'RALLAR_API_CONFIGURATION_PROFILE=prod',
            'RALLAR_ICE_MODE=local'
        ]);
    });

    // Acceptance runs are uninstrumented: the timing lines default on in the API, so the rollout turns them off explicitly.
    it.for([
        { serverTiming: undefined, expected: 'PORT=8080\nRALLAR_TIMING_LOGS=0\nRALLAR_APP_INBOX_PHASE_TIMING=false\n' },
        { serverTiming: 'false', expected: 'PORT=8080\nRALLAR_TIMING_LOGS=0\nRALLAR_APP_INBOX_PHASE_TIMING=false\n' },
        { serverTiming: 'true', expected: 'PORT=8080\nRALLAR_TIMING_LOGS=1\nRALLAR_APP_INBOX_PHASE_TIMING=true\n' }
    ])('writes the API timing env for server timing $serverTiming through the rollout', async ({ serverTiming, expected }, context) => {
        const directory = await mkdtemp(path.join(tmpdir(), 'rallar-api-env-timing-'));
        context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
        const envFile = path.join(directory, 'api-v1.env');
        await writeFile(envFile, 'PORT=8080\nRALLAR_TIMING_LOGS=1\n');

        const { stdout } = await runControllerSelfTest(context, {
            scriptPath: rolloutScriptPath,
            environment: {
                RALLAR_API_ENV_FILE: envFile,
                RALLAR_ROLLOUT_SCRIPT_SELF_TEST: 'write-api-timing-environment',
                ...(serverTiming === undefined ? {} : { RALLAR_API_SERVER_TIMING: serverTiming })
            }
        });

        expect(stdout).toContain('wroteApiTimingEnvironment=true');
        expect(await readFile(envFile, 'utf8')).toBe(expected);
        expect(await readFile(rolloutScriptPath, 'utf8')).toContain('\twrite_api_timing_environment\n');
    });

    it('installs exactly the Bun version rallar-bun-runtime.sh pins and enforces it on deploy and rollout', async () => {
        const installScript = await readFile(
            path.join(repoRoot, 'scripts/hosted-rallar/controller/01-install-runtime.sh'),
            'utf8'
        );
        const runtimeScript = await readFile(
            path.join(repoRoot, 'scripts/hosted-rallar/controller/rallar-bun-runtime.sh'),
            'utf8'
        );
        const deployScript = await readFile(
            path.join(repoRoot, 'scripts/hosted-rallar/controller/02-deploy-controller.sh'),
            'utf8'
        );
        const rolloutScript = await readFile(
            path.join(repoRoot, 'scripts/hosted-rallar/controller/08-rollout-controller.sh'),
            'utf8'
        );

        expect(runtimeScript).toContain('RALLAR_MIN_BUN_VERSION="${RALLAR_MIN_BUN_VERSION:-1.4.4}"');
        expect(installScript).toContain('source "${SCRIPT_DIR}/rallar-bun-runtime.sh"');
        expect(installScript).not.toContain('RALLAR_MIN_BUN_VERSION=');
        expect(installScript).toContain('curl -fsSL https://bun.sh/install | bash -s "bun-v${RALLAR_MIN_BUN_VERSION}"');
        expect(installScript).toContain('require_rallar_min_bun_version');

        for (const script of [deployScript, rolloutScript]) {
            expect(script).toContain('source "${SCRIPT_DIR}/rallar-bun-runtime.sh"');
            expect(script).toMatch(/require_command bun[\s\S]*require_rallar_min_bun_version/);
        }
    });

    it('isolates Ubuntu, NodeSource, and Caddy apt repository profiles', async (context) => {
        const tmp = await mkdtemp(path.join(tmpdir(), 'rallar-apt-profiles-'));
        context.onTestFinished(() => rm(tmp, { recursive: true, force: true }));
        const ubuntuSource = path.join(tmp, 'ubuntu.sources');
        const nodeSource = path.join(tmp, 'nodesource.list');
        const caddySource = path.join(tmp, 'caddy-stable.list');
        await Promise.all([
            writeFile(ubuntuSource, 'Types: deb\nURIs: http://archive.ubuntu.com/ubuntu\n'),
            writeFile(nodeSource, 'deb https://deb.nodesource.com/node_24.x nodistro main\n'),
            writeFile(
                caddySource,
                'deb https://dl.cloudsmith.io/public/caddy/stable/deb/debian any-version main\n'
            )
        ]);

        const scriptPath = path.join(repoRoot, 'scripts/hosted-rallar/controller/rallar-apt-sources.sh');
        await runControllerSelfTest(context, {
            scriptPath: scriptPath,
            environment: {
                RALLAR_APT_CADDY_SOURCE_FILE: caddySource,
                RALLAR_APT_NODESOURCE_FILE: nodeSource,
                RALLAR_APT_PROFILE_OUTPUT_DIR: tmp,
                RALLAR_APT_SOURCES_SELF_TEST: 'profiles',
                RALLAR_APT_UBUNTU_SOURCES_FILE: ubuntuSource
            }
        });

        const ubuntuParts = await readdir(path.join(tmp, 'ubuntu.conf.d'));
        const nodeParts = await readdir(path.join(tmp, 'nodesource.conf.d'));
        const caddyParts = await readdir(path.join(tmp, 'caddy.conf.d'));
        expect(ubuntuParts).toEqual(['ubuntu.sources']);
        expect(nodeParts.sort()).toEqual(['nodesource.list', 'ubuntu.sources']);
        expect(caddyParts.sort()).toEqual(['caddy-stable.list', 'ubuntu.sources']);

        const nodeConfig = await readFile(path.join(tmp, 'nodesource.conf'), 'utf8');
        const caddyConfig = await readFile(path.join(tmp, 'caddy.conf'), 'utf8');
        expect(nodeConfig).not.toContain('caddy.conf.d');
        expect(caddyConfig).not.toContain('nodesource.conf.d');
        expect(nodeConfig).toContain('Acquire::Retries "3";');
        expect(caddyConfig).toContain('Acquire::Retries "3";');
    });

    it('accepts newer Bun versions while rejecting versions below the Hetzner minimum', async (context) => {
        const scriptPath = path.join(repoRoot, 'scripts/hosted-rallar/controller/rallar-bun-runtime.sh');

        const { stdout } = await runControllerSelfTest(context, {
            scriptPath: scriptPath,
            environment: {
                RALLAR_BUN_RUNTIME_SELF_TEST: 'version-check',
                RALLAR_BUN_SELF_TEST_VERSION: '1.5.0',
                RALLAR_MIN_BUN_VERSION: '1.4.4'
            }
        });
        expect(stdout).toContain('bunVersionOk=true');

        await expect(
            runControllerSelfTest(context, {
                scriptPath: scriptPath,
                environment: {
                    RALLAR_BUN_RUNTIME_SELF_TEST: 'version-check',
                    RALLAR_BUN_SELF_TEST_VERSION: '1.2.0',
                    RALLAR_MIN_BUN_VERSION: '1.4.4'
                }
            })
        ).rejects.toMatchObject({
            stderr: expect.stringContaining('Bun 1.4.4 or newer required; found 1.2.0')
        });
    });

    // Every build has a folder of its own, so the clone stays on whatever commit it had.
    it('validates the deployed ref by its own commit while the clone is on an older one', async (context) => {
        const tmp = await mkdtemp(path.join(tmpdir(), 'rallar-deployment-readiness-clone-'));
        context.onTestFinished(() => rm(tmp, { recursive: true, force: true }));
        const source = path.join(tmp, 'source');
        const clone = path.join(tmp, 'clone');
        const git = (args: readonly string[]) =>
            runOwnedTestProcess(context, {
                executable: 'git',
                args: ['-c', 'user.name=Test User', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args],
                options: {}
            });
        const commit = async (playwrightVersion: string) => {
            await writeFile(
                path.join(source, 'package-lock.json'),
                JSON.stringify({ packages: { 'node_modules/playwright': { version: playwrightVersion } } })
            );
            await git(['-C', source, 'add', '--all']);
            await git(['-C', source, 'commit', '--quiet', '-m', playwrightVersion]);
        };
        await git(['init', '--quiet', '--initial-branch=main', source]);
        await commit('1.0.0');
        await git(['clone', '--quiet', source, clone]);
        await commit('2.0.0');
        await git(['-C', clone, 'fetch', '--quiet']);
        const build = path.join(tmp, 'build');
        await git(['-C', clone, 'worktree', 'add', '--quiet', '--detach', build, 'origin/main']);
        await mkdir(path.join(tmp, 'browsers/active'), { recursive: true });
        const environment = {
            RALLAR_BLACK_BOX_BROWSER_ENGINE: 'chromium',
            RALLAR_DEPLOYMENT_READINESS_PATH: path.join(tmp, 'readiness.json'),
            RALLAR_DEPLOYMENT_REF: 'main',
            RALLAR_PLAYWRIGHT_ROOT: path.join(tmp, 'browsers'),
            RALLAR_READINESS_OS_ID: 'ubuntu',
            RALLAR_READINESS_OS_VERSION: '24.04'
        };
        const scriptPath = path.join(repoRoot, 'scripts/hosted-rallar/controller/rallar-deployment-readiness.sh');
        await runControllerSelfTest(context, {
            scriptPath,
            environment: { ...environment, RALLAR_CHECKOUT_DIR: build, RALLAR_DEPLOYMENT_READINESS_SELF_TEST: 'round-trip' }
        });

        const { stdout } = await runControllerSelfTest(context, {
            scriptPath,
            environment: { ...environment, RALLAR_CHECKOUT_DIR: clone, RALLAR_DEPLOYMENT_READINESS_SELF_TEST: 'validate' }
        });

        expect(stdout).toContain('deploymentReadiness=valid');
    });

    it('writes and validates a complete deployment-readiness stamp', async (context) => {
        const tmp = await mkdtemp(path.join(tmpdir(), 'rallar-deployment-readiness-'));
        context.onTestFinished(() => rm(tmp, { recursive: true, force: true }));
        const readinessPath = path.join(tmp, 'deployment-readiness.json');
        const browserRoot = path.join(tmp, 'browsers');
        const browserVersionPath = `versions/${playwrightPackage.version}-chromium-test`;
        const browserDir = path.join(browserRoot, browserVersionPath);
        const { stdout: commitOutput } = await runOwnedTestProcess(context, {
            executable: 'git',
            args: ['rev-parse', 'HEAD'],
            options: {
                cwd: repoRoot
            }
        });
        const commitSha = commitOutput.trim();
        await mkdir(browserDir, { recursive: true });
        await symlink(browserVersionPath, path.join(browserRoot, 'active'));

        const scriptPath = path.join(
            repoRoot,
            'scripts/hosted-rallar/controller/rallar-deployment-readiness.sh'
        );
        const { stdout } = await runControllerSelfTest(context, {
            scriptPath: scriptPath,
            environment: {
                RALLAR_BLACK_BOX_BROWSER_ENGINE: 'chromium',
                RALLAR_CHECKOUT_DIR: repoRoot,
                RALLAR_DEPLOYMENT_READINESS_PATH: readinessPath,
                RALLAR_DEPLOYMENT_READINESS_SELF_TEST: 'round-trip',
                RALLAR_DEPLOYMENT_REF: commitSha,
                RALLAR_PLAYWRIGHT_ROOT: browserRoot,
                RALLAR_READINESS_OS_ID: 'ubuntu',
                RALLAR_READINESS_OS_VERSION: '24.04'
            }
        });

        const readiness: unknown = JSON.parse(await readFile(readinessPath, 'utf8'));
        if (!isJsonRecordValue(readiness)) {
            throw new Error('Deployment readiness must be a JSON object.');
        }
        expect(readiness).toEqual({
            schemaVersion: 1,
            deployedCommit: commitSha,
            packageLockSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
            playwrightVersion: playwrightPackage.version,
            browserEngine: 'chromium',
            browserPath: path.join(browserRoot, 'active'),
            browserStatus: 'passed',
            operatingSystemId: 'ubuntu',
            operatingSystemVersion: '24.04',
            apiHealthStatus: 'passed',
            controlHealthStatus: 'passed',
            publicHealthStatus: 'passed',
            verifiedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/)
        });
        expect(stdout).toContain('deploymentReadiness=valid');

        const invalidValues = [
            ['packageLockSha256', '0'.repeat(64)],
            ['playwrightVersion', '0.0.0'],
            ['browserEngine', 'firefox'],
            ['browserPath', path.join(browserRoot, 'other')],
            ['browserStatus', 'failed'],
            ['operatingSystemId', 'debian'],
            ['operatingSystemVersion', '23.10'],
            ['apiHealthStatus', 'failed'],
            ['controlHealthStatus', 'failed'],
            ['publicHealthStatus', 'failed']
        ] as const;
        for (const [field, value] of invalidValues) {
            await writeFile(readinessPath, `${JSON.stringify({ ...readiness, [field]: value })}\n`);
            await expect(
                runControllerSelfTest(context, {
                    scriptPath: scriptPath,
                    environment: {
                        RALLAR_BLACK_BOX_BROWSER_ENGINE: 'chromium',
                        RALLAR_CHECKOUT_DIR: repoRoot,
                        RALLAR_DEPLOYMENT_READINESS_PATH: readinessPath,
                        RALLAR_DEPLOYMENT_READINESS_SELF_TEST: 'validate',
                        RALLAR_DEPLOYMENT_REF: commitSha,
                        RALLAR_PLAYWRIGHT_ROOT: browserRoot,
                        RALLAR_READINESS_OS_ID: 'ubuntu',
                        RALLAR_READINESS_OS_VERSION: '24.04'
                    }
                }),
                `invalid readiness field ${field}`
            ).rejects.toMatchObject({
                stderr: expect.stringContaining('Deployment readiness stamp does not match')
            });
        }
        await writeFile(readinessPath, `${JSON.stringify(readiness)}\n`);

        await expect(
            runControllerSelfTest(context, {
                scriptPath: scriptPath,
                environment: {
                    RALLAR_BLACK_BOX_BROWSER_ENGINE: 'chromium',
                    RALLAR_CHECKOUT_DIR: repoRoot,
                    RALLAR_DEPLOYMENT_READINESS_PATH: readinessPath,
                    RALLAR_DEPLOYMENT_READINESS_SELF_TEST: 'validate',
                    RALLAR_DEPLOYMENT_REF: '0000000000000000000000000000000000000000',
                    RALLAR_PLAYWRIGHT_ROOT: browserRoot,
                    RALLAR_READINESS_OS_ID: 'ubuntu',
                    RALLAR_READINESS_OS_VERSION: '24.04'
                }
            })
        ).rejects.toMatchObject({
            stderr: expect.stringContaining('Deployment readiness stamp does not match')
        });
    });

    it('exercises controller script helper behavior without contacting Hetzner', async (context) => {
        const scriptPath = path.join(
            repoRoot,
            'scripts/hosted-rallar/controller/14-run-distributed-recipe.sh'
        );

        const { stdout } = await runControllerSelfTest(context, {
            scriptPath: scriptPath,
            environment: {
                RALLAR_DISTRIBUTED_SCRIPT_SELF_TEST: '1'
            }
        });

        expect(stdout).toContain('encoded=run%2Fwith%20space');
        expect(stdout).toContain('safe_artifact=dist-run-with-space');
        expect(stdout).toContain('safe_bundle=events.jsonl');
        expect(stdout).toContain('unsafe_bundle=rejected');
    });
});
