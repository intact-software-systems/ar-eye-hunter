import { chmod, cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TestContext } from 'vitest';

import { runOwnedTestProcess, type OwnedTestProcessOutcome } from './owned-test-process.ts';
import { readControllerWorkflow } from './read-controller-workflow.ts';

const repoRoot = path.resolve(__dirname, '../../..');
const scriptPath = path.join(repoRoot, 'scripts/hosted-rallar/controller/13-configure-turn.sh');

const CLOUDFLARE_PAIR = { CLOUDFLARE_TURN_KEY_ID: 'turn-key', CLOUDFLARE_TURN_API_TOKEN: 'synthetic-cloudflare-token' };
const METERED_PAIR = { METERED_APP_NAME: 'metered-app', METERED_API_KEY: 'synthetic-metered-key' };
const NO_PROVIDER_VALUES = {
    CLOUDFLARE_TURN_KEY_ID: '',
    CLOUDFLARE_TURN_API_TOKEN: '',
    METERED_APP_NAME: '',
    METERED_API_KEY: ''
};

describe('configure TURN Hetzner script', () => {
    it('writes a root-only env file, keeps secrets out of output and restarts every API replica', async (context) => {
        const { etcDir, secretFile } = await createFixture(context);
        const systemctlLog = path.join(etcDir, '../systemctl.log');
        const fakeSystemctl = await writeExecutable(
            path.join(etcDir, '../systemctl'),
            'printf "%s\\n" "$*" >> "$SYSTEMCTL_LOG"\n'
        );

        const result = await runScript(context, etcDir, {
            ...CLOUDFLARE_PAIR,
            ...METERED_PAIR,
            RALLAR_RESTART_SERVICE: '1',
            RALLAR_SYSTEMCTL_BIN: fakeSystemctl,
            SYSTEMCTL_LOG: systemctlLog
        });

        expect(result.stdout + result.stderr).not.toContain('synthetic-');
        expect((await stat(secretFile)).mode & 0o777).toBe(0o600);
        // Each replica reads the secret file only at start, so a rotation restarts every replica.
        await expect(readFile(systemctlLog, 'utf8')).resolves.toBe(
            'restart rallar-api-v1.service rallar-api-v1-2.service rallar-api-v1-3.service\n'
        );
    });

    it.for([
        { name: 'Metered alone', existing: '', given: METERED_PAIR, expected: { ...METERED_PAIR, RALLAR_ICE_MODE: 'metered' } },
        { name: 'Cloudflare alone', existing: '', given: CLOUDFLARE_PAIR, expected: { ...CLOUDFLARE_PAIR, RALLAR_ICE_MODE: 'cloudflare' } },
        {
            name: 'both',
            existing: '',
            given: { ...CLOUDFLARE_PAIR, ...METERED_PAIR },
            expected: { ...CLOUDFLARE_PAIR, ...METERED_PAIR, RALLAR_ICE_MODE: 'cloudflare' }
        },
        {
            name: 'Cloudflare beside the Metered pair of the file',
            existing: 'RALLAR_ICE_MODE=metered\nMETERED_APP_NAME=prior-app\nMETERED_API_KEY=prior-key\n',
            given: CLOUDFLARE_PAIR,
            expected: { METERED_APP_NAME: 'prior-app', METERED_API_KEY: 'prior-key', ...CLOUDFLARE_PAIR, RALLAR_ICE_MODE: 'cloudflare' }
        },
        {
            name: 'a rotated Metered pair without leaving Cloudflare',
            existing: 'RALLAR_ICE_MODE=cloudflare\nCLOUDFLARE_TURN_KEY_ID=prior-id\nCLOUDFLARE_TURN_API_TOKEN=prior-token\n' +
                'METERED_APP_NAME=prior-app\nMETERED_API_KEY=prior-key\n',
            given: METERED_PAIR,
            expected: {
                CLOUDFLARE_TURN_KEY_ID: 'prior-id',
                CLOUDFLARE_TURN_API_TOKEN: 'prior-token',
                ...METERED_PAIR,
                RALLAR_ICE_MODE: 'cloudflare'
            }
        },
        {
            name: 'Metered without the blank Cloudflare values of the file',
            existing: 'CLOUDFLARE_TURN_KEY_ID=\nCLOUDFLARE_TURN_API_TOKEN=prior-token\nCLOUDFLARE_TURN_API_TOKEN=\n',
            given: METERED_PAIR,
            expected: { ...METERED_PAIR, RALLAR_ICE_MODE: 'metered' }
        },
        {
            name: 'Cloudflare without the blank Metered values of the file',
            existing: 'METERED_APP_NAME=\nMETERED_API_KEY=\n',
            given: CLOUDFLARE_PAIR,
            expected: { ...CLOUDFLARE_PAIR, RALLAR_ICE_MODE: 'cloudflare' }
        }
    ])('configures $name', async ({ existing, given, expected }, context) => {
        const { etcDir, secretFile } = await createFixture(context, `RALLAR_AUTH_CREDENTIAL_SECRET=prior-secret\n${existing}`);

        await runScript(context, etcDir, given);

        await expect(readFile(secretFile, 'utf8')).resolves.toBe(
            toAssignments({ RALLAR_AUTH_CREDENTIAL_SECRET: 'prior-secret', ...expected })
        );
    });

    it.for([
        { name: 'both pairs', answers: ['turn-key', 'token', 'app', 'key'], mode: 'cloudflare' },
        { name: 'only Metered when Cloudflare is skipped', answers: ['', 'app', 'key'], mode: 'metered' }
    ])('prompts for $name without exposing a secret', async ({ answers, mode }, context) => {
        const { etcDir, secretFile } = await createFixture(context);

        const result = await runScript(context, etcDir, {}, answers);

        const written = await readFile(secretFile, 'utf8');
        expect(written).toContain(`RALLAR_ICE_MODE=${mode}\n`);
        expect(written).toContain('METERED_APP_NAME=app\nMETERED_API_KEY=key\n');
        expect(written.includes('CLOUDFLARE_TURN_KEY_ID=turn-key\nCLOUDFLARE_TURN_API_TOKEN=token\n')).toBe(mode === 'cloudflare');
        expect(result.stdout).not.toMatch(/=(token|key)$/mu);
    });

    it.for([
        { name: 'half a Cloudflare pair', given: { CLOUDFLARE_TURN_KEY_ID: 'turn-key' }, answers: [], message: 'or neither' },
        { name: 'half a pair beside a whole one', given: { ...CLOUDFLARE_PAIR, METERED_API_KEY: 'key' }, answers: [], message: 'or neither' },
        { name: 'a value with whitespace', given: { ...METERED_PAIR, METERED_APP_NAME: 'two words' }, answers: [], message: 'simple unquoted' },
        { name: 'a prompted value with whitespace', given: {}, answers: ['', 'app', 'two words'], message: 'simple unquoted' },
        { name: 'no values at all', given: {}, answers: ['', ''], message: 'No TURN provider values' }
    ])('refuses $name without replacing the file', async ({ given, answers, message }, context) => {
        const original = 'RALLAR_AUTH_CREDENTIAL_SECRET=prior-secret\n';
        const { etcDir, secretFile } = await createFixture(context, original);

        await expect(runScript(context, etcDir, given, answers)).rejects.toMatchObject({ stderr: expect.stringContaining(message) });

        expect(await readFile(secretFile, 'utf8')).toBe(original);
    });

    it.for([
        { name: 'an unsupported assignment', original: 'RALLAR_AUTH_CREDENTIAL_SECRET="quoted"\n', message: 'Unsupported assignment' },
        { name: 'half a Cloudflare pair', original: 'CLOUDFLARE_TURN_KEY_ID=prior-id\n', message: 'only one of CLOUDFLARE_TURN_KEY_ID' }
    ])('refuses an existing file with $name and leaves no temporary file', async ({ original, message }, context) => {
        const { etcDir, secretFile } = await createFixture(context, original);

        await expect(runScript(context, etcDir, METERED_PAIR)).rejects.toMatchObject({ stderr: expect.stringContaining(message) });

        expect(await readFile(secretFile, 'utf8')).toBe(original);
        expect(await readdir(etcDir)).toEqual(['api-v1.secrets.env']);
    });

    it('refuses an unreadable secret path without replacing it', async (context) => {
        const { etcDir, secretFile } = await createFixture(context);
        await mkdir(secretFile);

        await expect(runScript(context, etcDir, METERED_PAIR)).rejects.toThrow();

        expect((await stat(secretFile)).isDirectory()).toBe(true);
        expect(await readdir(etcDir)).toEqual(['api-v1.secrets.env']);
    });
});

