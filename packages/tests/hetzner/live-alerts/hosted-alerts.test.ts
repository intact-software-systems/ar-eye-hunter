import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import postgres from 'postgres';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import { startAlertReceiver, type AlertReceiver, type ReceivedMessage } from './alert-receiver.ts';
import { API_PORTS, createAlertsHost, migrateApiDatabase, type AlertsHost } from './alerts-host.ts';

// The slowest message these limits allow: 60 s of failing, a round to start, one to read the result, one to deliver.
const LONGEST_ALERT_MS = 120_000;
// The backups may fail for 3 minutes before that.
const LONGEST_BACKUP_ALERT_MS = LONGEST_ALERT_MS + 120_000;
// On the hosted machines a fault is over after 5 minutes. The last tests wait for that too; the others save an hour.
const HOSTED_OVER_SECONDS = 300;
const SHORT_OVER_SECONDS = 45;

let receiver: AlertReceiver;
let host: AlertsHost;

beforeAll(async () => {
    receiver = await startAlertReceiver();
    host = await createAlertsHost(receiver);
    await host.startPostgres();
    await migrateApiDatabase(host.databaseUrl);
    await Promise.all(API_PORTS.map((port) => host.startApi(port)));
    await host.startCaddy(90);
    await waitForApis();
    await host.startAlerts(SHORT_OVER_SECONDS);
});

afterAll(async () => {
    await host.dispose();
    await receiver.stop();
});

it('stays silent while everything works and while a rollout stops every API server for 13 seconds', async () => {
    await sleep(60_000);
    await stopApis();
    await sleep(13_000);
    await startApis();
    await sleep(LONGEST_ALERT_MS);

    expect(receiver.messages).toEqual([]);
    expect(receiver.pings.length).toBeGreaterThanOrEqual(3);
});

it('tells once that an API server stopped, and once that it is back', async () => {
    const [port] = API_PORTS;
    const [problem] = await readMessagesAfter('API server stopped', () => host.stopApi(port), 1);
    expect(problem!.title).toBe(`[api] PROBLEM: API server ${port} does not answer`);
    expect(problem!.body).toMatch(/^Since about \d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC\.$/mu);
    expect(problem!.body).toContain('#api-server');
    await expectNoFurtherMessage(60_000);

    const [recovery] = await readMessagesAfter('API server started', () => host.startApi(port), 1);
    expect(recovery!.title).toBe(`[api] OVER: API server ${port} does not answer`);
});

it('tells of three servers that stop together in one message', async () => {
    const [problem] = await readMessagesAfter('all API servers stopped', stopApis, 1);
    for (const port of API_PORTS) {
        expect(problem!.body).toContain(`API server ${port} does not answer`);
    }
    await readMessagesAfter('all API servers started', startApis, 1);
});

it('tells of three servers that hang together, and not of Caddy or the queue, which wait for them', async () => {
    const setHanging = async (isHanging: boolean) => API_PORTS.forEach((port) => host.setApiHanging(port, isHanging));
    const [problem] = await readMessagesAfter('all API servers hang', async () => {
        await setHanging(true);
        await host.runStatement(toQueueEntry('waits-for-them', 'NEW', 0, null));
    }, 1);
    for (const port of API_PORTS) {
        expect(problem!.body).toContain(`API server ${port} does not answer`);
    }
    await expectNoFurtherMessage(LONGEST_ALERT_MS);
    await readMessagesAfter('all API servers go on', async () => {
        await host.runStatement('delete from resource_inbox where ri_resource_id = \'waits-for-them\'');
        await setHanging(false);
    }, 1);
});

it('tells of PostgreSQL alone when it stops, not of what fails because of it', async () => {
    const [problem] = await readMessagesAfter('PostgreSQL stopped', () => host.stopPostgres(), 1);
    expect(problem!.title).toBe('[api] PROBLEM: PostgreSQL does not answer');
    await expectNoFurtherMessage(60_000);

    await readMessagesAfter('PostgreSQL started', () => host.startPostgres(), 1);
    await expectNoFurtherMessage(60_000);
});

it('tells once that the backups fail for minutes, and once that they work again', async () => {
    const [problem] = await readMessagesAfter('Backups fail', () => host.recordBackupStatus(['wal-stalled']), 1, LONGEST_BACKUP_ALERT_MS);
    expect(problem!.title).toBe('[api] PROBLEM: The database is not backed up');
    expect(problem!.body).toContain('wal-stalled. Newest copied change: none');
    await expectNoFurtherMessage(60_000);

    const [recovery] = await readMessagesAfter('Backups work', () => host.recordBackupStatus([]), 1);
    expect(recovery!.title).toBe('[api] OVER: The database is not backed up');
});

