import { readFile, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import path from 'node:path';
import { describe, expect, it, vi, type TestContext } from 'vitest';

import { API_ENVIRONMENT, createControllerHost, GOOD_RUN, type ControllerHost } from './create-controller-host.ts';

// Each test runs the whole rollout script once or twice, with real git and openssl.
vi.setConfig({ testTimeout: 40_000 });

const apiServices = ['rallar-api-v1.service', 'rallar-api-v1-2.service', 'rallar-api-v1-3.service'];
const startAll = `systemctl enable --now ${apiServices.join(' ')}`;
const stopLast = `systemctl stop ${apiServices.at(-1)}`;
const migrationStep = 'runuser -u rallar -- bunx prisma migrate deploy';
const apiConfigAddresses = [8080, 8081, 8082].map((port) => `http://127.0.0.1:${port}/api/config`);
const everyApiServer = (build: string) => Object.fromEntries(apiServices.map((service) => [service, build]));

async function readCommandsInTheStop(host: ControllerHost): Promise<readonly string[]> {
    const commands = await host.readCommands();
    return commands.slice(commands.indexOf(stopLast) + 1, commands.indexOf(startAll));
}

/** The stop, start and reload of Caddy, and the addresses whose answer the script waits for, in order. */
async function readCaddyStepsAndFirstAnswers(host: ControllerHost): Promise<readonly string[]> {
    const steps = (await host.readCommands()).map((command) =>
        /^systemctl (?:stop|start|restart|reload) caddy\.service$|http:\S+\/(?:config|health)$/.exec(command)?.[0]
    );
    return steps.filter((step) => step !== undefined);
}

/** A server that accepts each connection and never answers. Returns its port. */
async function listenWithoutAnswer(context: TestContext): Promise<number> {
    const sockets = new Set<Socket>();
    const server = createServer((socket) => void sockets.add(socket));
    context.onTestFinished(() => {
        sockets.forEach((socket) => socket.destroy());
        server.close();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return (server.address() as AddressInfo).port;
}

/** Gives a host the settings of the database backup. Its PostgreSQL answers with the WAL archiving that the returned function sets. */
async function configureDatabaseBackup(host: ControllerHost): Promise<(archiveMode: 'on' | 'off') => Promise<void>> {
    const keys = ['S3_ENDPOINT', 'S3_REGION', 'S3_BUCKET', 'S3_ACCESS_KEY', 'S3_SECRET_KEY'];
    const settings = [...keys.map((key) => `RALLAR_BACKUP_${key}=storage`), `RALLAR_BACKUP_ENCRYPTION_KEY=${'k'.repeat(32)}`];
    const archiveModeFile = path.join(host.temporaryDir, 'archive-mode');
    await writeFile(path.join(path.dirname(host.apiEnvironmentFile), 'database-backup.env'), `${settings.join('\n')}\n`);
    await host.interceptCommand('pgbackrest', `echo 'pgBackRest 2.60.2'; exit 0`);
    await host.interceptCommand('pg_lsclusters', `echo '16 main'; exit 0`);
    await host.interceptCommand('runuser', `[[ "$*" != *'SHOW archive_mode' ]] || exec cat "${archiveModeFile}"`);
    return (archiveMode) => writeFile(archiveModeFile, archiveMode);
}

describe('the time without a server in a rollout of the API', () => {
    it('holds only the change of the units when no migration waits', async (context) => {
        const host = await createControllerHost(context, 'api');
        await host.merge('second', true);

        await host.rollOut({ ...GOOD_RUN, migrations: 'none-waits' });

        expect(await readCommandsInTheStop(host)).toEqual(['systemctl daemon-reload']);
        expect(await host.readCommands()).not.toContain(migrationStep);
        expect(await host.readStartableBuilds()).toEqual(everyApiServer('second'));
    });

    it('asks the new build with the address of the store, while the old servers run', async (context) => {
        const host = await createControllerHost(context, 'api');
        await host.merge('second', true);
        const asked = path.join(host.temporaryDir, 'asked');
        await host.interceptCommand('runuser', `[[ "$*" != *' prisma migrate status' ]] || echo "\${PWD} \${DATABASE_URL}" >"${asked}"`);

        await host.rollOut(GOOD_RUN);

        const [directory, address] = (await readFile(asked, 'utf8')).trim().split(' ');
        expect(directory).toBe(`${await host.readRunningBuildDir()}/apps/api-v1`);
        expect(API_ENVIRONMENT).toContain(`DATABASE_URL=${address}\n`);
        const commands = await host.readCommands();
        expect(commands.findIndex((command) => command.endsWith(' prisma migrate status'))).toBeLessThan(commands.indexOf(`systemctl stop ${apiServices[0]}`));
    });

    it('holds the migration step, which every server waits for, when a migration waits or Prisma cannot tell', async (context) => {
        const host = await createControllerHost(context, 'api');
        await host.merge('second', true);

        await host.rollOut({ ...GOOD_RUN, migrations: 'may-wait' });

        expect(await readCommandsInTheStop(host)).toContain(migrationStep);
        expect((await host.readMigrations()).map((migration) => migration.startable)).toEqual([everyApiServer('stays stopped')]);
        expect(await host.readStartableBuilds()).toEqual(everyApiServer('second'));
    });

    it('copies the pages before the stop, and puts them in place once the servers start', async (context) => {
        const host = await createControllerHost(context, 'api');

        await host.rollOut(GOOD_RUN);

        const commands = await host.readCommands();
        const copies = commands.filter((command) => /^rsync |^mv .*rallar-black-box$/.test(command));
        expect(copies.map((command) => command.split(' ').at(-1))).toEqual([
            '/var/www/rallar-black-box.new/',
            '/var/www/rallar-black-box.new/headless/',
            '/var/www/rallar-black-box'
        ]);
        expect(commands.indexOf(copies[1]!)).toBeLessThan(commands.indexOf(`systemctl stop ${apiServices[0]}`));
        expect(commands.indexOf(copies[2]!)).toBeGreaterThan(commands.indexOf(startAll));
    });

    it('reloads Caddy when every server answers, because Caddy asks them at once and then not for seconds', async (context) => {
        const host = await createControllerHost(context, 'api');

        await host.rollOut(GOOD_RUN);

        expect(await readCaddyStepsAndFirstAnswers(host)).toEqual([...apiConfigAddresses, 'systemctl reload caddy.service']);
    });

    it('starts a Caddy that was stopped too before the first answer, so that one dead server keeps no site away', async (context) => {
        const host = await createControllerHost(context, 'api');

        await host.rollOut({ ...GOOD_RUN, environment: { RALLAR_INCLUDE_CADDY: '1' } });

        expect(await readCaddyStepsAndFirstAnswers(host)).toEqual([
            'systemctl stop caddy.service',
            'systemctl start caddy.service',
            ...apiConfigAddresses,
            'systemctl reload caddy.service'
        ]);
    });

    it('gives up on a server that accepts and never answers, reloads Caddy, and ends red', async (context) => {
        const host = await createControllerHost(context, 'api');
        const port = await listenWithoutAnswer(context);
        await host.interceptCommand('curl', `[[ "$*" != *:8081/* ]] || exec /usr/bin/curl "\${@/:8081/:${port}}"`);

        await expect(host.rollOut(GOOD_RUN)).rejects.toMatchObject({
            stderr: expect.stringMatching(/^curl: \(28\) .*\nTimed out waiting for API-v1 config 8081\.$/m)
        });

        expect(await host.readCommands()).toContain('systemctl reload caddy.service');
    }, 60_000);

    it('holds the backup settings only when they restart PostgreSQL', async (context) => {
        const host = await createControllerHost(context, 'api');
        const setArchiveMode = await configureDatabaseBackup(host);
        // The rest of the setup writes system paths, so it ends here; what matters is whether the servers still ran.
        await host.interceptCommand('df', 'exit 1');

        await setArchiveMode('on');
        await expect(host.rollOut(GOOD_RUN)).rejects.toThrow();
        expect(await host.readCommands()).not.toContain(stopLast);

        await setArchiveMode('off');
        await expect(host.rollOut(GOOD_RUN)).rejects.toThrow();
        expect(await host.readCommands()).toContain(stopLast);
    });
});

describe('the reload of Caddy in the other rollouts', () => {
    it.for(
        [
            { role: 'control', addresses: ['http://127.0.0.1:5180/health'] },
            { role: 'games', addresses: ['http://127.0.0.1:8090/api/config', 'http://127.0.0.1:8091/api/config'] }
        ] as const
    )('comes before the first answer on $role, where Caddy asks no server whether it is up', async ({ role, addresses }, context) => {
        const host = await createControllerHost(context, role);

        await host.rollOut(GOOD_RUN);

        expect(await readCaddyStepsAndFirstAnswers(host)).toEqual(['systemctl reload caddy.service', ...addresses]);
    });
});

describe('a step that moved out of the stop', () => {
    it.for([
        { step: 'the copy of the pages', command: 'rsync', lines: 'exit 23' },
        { step: 'the folder of the pages', command: 'install', lines: '[[ "$*" != *rallar-black-box.new* ]] || exit 1' },
        { step: 'the backup settings', command: 'install', lines: '[[ "$*" != *database-backup ]] || exit 1' }
    ])('leaves the old servers running when $step fails', async ({ command, lines }, context) => {
        const host = await createControllerHost(context, 'api');
        await host.merge('second', true);
        await host.interceptCommand(command, lines);

        await expect(host.rollOut(GOOD_RUN)).rejects.toThrow();

        const commands = await host.readCommands();
        expect(commands.filter((line) => /^systemctl (stop|start|restart|reload|daemon-reload)|^systemctl enable --now rallar/.test(line))).toEqual([]);
        expect(commands.filter((line) => /^mv .*rallar-black-box/.test(line))).toEqual([]);
        expect(await readFile(host.apiEnvironmentFile, 'utf8')).toBe(API_ENVIRONMENT);
        expect(await host.readStartableBuilds()).toEqual(everyApiServer('first'));
    });
});
