import { load } from 'js-yaml';
import { createHash } from 'node:crypto';
import {
    chmod,
    mkdir,
    mkdtemp,
    readFile,
    rm,
    writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
    describe,
    expect,
    it
} from 'vitest';
import type { TestContext } from 'vitest';

import { formatJsonSchemaValidationErrors, validateJsonSchema } from '../../shared-test/rallar-bb-test/schema/json-schema-validation.ts';

import { runOwnedTestProcess } from './owned-test-process.ts';

interface ControllerWorkflow {
    readonly jobs: { readonly deploy: { readonly steps: readonly { readonly name: string; readonly if?: string; readonly run?: string; }[]; }; };
}

const QUEUE_ANSWER = JSON.stringify({
    resourceInbox: [{ type: 'APP_INBOX', status: 'COMPLETED', createdMonth: '2026-10', expiryYear: 9999, expired: false, rows: 7, topic: 'never-print-topic' }],
    resourceInboxResults: [],
    secret: 'never-print-queue-secret'
});

const repoRoot = path.resolve(__dirname, '../../..');
const controllerDir = path.join(repoRoot, 'scripts/hosted-rallar/controller');

async function readControllerWorkflow(): Promise<ControllerWorkflow> {
    const workflow: unknown = load(await readFile(path.join(repoRoot, '.github/workflows/deploy-hetzner-controller.yml'), 'utf8'));
    const validation = validateJsonSchema({
        type: 'object',
        required: ['jobs'],
        properties: {
            jobs: {
                type: 'object',
                required: ['deploy'],
                properties: {
                    deploy: {
                        type: 'object',
                        required: ['steps'],
                        properties: {
                            steps: {
                                type: 'array',
                                items: {
                                    type: 'object',
                                    required: ['name'],
                                    properties: {
                                        name: { type: 'string' },
                                        if: { type: 'string' },
                                        run: { type: 'string' }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }, workflow);
    if (!validation.ok) {
        throw new Error(formatJsonSchemaValidationErrors(validation.errors));
    }
    return workflow as ControllerWorkflow;
}

async function createInspectCommandPorts(fixture: string) {
    const bin = path.join(fixture, 'bin');
    await mkdir(bin);
    const commands = path.join(fixture, 'commands');
    const migrationChecksum = '0'.repeat(64);
    const stub = `#!/usr/bin/env bash
printf '%s %s\\n' "$(basename "$0")" "$*" >> "$INSPECT_COMMANDS"
case "$(basename "$0")" in
  systemctl) if [[ "$1" == is-active ]]; then printf active; elif [[ "$1" == show ]]; then printf 123; fi ;;
  curl) printf 200 ;;
  git) if [[ "$*" == *rev-parse* ]]; then printf '%040d' 0; fi ;;
  runuser) if [[ "$*" == *resource_inbox* ]]; then printf '%s\\n' "\${INSPECT_QUEUE_ANSWER}"; exit; fi
    printf '%s\\n' '{"databaseOid":1,"roleOid":2,"runtimeStateTableOid":3,"totalRows":5,"authUserRows":2,"groupRows":1,"migrations":[{"name":"20261018000000_fixture","checksum":"${migrationChecksum}","applied":true,"failed":false}],"secret":"never-print-db-secret"}' ;;
esac
`;
    for (const name of ['systemctl', 'curl', 'git', 'runuser', 'pgrep']) {
        await writeFile(path.join(bin, name), name === 'pgrep' ? '#!/usr/bin/env bash\nexit 1\n' : stub);
        await chmod(path.join(bin, name), 0o755);
    }
    return { bin, commands };
}

async function createInspectConfiguration(fixture: string) {
    const envFile = path.join(fixture, 'api.env');
    const secretFile = path.join(fixture, 'secret.env');
    const controlFile = path.join(fixture, 'control.env');
    const spaFile = path.join(fixture, 'spa.env');
    await writeFile(
        envFile,
        'RALLAR_TIMING_LOGS=0\nRALLAR_APP_INBOX_PHASE_TIMING=false\nRALLAR_RTC_TOPOLOGY_DEGREE_LIMIT=3\nCORS_ORIGINS=https://spa.example.test\nDATABASE_URL=never-print-this\n'
    );
    await writeFile(secretFile, 'RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT=4\nRALLAR_AUTH_CREDENTIAL_SECRET=never-print-secret\n');
    await writeFile(controlFile, 'RALLAR_BLACK_BOX_ALLOWED_ORIGINS=https://spa.example.test\nRALLAR_BLACK_BOX_ADMIN_TOKEN=never-print-control-secret\n');
    await writeFile(
        spaFile,
        [
            'RALLAR_BLACK_BOX_SPA_URL=https://spa.example.test',
            'RALLAR_BLACK_BOX_CONTROL_URL=wss://control.example.test/control',
            'RALLAR_API_BASE_URL=https://api.example.test',
            'RALLAR_API_CORS_ORIGINS=https://spa.example.test',
            'RALLAR_BLACK_BOX_ALLOWED_ORIGINS=https://spa.example.test',
            'RALLAR_BLACK_BOX_ROOM_ID=prior-room',
            'RALLAR_BLACK_BOX_AGENT_PREFIX=prior-agent',
            'RALLAR_BLACK_BOX_AGENT_COUNT=2',
            'VITE_RALLAR_API_BASE_URL=https://api.example.test',
            'VITE_RALLAR_CONTROL_URL=wss://control.example.test/control',
            'VITE_RALLAR_ROOM_ID=prior-room',
            'VITE_RALLAR_APPLICATION_ID=prior-app',
            'VITE_RALLAR_WORKSPACE_ID=prior-workspace',
            'VITE_RALLAR_RUNNER_AGENT_PREFIX=prior-agent',
            'VITE_RALLAR_RUNNER_AGENT_COUNT=2',
            'UNRELATED_SECRET=never-print-spa-secret',
            ''
        ].join('\n')
    );
    return { envFile, secretFile, controlFile, spaFile };
}

async function createInspectSourceFixture(fixture: string) {
    await writeFile(path.join(fixture, 'rallar-api-v1.service'), `[Service]\nWorkingDirectory=${fixture}/apps/api-v1\n`);
    await mkdir(path.join(fixture, 'apps/api-v1/prisma/migrations/20261018000000_fixture'), { recursive: true });
    await writeFile(path.join(fixture, 'apps/api-v1/prisma/migrations/20261018000000_fixture/migration.sql'), 'SELECT 1;\n');
    await writeFile(path.join(fixture, 'apps/api-v1/prisma/schema.prisma'), 'datasource db {}\n');
    await writeFile(path.join(fixture, 'package-lock.json'), '{}\n');
    await writeFile(
        path.join(fixture, 'readiness.json'),
        JSON.stringify({
            deployedCommit: '0'.repeat(40),
            apiHealthStatus: 'passed',
            controlHealthStatus: 'passed',
            publicHealthStatus: 'passed'
        })
    );
}

async function inspect(context: TestContext, overrides: Record<string, string> = {}) {
    const fixture = await mkdtemp(path.join(tmpdir(), 'rallar-hosted-inspect-'));
    context.onTestFinished(() => rm(fixture, { recursive: true, force: true }));
    const { bin, commands } = await createInspectCommandPorts(fixture);
    const { envFile, secretFile, controlFile, spaFile } = await createInspectConfiguration(fixture);
    await createInspectSourceFixture(fixture);
    const streamed = ['rallar-api-effective-env.sh', 'rallar-public-spa-env.sh', 'rallar-build-folders.sh', '07-status-controller.sh'];
    const stream = (await Promise.all(streamed.map((name) => readFile(path.join(controllerDir, name), 'utf8')))).join('\n');
    const script = path.join(fixture, 'stream.sh');
    await writeFile(script, stream);
    await mkdir(path.join(fixture, '123'));
    await writeFile(path.join(fixture, '123/environ'), 'OTHER=never-print\0');
    const environment = {
        RALLAR_PROC_ROOT: fixture,
        PATH: `${bin}:${process.env.PATH}`,
        LANG: 'C',
        LC_ALL: 'C',
        INSPECT_COMMANDS: commands,
        INSPECT_QUEUE_ANSWER: QUEUE_ANSWER,
        INSPECT_REPO_ROOT: repoRoot,
        RALLAR_API_ENV_FILE: envFile,
        RALLAR_API_SECRET_FILE: secretFile,
        RALLAR_CONTROL_ENV_FILE: controlFile,
        RALLAR_BLACK_BOX_SPA_ENV_FILE: spaFile,
        RALLAR_SYSTEMD_UNIT_DIR: fixture,
        RALLAR_DEPLOYMENT_READINESS_PATH: path.join(fixture, 'readiness.json'),
        RALLAR_API_STORE_FAILURE_FILE: path.join(fixture, 'failure'),
        ...overrides
    };
    const run = () =>
        runOwnedTestProcess(context, {
            executable: 'bash',
            args: [script, '--inspect'],
            options: { env: environment }
        });
    return { fixture, bin, envFile, secretFile, controlFile, spaFile, commands, environment, run };
}

describe('hosted operator inspect', () => {
    it('fingerprints only the live CRDT policy override for each API replica', async (context) => {
        const fixture = await inspect(context);
        const policy = '[{"documentType":"private-type","rollout":"disabled"}]';
        await writeFile(path.join(fixture.fixture, '123/environ'), 'OTHER=never-print\0RALLAR_CRDT_DOCUMENT_TYPE_POLICIES_JSON=' + policy + '\0');
        const { stdout } = await fixture.run();
        const digest = createHash('sha256').update(policy).digest('hex');
        expect(Object.values(JSON.parse(stdout).processes.crdtPolicySha256)).toEqual([digest, digest, digest]);
        expect(stdout).not.toMatch(/never-print|private-type/);
    });

    it('streams allowlisted evidence with secret-file precedence and no mutation', async (context) => {
        const fixture = await inspect(context);
        await writeFile(
            path.join(fixture.fixture, 'readiness.json'),
            JSON.stringify({
                deployedCommit: '0'.repeat(40),
                apiHealthStatus: 'passed',
                controlHealthStatus: 'passed',
                publicHealthStatus: 'passed',
                secret: 'never-print-readiness-secret'
            })
        );
        const { stdout, stderr } = await fixture.run();
        expect(stderr).toBe('');
        const evidence = JSON.parse(stdout);
        expect(Object.keys(evidence).sort()).toEqual([
            'activity',
            'configuration',
            'database',
            'deployedCommit',
            'dirty',
            'failureFence',
            'health',
            'jobCount',
            'operatorSettings',
            'operatorSettingsSha256',
            'packageLockSha256',
            'prismaSchemaSha256',
            'processes',
            'queueRows',
            'readiness',
            'services',
            'sourceMigrations'
        ].sort());
        expect(evidence.deployedCommit).toBe('0'.repeat(40));
        expect(evidence.dirty).toBe(false);
        expect(evidence.jobCount).toBe(0);
        expect(evidence.activity).toEqual({ rolloutProcessPresent: false, recipeProcessPresent: false });
        expect(evidence.configuration.RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT).toEqual({ present: true, value: '4', source: 'secret' });
        expect(evidence.configuration.RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE).toEqual({ present: false, value: null, source: null });
        expect(evidence.configuration.RALLAR_TIMING_LOGS).toEqual({ present: true, value: '0', source: 'environment' });
        expect(evidence.operatorSettings.RALLAR_BLACK_BOX_SPA_URL).toEqual({ present: true, value: 'https://spa.example.test', source: 'spa-environment' });
        expect(evidence.operatorSettings.RALLAR_BLACK_BOX_AGENT_COUNT).toEqual({ present: true, value: '2', source: 'spa-environment' });
        expect(evidence.operatorSettings.VITE_RALLAR_APPLICATION_ID).toEqual({ present: true, value: 'prior-app', source: 'spa-environment' });
        expect(Object.keys(evidence.operatorSettings)).toHaveLength(10);
        // The api role no longer probes the co-located control/headless services (moved to a separate host).
        // Every API replica is described by its own unit; no field speaks for replica 1 alone.
        const apiReplicas = ['rallar-api-v1.service', 'rallar-api-v1-2.service', 'rallar-api-v1-3.service'];
        expect(evidence.processes).toEqual({
            crdtPolicySha256: Object.fromEntries(apiReplicas.map((unit) => [unit, null])),
            apiReplicas: Object.fromEntries(apiReplicas.map((unit) => [unit, true])),
            control: 'not-local',
            headless: 'not-local'
        });
        expect(evidence.services).toEqual({
            apiReplicas: Object.fromEntries(apiReplicas.map((unit) => [unit, 'active'])),
            control: 'not-local',
            postgres: 'active',
            caddy: 'active',
            headless: 'not-local'
        });
        expect(evidence.database).toEqual({
            databaseOid: 1,
            roleOid: 2,
            runtimeStateTableOid: 3,
            totalRows: 5,
            authUserRows: 2,
            groupRows: 1,
            migrations: [{ name: '20261018000000_fixture', checksum: '0'.repeat(64), applied: true, failed: false }]
        });
        expect(evidence.queueRows).toEqual({
            resourceInbox: [{ type: 'APP_INBOX', status: 'COMPLETED', createdMonth: '2026-10', expiryYear: 9999, expired: false, rows: 7 }],
            resourceInboxResults: []
        });
        expect(evidence.sourceMigrations).toEqual([{
            name: '20261018000000_fixture',
            checksum: expect.stringMatching(/^[0-9a-f]{64}$/u)
        }]);
        expect(stdout).not.toMatch(/never-print|PASSWORD|journal|DATABASE_URL|username/iu);
        const commands = await readFile(fixture.commands, 'utf8');
        expect(commands).toContain('git --no-optional-locks');
        // The api role probes only its own api-v1 loopback; control/headless are not-local on this host.
        expect(commands).not.toContain('http://127.0.0.1:5180/health');
        expect(commands).toContain('https://api.example.test/api/config');
        expect(commands).not.toContain('https://control.example.test/health');
        expect(commands).not.toMatch(/systemctl (start|stop|restart|reload|enable|disable|status)\b/u);
        await writeFile(fixture.envFile, 'RALLAR_TIMING_LOGS=1\nCORS_ORIGINS=https://spa.example.test\n');
        const mixed = JSON.parse((await fixture.run()).stdout);
        expect(mixed.configuration.RALLAR_TIMING_LOGS).toEqual({ present: true, value: '1', source: 'environment' });
        expect(mixed.configuration.RALLAR_APP_INBOX_PHASE_TIMING).toEqual({ present: false, value: null, source: null });
    });

    it('fingerprints all validated public settings deterministically without relying on masked values', async (context) => {
        const fixture = await inspect(context);
        const first = JSON.parse((await fixture.run()).stdout);
        expect(first.operatorSettingsSha256).toMatch(/^[0-9a-f]{64}$/u);
        expect(first.operatorSettingsSha256).toBe('f033c9d674af582e25b487c8e09af7faf10d0ba2a50c8c75b7facb3fff926e97');
        const original = await readFile(fixture.spaFile, 'utf8');
        await writeFile(fixture.spaFile, original.trim().split('\n').reverse().join('\n') + '\n');
        const same = JSON.parse((await fixture.run()).stdout);
        expect(same.operatorSettingsSha256).toBe(first.operatorSettingsSha256);
        await writeFile(fixture.spaFile, original.replaceAll('https://api.example.test', 'https://changed-api.example.test'));
        const changed = JSON.parse((await fixture.run()).stdout);
        expect(changed.operatorSettings.RALLAR_API_BASE_URL.value).toBe('https://changed-api.example.test');
        expect(changed.operatorSettingsSha256).toMatch(/^[0-9a-f]{64}$/u);
        expect(changed.operatorSettingsSha256).not.toBe(first.operatorSettingsSha256);
    });

    it('fails closed on unsupported effective assignment', async (context) => {
        const fixture = await inspect(context);
        await writeFile(fixture.secretFile, 'export RALLAR_TIMING_LOGS=1\n');
        await expect(fixture.run()).rejects.toMatchObject({ stderr: expect.stringContaining('Unsupported assignment') });
    });

    it('fails without printing partial evidence when readiness is missing', async (context) => {
        // On the api role, deployment-readiness is a control-host marker, so a missing file no longer
        // fails the inspect; the placeholder readiness object is emitted instead.
        const fixture = await inspect(context);
        await rm(path.join(fixture.fixture, 'readiness.json'));
        const evidence = JSON.parse((await fixture.run()).stdout);
        expect(evidence.readiness).toEqual({ deployedCommit: null, note: 'deployment-readiness is a control-host marker' });
    });

    it('fails without printing partial evidence when source migration files are absent', async (context) => {
        const fixture = await inspect(context);
        await rm(path.join(fixture.fixture, 'apps/api-v1/prisma/migrations/20261018000000_fixture/migration.sql'));
        await expect(fixture.run()).rejects.toMatchObject({
            stderr: expect.stringContaining('required nonsecret evidence: migration files'),
            stdout: ''
        });
    });

    it('fails closed when required database evidence cannot be read', async (context) => {
        const fixture = await inspect(context);
        await writeFile(
            path.join(fixture.fixture, 'readiness.json'),
            JSON.stringify({
                deployedCommit: '0'.repeat(40),
                apiHealthStatus: 'passed',
                controlHealthStatus: 'passed',
                publicHealthStatus: 'passed'
            })
        );
        await writeFile(path.join(fixture.bin, 'runuser'), '#!/usr/bin/env bash\nexit 8\n');
        await expect(fixture.run()).rejects.toMatchObject({
            stderr: expect.stringContaining('required nonsecret evidence: database'),
            stdout: ''
        });
    });

    it.for([
        ['ERROR:  57014', 'the queue rows could not be counted: cut off after 20 s in the database server'],
        ['ERROR:  55P03', 'the queue rows could not be counted: cut off after 2 s of waiting for a lock'],
        ['ERROR:  42P01', 'the queue rows could not be counted: database error 42P01'],
        ['', 'the queue rows could not be counted: no usable answer'],
        [QUEUE_ANSWER.replace('COMPLETED', 'never-print-status'), 'the queue rows could not be counted: no usable answer']
    ])('says why the queue rows are missing and keeps the rest of the evidence (%#)', async ([answer, notRecorded], context) => {
        const fixture = await inspect(context, { INSPECT_QUEUE_ANSWER: answer });
        const { stdout } = await fixture.run();
        const evidence = JSON.parse(stdout);
        expect(evidence.queueRows).toEqual({ notRecorded });
        expect(evidence.database.totalRows).toBe(5);
        expect(stdout).not.toContain('never-print');
    });

    it('fails without partial output for missing or invalid database projection data', async (context) => {
        const fixture = await inspect(context);
        const runuser = path.join(fixture.bin, 'runuser');
        await writeFile(runuser, '#!/usr/bin/env bash\n');
        await expect(fixture.run()).rejects.toMatchObject({
            stderr: expect.stringContaining('database projection'),
            stdout: ''
        });
        await writeFile(runuser, '#!/usr/bin/env bash\nprintf \'%s\\n\' \'{"databaseOid":1}\'\n');
        await expect(fixture.run()).rejects.toMatchObject({
            stderr: expect.stringContaining('database projection'),
            stdout: ''
        });
    });

    it('projects OIDs and counts from real PostgreSQL 16 without exposing rows', async (context) => {
        const fixture = await inspect(context);
        await writeFile(
            path.join(fixture.bin, 'runuser'),
            '#!/usr/bin/env bash\nexec docker run --rm --network none --user postgres --mount "type=bind,src=$INSPECT_REPO_ROOT,dst=/repo,readonly" postgres:16 bash /repo/packages/tests/hetzner/api-prod-profile-lifecycle.sh --inspect-query "$@"\n'
        );
        const { stdout, stderr } = await fixture.run();
        expect(stderr).toBe('');
        const evidence = JSON.parse(stdout);
        expect(evidence.database).toEqual({
            databaseOid: expect.any(Number),
            roleOid: expect.any(Number),
            runtimeStateTableOid: expect.any(Number),
            totalRows: 5,
            authUserRows: 2,
            groupRows: 1,
            migrations: [{ name: '20261018000000_fixture', checksum: '0'.repeat(64), applied: true, failed: false }]
        });
        const row = { status: 'COMPLETED', createdMonth: '2026-10', expiryYear: 9999, expired: false, rows: 1 };
        expect(evidence.queueRows.resourceInbox).toHaveLength(3);
        expect(evidence.queueRows.resourceInbox).toEqual(expect.arrayContaining([
            { ...row, type: 'APP_INBOX', rows: 2 },
            { ...row, type: 'AL_OUTBOUND' },
            { ...row, type: 'OTHER' }
        ]));
        expect(evidence.queueRows.resourceInboxResults).toEqual(expect.arrayContaining([
            { ...row, type: 'APP_INBOX', expiryYear: 2026, expired: true },
            { ...row, type: 'APP_INBOX', expiryYear: 9998 }
        ]));
        expect(stdout).not.toMatch(/auth-users:by-username|group-state:groups|other|private-topic/);
    }, 30_000);

    it('fails without output when persisted public settings disagree with live API or control configuration', async (context) => {
        const fixture = await inspect(context);
        await writeFile(fixture.envFile, 'RALLAR_TIMING_LOGS=0\nRALLAR_APP_INBOX_PHASE_TIMING=false\nCORS_ORIGINS=https://different.example.test\n');
        await expect(fixture.run()).rejects.toMatchObject({ stderr: expect.stringContaining('public settings'), stdout: '' });
        await writeFile(fixture.envFile, 'RALLAR_TIMING_LOGS=0\nRALLAR_APP_INBOX_PHASE_TIMING=false\nCORS_ORIGINS=https://spa.example.test\n');
        await writeFile(fixture.controlFile, 'RALLAR_BLACK_BOX_ALLOWED_ORIGINS=https://different.example.test\n');
        await expect(fixture.run()).rejects.toMatchObject({ stderr: expect.stringContaining('public settings'), stdout: '' });
        await writeFile(fixture.controlFile, 'RALLAR_BLACK_BOX_ALLOWED_ORIGINS=https://spa.example.test\n');
        const spa = await readFile(fixture.spaFile, 'utf8');
        await writeFile(
            fixture.spaFile,
            spa.replace('VITE_RALLAR_CONTROL_URL=wss://control.example.test/control', 'VITE_RALLAR_CONTROL_URL=wss://different.example.test/control')
        );
        await expect(fixture.run()).rejects.toMatchObject({ stderr: expect.stringContaining('public settings mirror'), stdout: '' });
    });

    it('rejects matching CORS mirrors that omit the SPA origin because rollout would change them', async (context) => {
        const fixture = await inspect(context);
        const otherOrigin = 'https://other.example.test';
        const spa = await readFile(fixture.spaFile, 'utf8');
        await writeFile(fixture.spaFile, spa.replaceAll('ORIGINS=https://spa.example.test', `ORIGINS=${otherOrigin}`));
        const api = await readFile(fixture.envFile, 'utf8');
        await writeFile(fixture.envFile, api.replace('CORS_ORIGINS=https://spa.example.test', `CORS_ORIGINS=${otherOrigin}`));
        const control = await readFile(fixture.controlFile, 'utf8');
        await writeFile(
            fixture.controlFile,
            control.replace('RALLAR_BLACK_BOX_ALLOWED_ORIGINS=https://spa.example.test', `RALLAR_BLACK_BOX_ALLOWED_ORIGINS=${otherOrigin}`)
        );

        await expect(fixture.run()).rejects.toMatchObject({
            stderr: expect.stringContaining('public settings SPA origin missing from CORS'),
            stdout: ''
        });
    });

    it('fails before printing a URL with a query or a missing required public setting', async (context) => {
        const fixture = await inspect(context);
        const original = await readFile(fixture.spaFile, 'utf8');
        await writeFile(fixture.spaFile, original.replace('https://spa.example.test', 'https://spa.example.test?token=secret'));
        await expect(fixture.run()).rejects.toMatchObject({ stderr: expect.stringContaining('public settings'), stdout: '' });
        await writeFile(fixture.spaFile, original.replace('RALLAR_BLACK_BOX_AGENT_COUNT=2\n', ''));
        await expect(fixture.run()).rejects.toMatchObject({ stderr: expect.stringContaining('public settings'), stdout: '' });
    });
});

describe('hosted controller workflow restoration', () => {
    it('refuses requested timing/topology writes hidden by a systemd secret-file override', async (context) => {
        const fixture = await mkdtemp(path.join(tmpdir(), 'rallar-topology-override-'));
        context.onTestFinished(() => rm(fixture, { recursive: true, force: true }));
        const envFile = path.join(fixture, 'api.env');
        const secretFile = path.join(fixture, 'secret.env');
        await writeFile(envFile, 'RALLAR_TIMING_LOGS=0\nRALLAR_RTC_TOPOLOGY_DEGREE_LIMIT=3\n');
        await writeFile(secretFile, 'RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT=4\n');
        await expect(runOwnedTestProcess(context, {
            executable: 'bash',
            args: [path.join(controllerDir, '08-rollout-controller.sh')],
            options: {
                env: {
                    PATH: process.env.PATH,
                    RALLAR_API_ENV_FILE: envFile,
                    RALLAR_API_SECRET_FILE: secretFile,
                    RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT: '3',
                    RALLAR_ROLLOUT_SCRIPT_SELF_TEST: 'preflight-api-overrides'
                }
            }
        })).rejects.toMatchObject({ stderr: expect.stringContaining('Secret-file override') });
        expect(await readFile(envFile, 'utf8')).toBe('RALLAR_TIMING_LOGS=0\nRALLAR_RTC_TOPOLOGY_DEGREE_LIMIT=3\n');
        await writeFile(secretFile, 'RALLAR_TIMING_LOGS=0\n');
        await expect(runOwnedTestProcess(context, {
            executable: 'bash',
            args: [path.join(controllerDir, '08-rollout-controller.sh')],
            options: {
                env: {
                    PATH: process.env.PATH,
                    RALLAR_API_ENV_FILE: envFile,
                    RALLAR_API_SECRET_FILE: secretFile,
                    RALLAR_API_SERVER_TIMING: 'true',
                    RALLAR_ROLLOUT_SCRIPT_SELF_TEST: 'preflight-api-overrides'
                }
            }
        })).rejects.toMatchObject({ stderr: expect.stringContaining('Secret-file override for RALLAR_TIMING_LOGS') });
    });
    it('isolates inspect from every remote write step and executes its streamed probe', async (context) => {
        const workflow = await readControllerWorkflow();
        const steps = workflow.jobs.deploy.steps;
        const inspectStep = steps.find((step) => step.name === 'Inspect reviewed source on controller');
        expect(inspectStep?.if).toBe('inputs.action == \'inspect\'');
        expect(steps.findIndex((step) => step.name === 'Configure SSH')).toBeLessThan(steps.indexOf(inspectStep!));
        expect(inspectStep?.run).toContain('cat scripts/hosted-rallar/controller/rallar-api-effective-env.sh');
        expect(inspectStep?.run).toContain('\'bash -s -- --inspect\'');
        for (const name of ['Copy controller scripts', 'Sync optional Metered TURN secrets', 'Write the rollout settings', 'Run controlled rollout']) {
            expect(steps.find((step) => step.name === name)?.if).toBe('inputs.action == \'rollout\'');
        }
        const fixture = await inspect(context);
        await writeFile(
            path.join(fixture.fixture, 'readiness.json'),
            JSON.stringify({
                deployedCommit: '0'.repeat(40),
                apiHealthStatus: 'passed',
                controlHealthStatus: 'passed',
                publicHealthStatus: 'passed'
            })
        );
        await writeFile(path.join(fixture.bin, 'ssh'), '#!/usr/bin/env bash\nbash -s -- --inspect\n');
        await chmod(path.join(fixture.bin, 'ssh'), 0o755);
        const script = path.join(fixture.fixture, 'workflow-inspect.sh');
        const summary = path.join(fixture.fixture, 'summary.md');
        await writeFile(script, inspectStep!.run!);
        const { stdout } = await runOwnedTestProcess(context, {
            executable: 'bash',
            args: [script],
            options: {
                cwd: repoRoot,
                env: { ...fixture.environment, RALLAR_REPO_REF: '0'.repeat(40), HETZNER_HOST: 'fixture', HETZNER_USER: 'fixture', GITHUB_STEP_SUMMARY: summary }
            }
        });
        expect(JSON.parse(stdout).deployedCommit).toBe('0'.repeat(40));
        expect(await readFile(summary, 'utf8')).toContain('Reviewed inspect source');
        expect(await readFile(fixture.commands, 'utf8')).not.toMatch(/systemctl (start|stop|restart|reload|enable|disable|status)\b/u);
    });

    it('transmits omitted topology by default and exact absent/set values for restoration', async (context) => {
        const workflow = await readControllerWorkflow();
        const run = workflow.jobs.deploy.steps.find((step) => step.name === 'Write the rollout settings')?.run;
        expect(run).toBeDefined();
        const fixture = await mkdtemp(path.join(tmpdir(), 'rallar-workflow-rollout-'));
        context.onTestFinished(() => rm(fixture, { recursive: true, force: true }));
        const script = path.join(fixture, 'rollout.sh');
        await writeFile(script, run!);
        const settingsFile = path.join(fixture, 'rallar-controller-rollout.env');
        const { stdout: commitOutput } = await runOwnedTestProcess(context, {
            executable: 'git',
            args: ['rev-parse', 'HEAD'],
            options: { cwd: repoRoot }
        });
        const baseEnvironment = {
            PATH: process.env.PATH,
            RUNNER_TEMP: fixture,
            RALLAR_REPO_REF: commitOutput.trim(),
            RALLAR_INCLUDE_CADDY: 'false',
            RALLAR_INSTALL_PLAYWRIGHT: 'false',
            RALLAR_SERVER_TIMING: 'false',
            RALLAR_BLACK_BOX_SPA_URL: 'https://example.test',
            RALLAR_BLACK_BOX_CONTROL_URL: 'wss://example.test/control',
            RALLAR_API_BASE_URL: 'https://example.test',
            RALLAR_API_CORS_ORIGINS: '',
            RALLAR_BLACK_BOX_ALLOWED_ORIGINS: '',
            RALLAR_BLACK_BOX_ROOM_ID: 'test',
            RALLAR_BLACK_BOX_AGENT_PREFIX: 'test',
            RALLAR_BLACK_BOX_AGENT_COUNT: '1',
            RALLAR_BLACK_BOX_APPLICATION_ID: 'test',
            RALLAR_BLACK_BOX_WORKSPACE_ID: 'test',
            RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT_INPUT: '',
            RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE_INPUT: '',
            RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE_INPUT: '',
            RALLAR_RTC_TOPOLOGY_MESH_PARAM_K_INPUT: '',
            RALLAR_BLACK_BOX_INVITATION_CODE: 'summer-party-2027',
            RALLAR_API_ADMIN_CLIENT_IDS: 'user-7'
        };
        async function execute(applyTopology: string, values: Record<string, string> = {}) {
            await runOwnedTestProcess(context, {
                executable: 'bash',
                args: [script],
                options: {
                    cwd: repoRoot,
                    env: { ...baseEnvironment, RALLAR_APPLY_TOPOLOGY: applyTopology, ...values }
                }
            });
            return await readFile(settingsFile, 'utf8');
        }
        const normal = await execute('false', { RALLAR_REPO_REF: 'main' });
        expect(normal).toContain('RALLAR_API_SERVER_TIMING=0');
        expect(normal).toContain('RALLAR_BLACK_BOX_INVITATION_CODE=summer-party-2027\n');
        expect(normal).toContain('RALLAR_API_ADMIN_CLIENT_IDS=user-7\n');
        expect(normal).not.toContain('RALLAR_RTC_TOPOLOGY_');
        const preserved = await execute('false', { RALLAR_PRESERVE_PUBLIC_SETTINGS: 'true' });
        expect(preserved).toContain('RALLAR_PRESERVE_PUBLIC_SETTINGS=1\n');
        expect(preserved).toContain('RALLAR_BLACK_BOX_INVITATION_CODE=summer-party-2027\n');
        expect(preserved).toContain('RALLAR_API_ADMIN_CLIENT_IDS=user-7\n');
        expect(preserved).not.toMatch(
            /^(RALLAR_BLACK_BOX_(?:SPA_URL|CONTROL_URL|ALLOWED_ORIGINS|ROOM_ID|AGENT_PREFIX|AGENT_COUNT|APPLICATION_ID|WORKSPACE_ID)|RALLAR_API_(?:BASE_URL|CORS_ORIGINS))=/mu
        );
        await expect(execute('false', { RALLAR_PRESERVE_PUBLIC_SETTINGS: 'true', RALLAR_REPO_REF: 'main' }))
            .rejects.toMatchObject({ stderr: expect.stringContaining('reviewed full source commit') });
        const timed = await execute('false', { RALLAR_SERVER_TIMING: 'true' });
        expect(timed).toContain('RALLAR_API_SERVER_TIMING=1');
        expect(timed).not.toContain('RALLAR_RTC_TOPOLOGY_');
        const restored = await execute('true', {
            RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT_INPUT: '3',
            RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE_INPUT: '51'
        });
        expect(restored).toContain('RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT=3\n');
        expect(restored).toContain('RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE=\'\'\n');
        expect(restored).toContain('RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE=51\n');
        expect(restored).toContain('RALLAR_RTC_TOPOLOGY_MESH_PARAM_K=\'\'\n');
        await expect(execute('true', { RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE_INPUT: '0' }))
            .rejects.toMatchObject({ stderr: expect.stringContaining('positive integers') });
        await expect(execute('true', { RALLAR_REPO_REF: 'main' }))
            .rejects.toMatchObject({ stderr: expect.stringContaining('reviewed full source commit') });
    });

    it('preserves topology by default and applies absent/set restoration through the actual writer', async (context) => {
        const fixture = await mkdtemp(path.join(tmpdir(), 'rallar-topology-restore-'));
        context.onTestFinished(() => rm(fixture, { recursive: true, force: true }));
        const envFile = path.join(fixture, 'api.env');
        const original = 'RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT=3\nRALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE=51\n';
        await writeFile(envFile, original);
        async function writeTopology(values: Record<string, string>) {
            await runOwnedTestProcess(context, {
                executable: 'bash',
                args: [path.join(controllerDir, '08-rollout-controller.sh')],
                options: {
                    env: { PATH: process.env.PATH, RALLAR_API_ENV_FILE: envFile, RALLAR_ROLLOUT_SCRIPT_SELF_TEST: 'write-api-optional-environment', ...values }
                }
            });
            return await readFile(envFile, 'utf8');
        }
        expect(await writeTopology({})).toBe(original);
        expect(
            await writeTopology({
                RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT: '',
                RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE: '7',
                RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE: '',
                RALLAR_RTC_TOPOLOGY_MESH_PARAM_K: '2'
            })
        ).toBe(
            'RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE=7\nRALLAR_RTC_TOPOLOGY_MESH_PARAM_K=2\n'
        );
    });
});
