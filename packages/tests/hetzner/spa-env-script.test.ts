import { execFile } from 'node:child_process';
import {
    chmod,
    mkdtemp,
    readFile,
    rm,
    stat,
    writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
    describe,
    expect,
    it
} from 'vitest';
import type { TestContext } from 'vitest';

import { publicOrigins } from '../../../scripts/public-apps/public-root.ts';
import { readWebTargets } from '../../../scripts/public-apps/read-web-targets.ts';
import { createBuildCheckout } from './create-build-checkout.ts';

const repoRoot = path.resolve(__dirname, '../../..');
const rolloutScript = path.join(repoRoot, 'scripts/hosted-rallar/controller/08-rollout-controller.sh');
const spaHelper = path.join(repoRoot, 'scripts/hosted-rallar/controller/rallar-public-spa-env.sh');
// Arena is a static page without an API.
const workersThatCallTheApi = readWebTargets().map(({ worker }) => worker).filter((worker) => worker !== 'rallar-arena');
const roleHelper = path.join(repoRoot, 'scripts/hosted-rallar/controller/rallar-controller-role.sh');
const execFileAsync = promisify(execFile);

async function createEnvironmentFixture(context: TestContext): Promise<string> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-api-env-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    return directory;
}

async function runRolloutEnvironmentOperation(operation: string, envFile: string, environment: NodeJS.ProcessEnv = {}) {
    return await execFileAsync('bash', [rolloutScript], {
        cwd: repoRoot,
        env: {
            ...process.env,
            ...environment,
            RALLAR_ROLLOUT_SCRIPT_SELF_TEST: operation,
            RALLAR_API_ENV_FILE: envFile
        }
    });
}