describe('TURN secrets step of the Hetzner rollout', () => {
    it.for([
        { name: 'nothing when no secret is set', given: {}, expected: {} },
        { name: 'Metered', given: METERED_PAIR, expected: { ...METERED_PAIR, RALLAR_ICE_MODE: 'metered' } },
        {
            name: 'both providers',
            given: { ...METERED_PAIR, ...CLOUDFLARE_PAIR },
            expected: { ...CLOUDFLARE_PAIR, ...METERED_PAIR, RALLAR_ICE_MODE: 'cloudflare' }
        }
    ])('writes $name on the server when the requested ref is older than the script', async ({ given, expected }, context) => {
        const fixture = await createSyncFixture(context);

        const result = await runSyncStep(context, fixture, given);

        expect(result.stdout + result.stderr).not.toContain('synthetic-');
        expect(await readFile(fixture.secretFile, 'utf8')).toBe(toAssignments({ RALLAR_AUTH_CREDENTIAL_SECRET: 'prior-secret', ...expected }));
        await expectNothingLeftBehind(fixture);
    });

    it('stops before it reaches the server when a pair is incomplete', async (context) => {
        const fixture = await createSyncFixture(context);

        await expect(runSyncStep(context, fixture, { ...METERED_PAIR, CLOUDFLARE_TURN_KEY_ID: 'turn-key' })).rejects.toMatchObject({
            stderr: expect.stringContaining('Set both CLOUDFLARE_TURN_KEY_ID and CLOUDFLARE_TURN_API_TOKEN, or leave both unset.')
        });

        expect(await readdir(fixture.server)).not.toContain('connected');
        await expectNothingLeftBehind(fixture);
    });

    it('fails and removes the copied secrets when the server refuses the values', async (context) => {
        const fixture = await createSyncFixture(context);
        await writeFile(fixture.secretFile, 'CLOUDFLARE_TURN_KEY_ID=prior-id\n');

        await expect(runSyncStep(context, fixture, METERED_PAIR)).rejects.toMatchObject({
            stderr: expect.stringContaining('only one of CLOUDFLARE_TURN_KEY_ID')
        });

        expect(await readFile(fixture.secretFile, 'utf8')).toBe('CLOUDFLARE_TURN_KEY_ID=prior-id\n');
        await expectNothingLeftBehind(fixture);
    });

    it('runs before the rollout and reads each value from a GitHub secret', async () => {
        const { steps } = (await readControllerWorkflow()).jobs.deploy;
        const names = steps.map((step) => step.name);

        expect(names.indexOf('Sync optional TURN secrets')).toBeLessThan(names.indexOf('Run controlled rollout'));
        expect(steps.find((step) => step.name === 'Sync optional TURN secrets')?.env).toMatchObject(
            Object.fromEntries(Object.keys(NO_PROVIDER_VALUES).map((name) => [name, `\${{ secrets.${name} }}`]))
        );
    });
});