it('tells that Caddy stopped, and of a certificate that ends within 10 days', async () => {
    const [stopped] = await readMessagesAfter('Caddy stopped', () => host.stopCaddy(), 1);
    expect(stopped!.title).toBe('[api] PROBLEM: Caddy does not answer');
    const messages = await readMessagesAfter('Caddy started with a certificate of 9 days', () => host.startCaddy(9), 1);
    expect(messages[0]!.body).toContain('A certificate is not renewed');
    expect(messages[0]!.body).toContain('OVER: Caddy does not answer');

    await host.stopCaddy();
    await readMessagesAfter('certificate renewed', () => host.startCaddy(90), 1);
});

it('tells of a full disk, and of one without room for a single file as soon as a message can be written', async () => {
    const file = path.join(host.diskDir, 'full');
    const [space] = await readMessagesAfter('disk filled', () => writeFile(file, Buffer.alloc(60 * 1024 * 1024)), 1);
    expect(space!.title).toBe('[api] PROBLEM: The disk is nearly full');
    await readMessagesAfter('disk emptied', () => rm(file), 1);

    const before = receiver.messages.length;
    const files = await fillWithFiles(host.diskDir);
    await sleep(LONGEST_ALERT_MS);
    expect(receiver.messages.slice(before)).toEqual([]);
    const [inodes] = await readMessagesAfter('room for a few files again', () => removeFiles(files.splice(0, 50)), 1);
    expect(inodes!.title).toBe('[api] PROBLEM: The disk has nearly no room for more files');
    await readMessagesAfter('files removed', () => removeFiles(files), 1);
});

it('tells of too many database connections', async () => {
    const sql = postgres(host.databaseUrl, { max: 60 });
    const [problem] = await readMessagesAfter(
        '60 connections opened',
        async () => {
            await Promise.all(Array.from({ length: 60 }, () => sql`select pg_sleep(1)`));
        },
        1
    );
    expect(problem!.title).toBe('[api] PROBLEM: Too many database connections');
    await readMessagesAfter('connections closed', () => sql.end(), 1);
});

it('tells of a queue that PostgreSQL does not answer about in time', async () => {
    const sql = postgres(host.databaseUrl, { max: 1 });
    const [problem] = await readMessagesAfter('queue table locked', async () => {
        await sql.unsafe('begin; lock table resource_inbox');
    }, 1);
    expect(problem!.title).toBe('[api] PROBLEM: The work queue does not drain');
    expect(problem!.body).toContain('statement timeout');
    await readMessagesAfter('queue table free', () => sql.end(), 1);
});

it('is silent about one entry that later ones pass, and still tells when the queue stops after it', async () => {
    await host.runStatement(toQueueEntry('left-behind', 'NEW', 660, null));
    await host.runStatement(toQueueEntry('taken-later', 'COMPLETED', 600, 599));
    await expectNoFurtherMessage(LONGEST_ALERT_MS);

    const [problem] = await readMessagesAfter('queue stopped', () => host.runStatement(toQueueEntry('stopped', 'NEW', 0, null)), 1, 180_000);
    expect(problem!.title).toBe('[api] PROBLEM: The work queue does not drain');
    await readMessagesAfter('queue goes on', () => host.runStatement('delete from resource_inbox where ri_resource_id = \'stopped\''), 1);
});

it('keeps a message until it is delivered, and tells no fault again after the alerts start again', async () => {
    receiver.refuseMessages(true);
    await host.stopApi(API_PORTS[1]);
    await sleep(LONGEST_ALERT_MS);
    const [late] = await readMessagesAfter('message service back', async () => receiver.refuseMessages(false), 1);
    expect(late!.title).toContain(`API server ${API_PORTS[1]} does not answer`);

    for (let restart = 0; restart < 2; restart += 1) {
        await stopAlertsAfterDelivery();
        await host.startAlerts(HOSTED_OVER_SECONDS);
        await expectNoFurtherMessage(LONGEST_ALERT_MS);
    }

    await stopAlertsAfterDelivery();
    await host.startApi(API_PORTS[1]);
    const [over] = await readMessagesAfter('alerts started after the fault was over', () => host.startAlerts(HOSTED_OVER_SECONDS), 1, 360_000);
    expect(over!.title).toBe(`[api] OVER: API server ${API_PORTS[1]} does not answer`);
});