describe('Hetzner SPA public env wiring', () => {
    it('passes the configured public SPA values to both builds and adds its origin to API and control CORS', async (context) => {
        const fixture = await createEnvironmentFixture(context);
        const checkout = await createBuildCheckout(context);
        const runuser = path.join(fixture, 'runuser');
        const buildLog = path.join(fixture, 'build.log');
        await writeFile(runuser, '#!/usr/bin/env bash\nprintf "%s\\n" "$*" >> "$BUILD_LOG"\n');
        await chmod(runuser, 0o755);

        const result = await execFileAsync('bash', [
            '-c',
            [
                `source '${roleHelper}'`,
                `source '${spaHelper}'`,
                'apply_rallar_public_cors_defaults',
                `build_rallar_black_box_spa '${checkout.directory}'`,
                'printf "%s\\n%s\\n" "$RALLAR_API_CORS_ORIGINS" "$RALLAR_BLACK_BOX_ALLOWED_ORIGINS"'
            ].join('\n')
        ], {
            env: {
                ...toEnvironmentWithoutGit(fixture),
                PATH: `${fixture}:${process.env.PATH}`,
                BUILD_LOG: buildLog,
                RALLAR_BLACK_BOX_SPA_URL: 'https://fixture.example.test/operator',
                RALLAR_API_BASE_URL: 'https://api.example.test',
                RALLAR_BLACK_BOX_CONTROL_URL: 'wss://control.example.test/control',
                RALLAR_BLACK_BOX_ROOM_ID: 'fixture-room',
                RALLAR_BLACK_BOX_AGENT_PREFIX: 'fixture-agent',
                RALLAR_BLACK_BOX_AGENT_COUNT: '3'
            }
        });

        const [apiOrigins, controlOrigins] = result.stdout.trim().split('\n');
        expect(apiOrigins.split(',').toSorted()).toEqual([
            'https://blackbox.rallar.intactss.com',
            'https://fixture.example.test',
            ...workersThatCallTheApi.flatMap(publicOrigins)
        ].toSorted());
        expect(controlOrigins).toBe('https://fixture.example.test');
        const builds = (await readFile(buildLog, 'utf8')).trim().split('\n');
        expect(builds).toHaveLength(2);
        for (const build of builds) {
            expect(build).toContain('VITE_RALLAR_PROVIDER=browser-rallar');
            expect(build).toContain('VITE_RALLAR_API_BASE_URL=https://api.example.test');
            expect(build).toContain('VITE_RALLAR_CONTROL_URL=wss://control.example.test/control');
            expect(build).toContain('VITE_RALLAR_ROOM_ID=fixture-room');
            expect(build).toContain('VITE_RALLAR_RUNNER_AGENT_PREFIX=fixture-agent');
            expect(build).toContain('VITE_RALLAR_RUNNER_AGENT_COUNT=3');
            expect(build).toContain(`RALLAR_BUILD_ID=${checkout.commitId}`);
            expect(build).toContain(`RALLAR_BUILD_COMMITTED_AT_EPOCH_MS=${checkout.committedAtEpochMs}`);
        }
        expect(builds[0]).toContain('--workspace rallar-black-box run build');
        expect(builds[1]).toContain('--workspace rallar-black-box-headless run build');
    });

    it('lets both game servers answer their pages on every address of the two games', async (context) => {
        const { stdout } = await execFileAsync('bash', [
            '-c',
            'source "$1"; apply_rallar_controller_role; printf "%s\\n" "$RALLAR_RELIC_CORS_ORIGINS" "$RALLAR_AR_EYE_CORS_ORIGINS"',
            'bash',
            roleHelper
        ], { env: { ...toEnvironmentWithoutGit(await createEnvironmentFixture(context)), RALLAR_CONTROLLER_ROLE: 'games' } });

        const origins = ['ar-eye-hunter', 'relic-hunters-v1'].flatMap(publicOrigins).toSorted();
        expect(stdout.trim().split('\n').map((list) => list.split(',').toSorted())).toEqual([origins, origins]);
    });

    // A page that stated no build would never learn that a newer server replaced its own, so neither SPA is built without one.
    it('builds neither SPA from a checkout whose commit it cannot read', async (context) => {
        const fixture = await createEnvironmentFixture(context);
        const runuser = path.join(fixture, 'runuser');
        const buildLog = path.join(fixture, 'build.log');
        await writeFile(runuser, '#!/usr/bin/env bash\nprintf "%s\\n" "$*" >> "$BUILD_LOG"\n');
        await chmod(runuser, 0o755);

        const build = execFileAsync('bash', [
            '-c',
            `set -euo pipefail; source '${roleHelper}'; source '${spaHelper}'; build_rallar_black_box_spa '${fixture}'`
        ], { env: { ...toEnvironmentWithoutGit(fixture), PATH: `${fixture}:${process.env.PATH}`, BUILD_LOG: buildLog } });

        await expect(build).rejects.toMatchObject({ stderr: expect.stringContaining('not a git repository') });
        await expect(readFile(buildLog, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it.for([
        { email: '', prefix: '' },
        { email: 'operator@example.test', prefix: '{\n\temail operator@example.test\n}\n\n' }
    ])('writes the role-scoped Caddy routes with the optional ACME email $email', async ({ email, prefix }, context) => {
        const fixture = await createEnvironmentFixture(context);
        const caddy = path.join(fixture, 'caddy');
        await writeFile(caddy, '#!/usr/bin/env bash\nexit 0\n');
        await chmod(caddy, 0o755);
        const destination = path.join(fixture, 'Caddyfile');
        await execFileAsync('bash', ['-c', 'source "$1"\napply_rallar_controller_role\nwrite_rallar_role_caddyfile', 'bash', roleHelper], {
            env: {
                PATH: `${fixture}:${process.env.PATH}`,
                RALLAR_CADDYFILE: destination,
                RALLAR_ACME_EMAIL: email,
                RALLAR_CONTROLLER_ROLE: 'api',
                RALLAR_API_HOST: 'api.example.test',
                RALLAR_BLACKBOX_HOST: 'spa.example.test'
            }
        });
        expect(await readFile(destination, 'utf8')).toBe(
            prefix + `api.example.test {
\t@heartbeats {
\t\tmethod POST
\t\tvars_regexp {uri} ^/api/state/apps/[^/?]+/workspaces/[^/?]+/(groups/[^/?]+|clients/[^/?]+/instances/[^/?]+)/sessions/[^/?]+/heartbeat/requests/[^/?]+$
\t}
\tencode @heartbeats zstd gzip
\treverse_proxy 127.0.0.1:8080 127.0.0.1:8081 127.0.0.1:8082 {
\t\tlb_policy round_robin
\t\tlb_try_duration 5s
\t\thealth_uri /api/config
\t\thealth_interval 5s
\t\theader_up X-Real-IP {remote_host}
\t\theader_up -Cf-Connecting-Ip
\t\theader_up -Forwarded
\t}
}

spa.example.test {
\troot * /var/www/rallar-black-box
\ttry_files {path} {path}/index.html /index.html
\tfile_server
}
`
        );
    });

    it.for([
        {
            role: 'control',
            expected: `control.example.test {
\treverse_proxy 127.0.0.1:5180
\thandle_errors {
\t\theader Access-Control-Allow-Origin "https://spa.example.test"
\t\theader Access-Control-Allow-Methods "GET,POST,DELETE,OPTIONS"
\t\theader Access-Control-Allow-Headers "Content-Type,Authorization,X-Rallar-Run-Token"
\t\theader Vary "Origin"
\t\trespond "Rallar Black Box control upstream unavailable" 502
\t}
}
`
        },
        {
            role: 'games',
            expected: `relic.example.test {
\treverse_proxy 127.0.0.1:8090 {
\t\theader_up X-Real-IP {remote_host}
\t\theader_up -Cf-Connecting-Ip
\t\theader_up -Forwarded
\t}
}

ar-eye.example.test {
\treverse_proxy 127.0.0.1:8091 {
\t\theader_up X-Real-IP {remote_host}
\t\theader_up -Cf-Connecting-Ip
\t\theader_up -Forwarded
\t}
}
`
        }
    ])('writes only the $role role hosts into the Caddyfile', async ({ role, expected }, context) => {
        const fixture = await createEnvironmentFixture(context);
        const caddy = path.join(fixture, 'caddy');
        await writeFile(caddy, '#!/usr/bin/env bash\nexit 0\n');
        await chmod(caddy, 0o755);
        const destination = path.join(fixture, 'Caddyfile');
        await execFileAsync('bash', ['-c', 'source "$1"\napply_rallar_controller_role\nwrite_rallar_role_caddyfile', 'bash', roleHelper], {
            env: {
                PATH: `${fixture}:${process.env.PATH}`,
                RALLAR_CADDYFILE: destination,
                RALLAR_CONTROLLER_ROLE: role,
                RALLAR_CONTROL_HOST: 'control.example.test',
                RALLAR_RELIC_HOST: 'relic.example.test',
                RALLAR_AR_EYE_HOST: 'ar-eye.example.test',
                RALLAR_BLACK_BOX_SPA_URL: 'https://spa.example.test'
            }
        });
        expect(await readFile(destination, 'utf8')).toBe(expected);
    });

    it('normalizes an existing API env file without logging secrets and keeps mode 0600', async (context) => {
        const fixture = await createEnvironmentFixture(context);
        const envFile = path.join(fixture, 'api-v1.env');
        const authSecret = 'auth-secret-that-must-not-be-logged';
        const databaseUrl = `postgres://rallar:${'d'.repeat(64)}@127.0.0.1:5432/rallar_api_v1`;
        await writeFile(
            envFile,
            [
                'ENVIRONMENT=production',
                'RALLAR_SQL_BACKEND=pglite-memory',
                'RALLAR_API_CONFIGURATION_PROFILE=prod-in-memory',
                'RALLAR_ICE_MODE=metered',
                'UNKNOWN_SETTING=removed',
                `RALLAR_AUTH_CREDENTIAL_SECRET=${authSecret}`,
                `DATABASE_URL=${databaseUrl}`,
                'PORT=8080',
                ''
            ].join('\n')
        );

        const result = await runRolloutEnvironmentOperation('normalize-api-environment', envFile);
        expect(await readFile(envFile, 'utf8')).toBe([
            `RALLAR_AUTH_CREDENTIAL_SECRET=${authSecret}`,
            `DATABASE_URL=${databaseUrl}`,
            'RALLAR_API_CONFIGURATION_PROFILE=prod',
            'RALLAR_ICE_MODE=local',
            'RALLAR_HOSTED_GAMES=installed',
            ''
        ].join('\n'));
        expect((await stat(envFile)).mode & 0o777).toBe(0o600);
        for (const secret of [authSecret, databaseUrl]) {
            expect(result.stdout).not.toContain(secret);
            expect(result.stderr).not.toContain(secret);
        }
    });

    it('retains controller per-IP auth limits while normalizing the API environment', async (context) => {
        const fixture = await createEnvironmentFixture(context);
        const envFile = path.join(fixture, 'api-v1.env');
        await writeFile(envFile, 'RALLAR_REGISTRATION_IP_RATE_LIMIT=200\nRALLAR_LOGIN_IP_RATE_LIMIT=200\n');

        await runRolloutEnvironmentOperation('normalize-api-environment', envFile);
        expect(await readFile(envFile, 'utf8')).toBe([
            'RALLAR_REGISTRATION_IP_RATE_LIMIT=200',
            'RALLAR_LOGIN_IP_RATE_LIMIT=200',
            'RALLAR_API_CONFIGURATION_PROFILE=prod',
            'RALLAR_ICE_MODE=local',
            'RALLAR_HOSTED_GAMES=installed',
            ''
        ].join('\n'));
    });

    it('keeps what an operator set by hand while normalizing the API environment', async (context) => {
        const fixture = await createEnvironmentFixture(context);
        const envFile = path.join(fixture, 'api-v1.env');
        await writeFile(
            envFile,
            'RALLAR_WS_COMPRESSION=shared\nAUTH_ADMIN_CLIENT_IDS=client-7,client-8\nAUTH_REGISTRATION_INVITATION_CODE=summer-party-2027\nPORT=8080\n'
        );

        await runRolloutEnvironmentOperation('normalize-api-environment', envFile);
        expect(await readFile(envFile, 'utf8')).toBe([
            'RALLAR_WS_COMPRESSION=shared',
            'AUTH_ADMIN_CLIENT_IDS=client-7,client-8',
            'AUTH_REGISTRATION_INVITATION_CODE=summer-party-2027',
            'RALLAR_API_CONFIGURATION_PROFILE=prod',
            'RALLAR_ICE_MODE=local',
            'RALLAR_HOSTED_GAMES=installed',
            ''
        ].join('\n'));
    });

    it('gives the API the invitation code of the hosted runs, and keeps the server\'s own code when they have none', async (context) => {
        const fixture = await createEnvironmentFixture(context);
        const envFile = path.join(fixture, 'api-v1.env');
        const secretFile = path.join(fixture, 'api-v1.secrets.env');
        await writeFile(envFile, 'PORT=8080\nAUTH_REGISTRATION_INVITATION_CODE=summer-party-2027\n');
        const writeInvitationCode = (code: string) =>
            runRolloutEnvironmentOperation('write-api-invitation-code', envFile, {
                RALLAR_API_SECRET_FILE: secretFile,
                RALLAR_BLACK_BOX_INVITATION_CODE: code
            });

        await writeInvitationCode('');
        expect(await readFile(envFile, 'utf8')).toBe('PORT=8080\nAUTH_REGISTRATION_INVITATION_CODE=summer-party-2027\n');

        const replaced = await writeInvitationCode('winter-party-2028');
        expect(await readFile(envFile, 'utf8')).toBe('PORT=8080\nAUTH_REGISTRATION_INVITATION_CODE=winter-party-2028\n');
        expect((await stat(envFile)).mode & 0o777).toBe(0o600);
        expect(replaced.stdout + replaced.stderr).not.toContain('winter-party-2028');

        await writeFile(secretFile, 'AUTH_REGISTRATION_INVITATION_CODE=winter-party-2028\n');
        await writeInvitationCode('winter-party-2028');
    });

    it.for(['winter-party-2028\n', 'winter-party-2028\nPORT=1', 'winter party 2028', 'winter\\144party2028'])(
        'names the GitHub secret when its invitation code is not one plain value: %j',
        async (code, context) => {
            const fixture = await createEnvironmentFixture(context);
            const envFile = path.join(fixture, 'api-v1.env');
            await writeFile(envFile, 'PORT=8080\n');

            const refusal = runRolloutEnvironmentOperation('write-api-invitation-code', envFile, {
                RALLAR_API_SECRET_FILE: path.join(fixture, 'api-v1.secrets.env'),
                RALLAR_BLACK_BOX_INVITATION_CODE: code
            });
            await expect(refusal).rejects.toMatchObject({
                stderr: 'The GitHub secret RALLAR_BLACK_BOX_INVITATION_CODE must be one line without spaces, quotes or backslashes. Save it again.\n'
            });
            expect(await readFile(envFile, 'utf8')).toBe('PORT=8080\n');
        }
    );

    it('refuses a rollout whose invitation code the secret file would override, without showing either code', async (context) => {
        const fixture = await createEnvironmentFixture(context);
        const envFile = path.join(fixture, 'api-v1.env');
        const secretFile = path.join(fixture, 'api-v1.secrets.env');
        await writeFile(envFile, 'PORT=8080\n');
        await writeFile(secretFile, 'AUTH_REGISTRATION_INVITATION_CODE=summer-party-2027\n');

        const refusal = runRolloutEnvironmentOperation('write-api-invitation-code', envFile, {
            RALLAR_API_SECRET_FILE: secretFile,
            RALLAR_BLACK_BOX_INVITATION_CODE: 'winter-party-2028'
        });
        await expect(refusal).rejects.toMatchObject({
            stderr: expect.stringContaining('Remove AUTH_REGISTRATION_INVITATION_CODE from')
        });
        await expect(refusal).rejects.toMatchObject({ stderr: expect.not.stringMatching(/party-20/u) });
    });

    it('makes the administrators of the GitHub secret the server\'s whole list, and keeps the server\'s own without one', async (context) => {
        const fixture = await createEnvironmentFixture(context);
        const envFile = path.join(fixture, 'api-v1.env');
        const secretFile = path.join(fixture, 'api-v1.secrets.env');
        await writeFile(envFile, 'PORT=8080\nAUTH_ADMIN_CLIENT_IDS=user-7\n');
        const writeAdministrators = (clientIds: string) =>
            runRolloutEnvironmentOperation('write-api-admin-client-ids', envFile, {
                RALLAR_API_SECRET_FILE: secretFile,
                RALLAR_API_ADMIN_CLIENT_IDS: clientIds
            });

        await writeAdministrators('');
        expect(await readFile(envFile, 'utf8')).toBe('PORT=8080\nAUTH_ADMIN_CLIENT_IDS=user-7\n');

        const replaced = await writeAdministrators('user-8,user-9');
        expect(await readFile(envFile, 'utf8')).toBe('PORT=8080\nAUTH_ADMIN_CLIENT_IDS=user-8,user-9\n');
        expect(replaced.stdout + replaced.stderr).not.toContain('user-8');

        await writeFile(secretFile, 'AUTH_ADMIN_CLIENT_IDS=user-7\n');
        await expect(writeAdministrators('user-8')).rejects.toMatchObject({
            stderr: expect.stringMatching(/^Remove AUTH_ADMIN_CLIENT_IDS from .+ RALLAR_API_ADMIN_CLIENT_IDS\.\n$/u)
        });
        await expect(writeAdministrators('user-8, user-9')).rejects.toMatchObject({
            stderr: 'The GitHub secret RALLAR_API_ADMIN_CLIENT_IDS must be one line without spaces, quotes or backslashes. Save it again.\n'
        });
    });

    it('writes non-empty optional API overrides and removes them when rollout inputs are blank', async (context) => {
        const fixture = await createEnvironmentFixture(context);
        const envFile = path.join(fixture, 'api-v1.env');
        const optionalOverrides = {
            RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT: '7',
            RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE: '6',
            RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE: '24',
            RALLAR_RTC_TOPOLOGY_MESH_PARAM_K: '3'
        };
        await writeFile(envFile, 'PORT=8080\n');

        await runRolloutEnvironmentOperation('write-api-optional-environment', envFile, optionalOverrides);
        expect(await readFile(envFile, 'utf8')).toBe([
            'PORT=8080',
            ...Object.entries(optionalOverrides).map(([name, value]) => `${name}=${value}`),
            ''
        ].join('\n'));

        await runRolloutEnvironmentOperation(
            'write-api-optional-environment',
            envFile,
            Object.fromEntries(Object.keys(optionalOverrides).map((name) => [name, '']))
        );
        expect(await readFile(envFile, 'utf8')).toBe('PORT=8080\n');
        expect((await stat(envFile)).mode & 0o777).toBe(0o600);
    });
});

/** The test's environment without the variables that point git elsewhere, so a build reads only the checkout it is given. */
function toEnvironmentWithoutGit(fixture: string): NodeJS.ProcessEnv {
    return {
        ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
        GIT_CEILING_DIRECTORIES: path.dirname(fixture)
    };
}
