import { execFile } from 'node:child_process';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

import { ApiV1ConfigurationValueDecoder } from '../../../apps/api-v1/src/configuration/decode-api-v1-configuration-values.ts';
import { decodeApiV1Nearby } from '../../../apps/api-v1/src/nearby/decode-api-v1-nearby.ts';
import { API_ENVIRONMENT, createControllerHost, GOOD_RUN, type ControllerHost } from './create-controller-host.ts';

const controllerDirectory = path.resolve(__dirname, '../../../scripts/hosted-rallar/controller');

/** A rollout from GitHub always brings the variable, empty when the repository has none. One by hand brings none. */
function rollOut(host: ControllerHost, variable: string | undefined) {
    return host.rollOut({ ...GOOD_RUN, environment: variable === undefined ? {} : { TABLE_NEARBY: variable } });
}

/** systemd keeps the quotes of a value that does not begin with one, so the API gets what follows the name. */
async function readNearby(environmentFile: string): Promise<string | undefined> {
    return /^RALLAR_NEARBY_JSON=(.*)$/m.exec(await readFile(environmentFile, 'utf8'))?.[1];
}

async function recordArguments(host: ControllerHost): Promise<() => Promise<string>> {
    const log = path.join(host.sourceDir, '../arguments.log');
    for (const command of ['awk', 'sed', 'grep', 'openssl']) {
        await host.interceptCommand(command, `printf '%s\\n' "$*" >>"${log}"`);
    }
    return () => readFile(log, 'utf8');
}

describe('the nearby setting of an API rollout', () => {
    // Each whole rollout takes about a second as processes of its own, and longer on a busy runner.
    it('makes a secret once, keeps it over later rollouts, and removes it when the variable is not true', { timeout: 60_000 }, async (context) => {
        const host = await createControllerHost(context, 'api');
        const readArguments = await recordArguments(host);

        const first = await rollOut(host, 'true');

        const nearby = (await readNearby(host.apiEnvironmentFile))!;
        const decoder = new ApiV1ConfigurationValueDecoder([], []);
        const secret = decodeApiV1Nearby(nearby, decoder)?.policy.secret;
        expect(secret).toMatch(/^[0-9a-f]{64}$/);
        expect(decodeApiV1Nearby(nearby, decoder)).toEqual({
            scopes: [{ applicationId: 'rallar-table', workspaceId: 'default' }],
            policy: { mode: 'trusted-proxy', secret, trustedProxyAddresses: ['127.0.0.1'] }
        });
        expect(await readNearby(host.checkedEnvironmentFile)).toBe(nearby);
        expect(first.stdout + first.stderr + (await host.readCommands()).join('\n') + await readArguments()).not.toContain(secret);

        await rollOut(host, 'true');
        expect(await readNearby(host.apiEnvironmentFile)).toBe(nearby);

        const byHand = await rollOut(host, undefined);
        expect(await readNearby(host.apiEnvironmentFile)).toBe(nearby);
        expect(byHand.stdout + byHand.stderr + await readArguments()).not.toContain(secret);

        await rollOut(host, '');
        expect(await readFile(host.apiEnvironmentFile, 'utf8')).not.toContain('NEARBY');

        await rollOut(host, undefined);
        expect(await readFile(host.apiEnvironmentFile, 'utf8')).not.toContain('NEARBY');
    });

    it.for(['false', 'TRUE', 'true '])('switches off for the value %j', async (variable, context) => {
        const host = await createControllerHost(context, 'api');
        await appendFile(host.apiEnvironmentFile, 'RALLAR_NEARBY_JSON={"scopes":[]}\n');

        await rollOut(host, variable);

        expect(await readFile(host.apiEnvironmentFile, 'utf8')).not.toContain('NEARBY');
    });

    it.for(['true', ''])('refuses when the secret file would override the variable %j, and stops nothing', async (variable, context) => {
        const host = await createControllerHost(context, 'api');
        await writeFile(path.join(path.dirname(host.apiEnvironmentFile), 'api.secrets.env'), 'RALLAR_NEARBY_JSON={"secret":"by-hand"}\n');

        const refusal = rollOut(host, variable);

        await expect(refusal).rejects.toMatchObject({
            stderr: expect.stringMatching(/Remove RALLAR_NEARBY_JSON from \S+: it overrides the GitHub variable TABLE_NEARBY\.\n/)
        });
        await expect(refusal).rejects.toMatchObject({ stderr: expect.not.stringContaining('by-hand') });
        expect((await host.readCommands()).filter((command) => command.startsWith('systemctl stop'))).toEqual([]);
        expect(await readFile(host.apiEnvironmentFile, 'utf8')).toBe(API_ENVIRONMENT);
    });
});

describe('the nearby setting of a deploy by hand', () => {
    it('carries the line over as it is written', async (context) => {
        const host = await createControllerHost(context, 'api');
        const line = 'RALLAR_NEARBY_JSON={"scopes":[],"policy":{}}';
        await appendFile(host.apiEnvironmentFile, `AUTH_ADMIN_CLIENT_IDS=client-7\n${line}\n`);

        const { stdout } = await promisify(execFile)('bash', [
            '-Eeuo',
            'pipefail',
            '-c',
            'source ./rallar-api-effective-env.sh; read_rallar_hand_set_assignments "$API_FILE"; read_rallar_hand_set_assignments "$GAME_FILE"'
        ], {
            cwd: controllerDirectory,
            env: { ...process.env, API_FILE: host.apiEnvironmentFile, GAME_FILE: host.relicEnvironmentFile }
        });

        expect(stdout).toBe(`AUTH_ADMIN_CLIENT_IDS=client-7\n${line}\n`);
    });
});