it('tells once of a server that is up for 10 seconds and away for 8, again and again, and once of its end', async () => {
    const [port] = API_PORTS;
    await stopAlertsAfterDelivery();
    await host.startAlerts(HOSTED_OVER_SECONDS);
    const before = receiver.messages.length;
    const startedAtEpochMs = Date.now();
    while (Date.now() - startedAtEpochMs < 540_000) {
        await host.stopApi(port);
        await sleep(8_000);
        await host.startApi(port);
        await sleep(10_000);
    }
    const [problem, ...further] = receiver.messages.slice(before);
    expect(problem!.title).toBe(`[api] PROBLEM: API server ${port} does not answer`);
    expect(further).toEqual([]);
    console.log(`API server fails again and again: ${((problem!.atEpochMs - startedAtEpochMs) / 1000).toFixed(1)} s to the message`);
    const [over] = await readMessagesAfter('API server up for good', async () => undefined, 1, 420_000);
    expect(over!.title).toBe(`[api] OVER: API server ${port} does not answer`);
});

it('stops the pings to the outside check when everything stops', async () => {
    await sleep(65_000);
    const recent = receiver.pings.filter((ping) => ping.atEpochMs > Date.now() - 65_000);
    expect(recent.length).toBeGreaterThanOrEqual(1);
    await host.stopAlerts();
    await stopApis();
    await host.stopCaddy();
    await host.stopPostgres();
    const pingsAtStop = receiver.pings.length;
    await sleep(125_000);
    expect(receiver.pings.length).toBe(pingsAtStop);
});

/** Monit ends a delivery at once when it stops, and a message sent but not yet removed from the outbox comes twice. */
async function stopAlertsAfterDelivery(): Promise<void> {
    await sleep(20_000);
    await host.stopAlerts();
}

/** A row of the queue as a server writes it. No server has a handler for its topic, so none takes it. */
function toQueueEntry(id: string, status: string, ageSeconds: number, startedSecondsAgo: number | null): string {
    const utc = '(now() at time zone \'UTC\')';
    return `insert into resource_inbox (ri_resource_id, ri_topic_id, ri_resource, ri_type_id, ri_status, fk_ext_bank_id,
        system_date, created_by, created_ts, start_ts, ri_attempts, expire_ts)
        values ('${id}', 'no-server-has-this', '{}', 'APP_INBOX', '${status}', 'alerts', current_date, 'test',
        ${utc} - interval '${ageSeconds} s', ${startedSecondsAgo === null ? 'null' : `${utc} - interval '${startedSecondsAgo} s'`}, 0,
        ${utc} + interval '1 day')`;
}

async function stopApis(): Promise<void> {
    await Promise.all(API_PORTS.map((port) => host.stopApi(port)));
}

async function startApis(): Promise<void> {
    await Promise.all(API_PORTS.map((port) => host.startApi(port)));
    await waitForApis();
}

/** Writes empty files until the disk takes no more. */
async function fillWithFiles(directory: string): Promise<string[]> {
    const files: string[] = [];
    for (;;) {
        const file = path.join(directory, `file-${files.length}`);
        try {
            await writeFile(file, '');
        }
        catch {
            return files;
        }
        files.push(file);
    }
}

async function removeFiles(files: readonly string[]): Promise<void> {
    await Promise.all(files.map((name) => rm(name)));
}

async function waitForApis(): Promise<void> {
    await vi.waitFor(async () => {
        await Promise.all(API_PORTS.map(async (port) => await fetch(`http://127.0.0.1:${port}/api/config`)));
    }, { timeout: 60_000, interval: 250 });
}

/** The messages that follow a change, with the time each took on the console. */
async function readMessagesAfter(
    change: string,
    makeChange: () => Promise<void>,
    count: number,
    longestMs = LONGEST_ALERT_MS
): Promise<readonly ReceivedMessage[]> {
    const before = receiver.messages.length;
    const startedAtEpochMs = Date.now();
    await makeChange();
    await vi.waitFor(() => expect(receiver.messages.length).toBeGreaterThanOrEqual(before + count), { timeout: longestMs, interval: 100 });
    const received = receiver.messages.slice(before);
    for (const message of received) {
        console.log(`${change}: ${((message.atEpochMs - startedAtEpochMs) / 1000).toFixed(1)} s to "${message.title}"\n${message.body}\n`);
    }
    return received;
}

async function expectNoFurtherMessage(waitMs: number): Promise<void> {
    const before = receiver.messages.length;
    await sleep(waitMs);
    expect(receiver.messages.slice(before)).toEqual([]);
}