interface TurnScriptFixture {
    readonly etcDir: string;
    readonly secretFile: string;
}

async function createFixture(context: TestContext, existingSecrets?: string): Promise<TurnScriptFixture> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-turn-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const etcDir = path.join(directory, 'etc');
    const secretFile = path.join(etcDir, 'api-v1.secrets.env');
    await mkdir(etcDir);
    if (existingSecrets !== undefined) {
        await writeFile(secretFile, existingSecrets);
    }
    return { etcDir, secretFile };
}

async function writeExecutable(file: string, body: string): Promise<string> {
    await writeFile(file, `#!/usr/bin/env bash\n${body}`);
    await chmod(file, 0o755);
    return file;
}

function toAssignments(values: Readonly<Record<string, string>>): string {
    return Object.entries(values).map(([name, value]) => `${name}=${value}\n`).join('');
}

async function runScript(
    context: TestContext,
    etcDir: string,
    env: Readonly<NodeJS.ProcessEnv>,
    answers: readonly string[] = []
): Promise<OwnedTestProcessOutcome> {
    return await runOwnedTestProcess(context, {
        executable: 'bash',
        args: ['-c', 'printf "%s" "$PROMPT_ANSWERS" | bash "$TURN_SCRIPT"'],
        options: {
            cwd: repoRoot,
            env: {
                ...process.env,
                ...NO_PROVIDER_VALUES,
                RALLAR_REQUIRE_ROOT: '0',
                RALLAR_RESTART_SERVICE: '0',
                RALLAR_ETC_DIR: etcDir,
                TURN_SCRIPT: scriptPath,
                PROMPT_ANSWERS: answers.map((answer) => `${answer}\n`).join(''),
                ...env
            }
        }
    });
}

