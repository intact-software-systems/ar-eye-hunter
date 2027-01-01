import { existsSync } from 'node:fs';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TestContext } from 'vitest';

import { createControllerHost, GOOD_RUN, type ControllerHost, type ControllerRole } from './create-controller-host.ts';

const ENCRYPTION_KEY = 'synthetic-encryption-key-of-a-test-server';
const SETTINGS = {
    RALLAR_BACKUP_S3_ENDPOINT: 's3.backup.test',
    RALLAR_BACKUP_S3_REGION: 'test-region',
    RALLAR_BACKUP_S3_BUCKET: 'synthetic-bucket',
    RALLAR_BACKUP_S3_ACCESS_KEY: 'synthetic-access-key',
    RALLAR_BACKUP_S3_SECRET_KEY: 'synthetic-secret-key',
    RALLAR_BACKUP_ENCRYPTION_KEY: ENCRYPTION_KEY
};

function toLines(settings: Readonly<Record<string, string>>): string {
    return Object.entries(settings).map(([key, value]) => `${key}=${value}\n`).join('');
}

interface SettingsHost {
    readonly host: ControllerHost;
    readonly settingsFile: string;
    /** A rollout that ends at its npm install, with this text as the GitHub secret; it gives everything the rollout said. */
    readonly rollOutUntilInstall: (secret: string) => Promise<string>;
}

async function createSettingsHost(context: TestContext, role: ControllerRole): Promise<SettingsHost> {
    const host = await createControllerHost(context, role);
    const handedOver = path.join(host.temporaryDir, 'server-settings.env');
    return {
        host,
        settingsFile: path.join(path.dirname(host.apiEnvironmentFile), 'database-backup.env'),
        rollOutUntilInstall: async (secret) => {
            await writeFile(handedOver, `RALLAR_DATABASE_BACKUP_SETTINGS='${secret}'\nRALLAR_ALERTS_URL=''\nRALLAR_ALERTS_HEARTBEAT_URL=''\n`);
            const run = host.rollOut({ ...GOOD_RUN, install: 'fails', environment: { RALLAR_SERVER_SETTINGS_FILE: handedOver } });
            const failure = await run.then(() => undefined, (error: { readonly stdout: string; readonly stderr: string; }) => error);
            return `${failure?.stdout}${failure?.stderr}`;
        }
    };
}

describe('the database backup settings of the GitHub secret', () => {
    it.for(['api', 'games'] as const)('become the settings file of the role %s, and stay there without the secret', async (role, context) => {
        const { settingsFile, rollOutUntilInstall } = await createSettingsHost(context, role);

        const said = await rollOutUntilInstall(` ${toLines(SETTINGS).replaceAll('\n', ' \r\n\n')}`);
        expect(said).toContain('npm error network');
        expect(said).not.toContain('synthetic');
        const written = await readFile(settingsFile, 'utf8');
        expect(written.split('\n').filter((line) => line !== '').join('\n')).toBe(toLines(SETTINGS).trimEnd());
        expect((await stat(settingsFile)).mode & 0o777).toBe(0o600);

        await rollOutUntilInstall('');
        expect(await readFile(settingsFile, 'utf8')).toBe(written);
    });

    it('do not reach a server without a database', async (context) => {
        const { settingsFile, rollOutUntilInstall } = await createSettingsHost(context, 'control');
        await rollOutUntilInstall(toLines(SETTINGS));
        expect(existsSync(settingsFile)).toBe(false);
    });

    it('may name another bucket and another access key', async (context) => {
        const { settingsFile, rollOutUntilInstall } = await createSettingsHost(context, 'api');
        await writeFile(settingsFile, toLines(SETTINGS));
        const changed = { ...SETTINGS, RALLAR_BACKUP_S3_BUCKET: 'another-bucket', RALLAR_BACKUP_S3_ACCESS_KEY: 'another-key' };

        await rollOutUntilInstall(toLines(changed));
        expect(await readFile(settingsFile, 'utf8')).toContain('RALLAR_BACKUP_S3_BUCKET=another-bucket\nRALLAR_BACKUP_S3_ACCESS_KEY=another-key\n');
    });

    it.for([
        {
            name: 'another encryption key',
            changes: { RALLAR_BACKUP_ENCRYPTION_KEY: 'synthetic-other-key-of-the-same-test-server' },
            message: 'another encryption key'
        },
        { name: 'a missing setting', changes: { RALLAR_BACKUP_S3_BUCKET: '' }, message: 'need RALLAR_BACKUP_S3_BUCKET' },
        { name: 'an address with https', changes: { RALLAR_BACKUP_S3_ENDPOINT: 'https://s3.backup.test' }, message: 'without https://' }
    ])('are refused with $name before anything is built or stopped', async ({ changes, message }, context) => {
        const { host, settingsFile, rollOutUntilInstall } = await createSettingsHost(context, 'api');
        await writeFile(settingsFile, toLines(SETTINGS));

        const said = await rollOutUntilInstall(toLines({ ...SETTINGS, ...changes }));

        expect(said).toContain(message);
        expect(said).toContain('GitHub secret RALLAR_DATABASE_BACKUP_SETTINGS');
        expect(said).not.toContain('synthetic');
        expect((await host.readCommands()).filter((command) => /^(npm|systemctl stop)/.test(command))).toEqual([]);
        expect(await readFile(settingsFile, 'utf8')).toBe(toLines(SETTINGS));
        expect((await readdir(path.dirname(settingsFile))).filter((name) => name.startsWith('database-backup'))).toEqual(['database-backup.env']);
    });

    it('are not in the environment of a package\'s install script', async (context) => {
        const { host, rollOutUntilInstall } = await createSettingsHost(context, 'games');
        const seen = path.join(host.temporaryDir, 'install-environment');
        await host.interceptCommand('npm', `env >"${seen}"`);

        await rollOutUntilInstall(toLines(SETTINGS));
        expect(await readFile(seen, 'utf8')).not.toMatch(/synthetic|RALLAR_BACKUP_/);
    });
});
