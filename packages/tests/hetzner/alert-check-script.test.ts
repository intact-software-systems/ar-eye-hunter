import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createSecureContext, createServer, type SecureContext } from 'node:tls';
import { promisify } from 'node:util';
import { describe, expect, it, type TestContext } from 'vitest';

import { createInstalledHost } from './create-alerts-test-host.ts';

const run = promisify(execFile);
const SLOW_QUERY = 'echo "ERROR:  canceling statement due to statement timeout" >&2; exit 1';

describe('one check of a hosted server', () => {
    it.for(['connections', 'queue'])('takes a failed measurement of the %s for a fault while PostgreSQL answers', async (kind, context) => {
        const host = await createInstalledHost(context, 'api');
        await host.answerPostgres(`[[ "$query" == 'select 1' ]] || { ${SLOW_QUERY}; }`);

        await expect(host.check([kind, kind, '60', '600', '3'])).rejects.toThrow('statement timeout');
    });

    it.for(['connections', 'queue', 'server'])('keeps the %s as it was while PostgreSQL does not answer', async (kind, context) => {
        const host = await createInstalledHost(context, 'api');
        await host.failCommand('curl');
        const args = kind === 'server' ? ['api', kind, '8080', '/api/config'] : [kind, kind, '60', '600', '3'];

        await host.check(args);
        await host.message(['fault', args[0]!, '60']);

        await expect(host.check(args)).rejects.toMatchObject({ stdout: 'Not measured: PostgreSQL does not answer\n' });
    });

    it('tells of a waiting queue only while a server is left that could take from it', async (context) => {
        const host = await createInstalledHost(context, 'api');
        await host.answerPostgres('echo "90 APP_INBOX false"');
        const queue = ['queue', 'queue', '60', '600', '3'];

        await host.message(['fault', 'api-server-8080', '60']);
        await host.message(['fault', 'api-server-8081', '60']);
        await expect(host.check(queue)).rejects.toMatchObject({ stdout: 'An entry of APP_INBOX waits 90 s for a server to take it\n' });

        await host.message(['fault', 'api-server-8082', '60']);
        await host.check(queue);
    });

    it('reads a figure past a warning of PostgreSQL', async (context) => {
        const host = await createInstalledHost(context, 'api');
        await host.answerPostgres('echo "WARNING:  database has a collation version mismatch" >&2; echo "20 100"');
        await host.check(['connections', 'connections', '60']);

        await host.answerPostgres('echo "WARNING:  database has a collation version mismatch" >&2; echo "60 100"');
        await expect(host.check(['connections', 'connections', '60'])).rejects.toMatchObject({
            stdout: '60 of 100 database connections are in use\n'
        });
    });

    it('asks Caddy for the certificate of every host name, without a server behind it', async (context) => {
        const port = await startTlsServer(context, { 'one.test': 90, 'two.test': 9 });
        const host = await createInstalledHost(context, 'api', { RALLAR_ALERTS_HTTPS_PORT: String(port) });

        await host.check(['caddy', 'caddy', 'one.test', 'two.test']);
        await expect(host.check(['caddy', 'caddy', 'one.test', 'none.test', 'two.test'])).rejects.toMatchObject({
            stdout: 'No TLS answer for none.test\n'
        });
        await host.check(['certificate', 'certificate', '10', 'one.test']);
        await expect(host.check(['certificate', 'certificate', '10', 'none.test', 'two.test'])).rejects.toMatchObject({
            stdout: expect.stringMatching(/^The certificate of two\.test ends on /u)
        });
    });

    it('takes the state of the database backups as they report it, while they report it', async (context) => {
        const directory = await mkdtemp(path.join(tmpdir(), 'rallar-alerts-backup-'));
        context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
        const statusFile = path.join(directory, 'status.json');
        const host = await createInstalledHost(context, 'games', { RALLAR_ALERTS_BACKUP_STATUS_FILE: statusFile });
        const check = async () => await host.check(['database-backup', 'database-backup']);
        const writeStatus = async (state: string, problems: readonly string[], minutesAgo: number) =>
            await writeFile(statusFile, JSON.stringify({ state, problems, checkedAt: toUtcSeconds(minutesAgo), newestArchivedWal: null }));
        await host.answerPostgres('echo 1');

        await expect(check()).rejects.toMatchObject({ stdout: 'Database backups are not configured\n' });
        await writeStatus('not-configured', [], 60 * 24 * 30);
        await expect(check()).rejects.toMatchObject({ stdout: 'Database backups are not configured\n' });

        await writeStatus('healthy', [], 9);
        await check();
        await writeStatus('healthy', [], 11);
        await expect(check()).rejects.toMatchObject({ stdout: expect.stringMatching(/^The state of the backups was last recorded at \d{4}-/u) });

        await writeStatus('failing', ['wal-stalled', 'storage-unreadable'], 1);
        await expect(check()).rejects.toMatchObject({ stdout: 'wal-stalled, storage-unreadable. Newest copied change: none\n' });
        await writeFile(statusFile, '{');
        await expect(check()).rejects.toMatchObject({ stdout: 'The state of the backups cannot be read\n' });
    });

    it('keeps the database backups as they were while PostgreSQL does not answer', async (context) => {
        const directory = await mkdtemp(path.join(tmpdir(), 'rallar-alerts-backup-'));
        context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
        const statusFile = path.join(directory, 'status.json');
        const host = await createInstalledHost(context, 'api', { RALLAR_ALERTS_BACKUP_STATUS_FILE: statusFile });
        await writeFile(statusFile, JSON.stringify({ state: 'failing', problems: ['database-unreadable'], checkedAt: toUtcSeconds(0) }));

        await host.check(['database-backup', 'database-backup']);
    });

    it('watches the database backups on every server with a database, for longer than a short failure of the storage', async (context) => {
        for (const [role, count] of [['api', 1], ['games', 1], ['control', 0]] as const) {
            const host = await createInstalledHost(context, role);
            const configuration = await readFile(path.join(host.programDir, 'monitrc'), 'utf8');

            expect(configuration.match(/fault database-backup 180/gu) ?? []).toHaveLength(count);
        }
    });
});

function toUtcSeconds(minutesAgo: number): string {
    return new Date(Date.now() - minutesAgo * 60_000).toISOString().replace(/\.\d+Z$/u, 'Z');
}

/** A TLS server that never answers a request, with a certificate of so many days for each host name. */
async function startTlsServer(context: TestContext, daysByHost: Readonly<Record<string, number>>): Promise<number> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-alerts-tls-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const contexts = new Map<string, SecureContext>();
    for (const [host, days] of Object.entries(daysByHost)) {
        contexts.set(host, await createCertificate(directory, host, days));
    }
    const server = createServer({
        SNICallback: (name, callback) => {
            const certificate = contexts.get(name);
            callback(certificate === undefined ? new Error('no certificate') : null, certificate);
        }
    }, (socket) => socket.on('error', () => undefined).resume());
    server.on('tlsClientError', () => undefined);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    context.onTestFinished(() => {
        server.close();
    });
    return (server.address() as AddressInfo).port;
}

async function createCertificate(directory: string, host: string, days: number): Promise<SecureContext> {
    const key = path.join(directory, `${host}.key`);
    const certificate = path.join(directory, `${host}.crt`);
    await run('openssl', [
        ...['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', String(days)],
        ...['-subj', `/CN=${host}`, '-keyout', key, '-out', certificate]
    ]);
    return createSecureContext({ key: await readFile(key), cert: await readFile(certificate) });
}