interface SyncStepFixture extends TurnScriptFixture {
    readonly bin: string;
    readonly workspace: string;
    readonly runnerTemp: string;
    readonly server: string;
}

/** A runner and a server that both hold the controller scripts of a ref from before the TURN script. */
async function createSyncFixture(context: TestContext): Promise<SyncStepFixture> {
    const turnFixture = await createFixture(context, 'RALLAR_AUTH_CREDENTIAL_SECRET=prior-secret\n');
    const directory = path.dirname(turnFixture.etcDir);
    const fixture = {
        ...turnFixture,
        bin: path.join(directory, 'bin'),
        workspace: path.join(directory, 'workspace'),
        runnerTemp: path.join(directory, 'runner-temp'),
        server: path.join(directory, 'server')
    };
    const controllerPath = 'scripts/hosted-rallar/controller';
    await cp(path.join(repoRoot, controllerPath), path.join(fixture.workspace, '.rallar-workflow', controllerPath), { recursive: true });
    for (const olderScripts of [path.join(fixture.workspace, controllerPath), path.join(fixture.server, 'home/rallar-controller')]) {
        await mkdir(olderScripts, { recursive: true });
        await writeExecutable(path.join(olderScripts, '08-rollout-controller.sh'), 'exit 1\n');
    }
    await Promise.all([fixture.bin, fixture.runnerTemp, path.join(fixture.server, 'tmp')].map((folder) => mkdir(folder)));
    return fixture;
}

async function expectNothingLeftBehind(fixture: SyncStepFixture): Promise<void> {
    expect(await readdir(fixture.runnerTemp)).toEqual([]);
    expect(await readdir(path.join(fixture.server, 'tmp'))).toEqual([]);
    expect(await readdir(path.join(fixture.server, 'home'))).toEqual(['rallar-controller']);
    expect(await readdir(path.join(fixture.server, 'home/rallar-controller'))).toEqual(['08-rollout-controller.sh']);
}

/** Runs the step as GitHub does. The `ssh` here runs the remote command in the server's folders, without the runner's environment. */
async function runSyncStep(
    context: TestContext,
    fixture: SyncStepFixture,
    env: Readonly<NodeJS.ProcessEnv>
): Promise<OwnedTestProcessOutcome> {
    await writeExecutable(
        path.join(fixture.bin, 'ssh'),
        'touch "$FAKE_SERVER/connected"\ncd "$FAKE_SERVER/home"\n' +
            'exec env -i PATH="$PATH" HOME="$FAKE_SERVER/home" TMPDIR="$FAKE_SERVER/tmp" RALLAR_REQUIRE_ROOT=0 RALLAR_ETC_DIR="$FAKE_ETC_DIR" ' +
            'bash -c "${*:4}"\n'
    );
    const step = (await readControllerWorkflow()).jobs.deploy.steps.find(({ name }) => name === 'Sync optional TURN secrets');
    return await runOwnedTestProcess(context, {
        executable: 'bash',
        args: ['-c', step!.run!],
        options: {
            cwd: fixture.workspace,
            env: {
                ...process.env,
                ...NO_PROVIDER_VALUES,
                ...env,
                PATH: `${fixture.bin}:${process.env.PATH}`,
                FAKE_SERVER: fixture.server,
                FAKE_ETC_DIR: fixture.etcDir,
                RUNNER_TEMP: fixture.runnerTemp,
                HETZNER_HOST: 'host.example.test',
                HETZNER_USER: 'user'
            }
        }
    });
}
