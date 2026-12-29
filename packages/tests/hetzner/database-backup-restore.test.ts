import { setTimeout as delay } from 'node:timers/promises';
import {
    beforeAll,
    describe,
    expect,
    it,
    type TestContext
} from 'vitest';

import {
    buildBackupMachineImage,
    createBackupSite,
    type BackupSite,
    type BackupStatus,
    type ServerMachine
} from './create-backup-site.ts';

const TEST_MS = 900_000;
// A WAL file is handed over after at most a minute, and copying it takes time as well.
const MAX_LOSS_SECONDS = 120;
const DATABASE_PASSWORD = 'a'.repeat(64);

async function createSite(context: TestContext): Promise<BackupSite> {
    const site = await createBackupSite();
    context.onTestFinished(async () => await site.remove(), 60_000);
    return site;
}

/** About four numbered rows a second, so that both a lost end and a hole show. It connects again as a server would. */
async function startWriter(machine: ServerMachine): Promise<void> {
    await machine.expectRun(`cd / && runuser -u postgres -- psql -qc "CREATE ROLE rallar LOGIN PASSWORD '${DATABASE_PASSWORD}'"`);
    await machine.expectRun('cd / && runuser -u postgres -- createdb --owner rallar rallar_api_v1');
    await machine.query('CREATE TABLE saved (id bigint PRIMARY KEY, at timestamptz NOT NULL DEFAULT clock_timestamp())');
    await machine.expectRun(`cat >/writer.sh <<'EOF_WRITER'
while true; do psql -q -d rallar_api_v1 -c "INSERT INTO saved (id) SELECT count(*) + 1 FROM saved"; sleep 0.2; done
EOF_WRITER
systemd-run --quiet --unit writer --uid postgres --property WorkingDirectory=/ bash /writer.sh`);
}

async function readSaved(machine: ServerMachine): Promise<{ readonly count: number; readonly lastId: number; readonly lastAt: number; }> {
    const [count, lastId, lastAt] = (await machine.query('SELECT count(*), max(id), extract(epoch FROM max(at)) FROM saved')).split('|');
    return { count: Number(count), lastId: Number(lastId), lastAt: Number(lastAt) };
}

/** Waits for a status the machine's own minute job recorded. */
async function waitForStatus(machine: ServerMachine, isWanted: (status: BackupStatus) => boolean): Promise<BackupStatus> {
    const deadline = Date.now() + 240_000;
    while (true) {
        const read = await machine.run('cat /var/lib/rallar-database-backup/status.json');
        const status = read.exitCode === 0 ? JSON.parse(read.output) as BackupStatus : null;
        if (status !== null && isWanted(status)) {
            return status;
        }
        if (Date.now() > deadline) {
            throw new Error(`The status did not come:\n${read.output}`);
        }
        await delay(1_000);
    }
}

const isHealthyAfter = (epochMs: number) => (status: BackupStatus) => status.state === 'healthy' && Date.parse(status.newestArchivedWal!.archivedAt) >= epochMs;

async function startCopiedMachine(site: BackupSite, role: 'api' | 'games'): Promise<ServerMachine> {
    const machine = await site.startMachine(role);
    await machine.writeBackupSettings({});
    await startWriter(machine);
    await machine.applyBackupSettings();
    await waitForStatus(machine, (status) => status.state === 'healthy' && status.newestVerification?.result === 'passed');
    return machine;
}

describe.concurrent('database backups when a server is lost', () => {
    beforeAll(buildBackupMachineImage, TEST_MS);

    it('restores everything but the last moments onto a new machine, then an earlier moment, and goes on copying', async (context) => {
        const site = await createSite(context);
        const lost = await startCopiedMachine(site, 'api');
        await delay(90_000);
        const saved = await readSaved(lost);
        await lost.lose();
        expect(saved.count).toBeGreaterThan(200);

        const machine = await site.startMachine('api');
        await machine.writeBackupSettings({});
        const startedAt = Date.now();
        const restored = await machine.restore('');
        const restoreSeconds = (Date.now() - startedAt) / 1000;
        expect(restored.exitCode, restored.output).toBe(0);

        const found = await readSaved(machine);
        const lossSeconds = saved.lastAt - found.lastAt;
        await context.annotate(`Lost the last ${lossSeconds.toFixed(1)} s of ${saved.count} rows; restored in ${restoreSeconds.toFixed(1)} s.`);
        expect(found.count).toBe(found.lastId);
        expect(lossSeconds).toBeLessThan(MAX_LOSS_SECONDS);

        // The kept api-v1.env still opens the restored database.
        expect(await machine.expectRun(`PGPASSWORD=${DATABASE_PASSWORD} psql -h 127.0.0.1 -U rallar -d rallar_api_v1 -Atc 'SELECT 1'`)).toBe('1');

        await waitForStatus(machine, isHealthyAfter(startedAt));
        expect((await machine.runBackupJob()).exitCode).toBe(0);
        expect(Date.parse((await machine.readStatus()).newestBackup!.completedAt)).toBeGreaterThan(startedAt);

        // A row of the restored server, and a mistake a while later that the restore of the moment before it undoes.
        await machine.query('INSERT INTO saved (id) VALUES (1000001)');
        const beforeMistake = await machine.query('SELECT to_char(clock_timestamp() AT TIME ZONE \'UTC\' + interval \'1 s\', \'YYYY-MM-DD HH24:MI:SS\')');
        await delay(3_000);
        await machine.query('TRUNCATE saved');
        await waitForStatus(machine, isHealthyAfter(Date.now()));

        const refused = await machine.restore(`--to-time '${beforeMistake}'`);
        expect(refused.exitCode).toBe(1);
        expect(refused.output).toContain('--replace-existing-database');
        expect(await machine.query('SELECT count(*) FROM saved')).toBe('0');

        const undone = await machine.restore(`--to-time '${beforeMistake}' --replace-existing-database`);
        expect(undone.exitCode, undone.output).toBe(0);
        expect(await readSaved(machine)).toMatchObject({ count: found.count + 1, lastId: 1_000_001 });
    }, TEST_MS);

    it('finds a damaged backup, and restores nothing but a whole older one when a file is damaged, missing or behind a wrong key', async (context) => {
        const site = await createSite(context);
        const lost = await startCopiedMachine(site, 'games');
        await lost.expectRun('cd / && runuser -u postgres -- createdb second_game');
        const older = (await lost.readStatus()).newestBackup!.label;
        await lost.expectRun('cd / && runuser -u postgres -- pgbackrest --stanza=rallar-games --type=full backup');
        const newest = (await lost.recordStatus()).newestBackup!.label;
        expect(newest).not.toBe(older);

        const bundle = `/tmp/backups/rallar-games/backup/rallar-games/${newest}/bundle/1`;
        await site.storage.run(`printf damaged-by-the-test | dd of=${bundle} bs=1 seek=100000 conv=notrunc 2>/dev/null`);
        await lost.runBackupJob();
        expect(await lost.recordStatus()).toMatchObject({
            state: 'failing',
            problems: ['verification-failed'],
            newestVerification: { damagedBackups: [newest] }
        });
        const saved = await readSaved(lost);
        await waitForStatus(lost, (status) => Date.parse(status.newestArchivedWal!.archivedAt) / 1000 > saved.lastAt);
        await lost.lose();

        const machine = await site.startMachine('games');
        for (
            const [name, wrongKey] of [
                ['RALLAR_BACKUP_ENCRYPTION_KEY', 'another-synthetic-encryption-key-of-a-machine'],
                ['RALLAR_BACKUP_S3_SECRET_KEY', 'another-synthetic-secret-key']
            ] as const
        ) {
            await machine.writeBackupSettings({ [name]: wrongKey });
            await expectFailedRestore(machine, '');
        }
        await machine.writeBackupSettings({});
        await expectFailedRestore(machine, '');
        await site.storage.run(`mv ${bundle} /tmp/taken-away`);
        await expectFailedRestore(machine, '');

        // PostgreSQL takes a WAL file it cannot get for the end of the WAL, unless the restore tells the two apart.
        const newestWal = await site.storage.run('ls /tmp/backups/rallar-games/archive/rallar-games/16-1/*/*.zst | tail -n 1');
        await site.storage.run(`cp ${newestWal} /tmp/kept-wal && printf damaged-by-the-test | dd of=${newestWal} bs=1 seek=100 conv=notrunc 2>/dev/null`);
        expect(await expectFailedRestore(machine, `--backup ${older}`)).toContain('It had read the changes up to');
        await site.storage.run(`mv /tmp/kept-wal ${newestWal}`);

        const restored = await machine.restore(`--backup ${older}`);
        expect(restored.exitCode, restored.output).toBe(0);
        const found = await readSaved(machine);
        expect(found.count).toBe(found.lastId);
        expect(found.lastId).toBeGreaterThanOrEqual(saved.lastId);
        expect(await machine.query('SELECT count(*) FROM pg_database WHERE datname = \'second_game\'')).toBe('1');
    }, TEST_MS);

    it('keeps the database running and the disk bounded without storage, reports a lost range, and heals', async (context) => {
        const site = await createSite(context);
        const machine = await startCopiedMachine(site, 'api');
        const limitBytes = 64 * 1024 * 1024;
        await machine.expectRun(`sed -i 's/^archive-push-queue-max=.*/archive-push-queue-max=${limitBytes}/' /etc/pgbackrest/pgbackrest.conf`);

        await site.storage.disconnect();
        for (let file = 0; file < 12; file += 1) {
            await machine.query('SELECT pg_switch_wal() FROM pg_logical_emit_message(false, \'test\', \'fills a file\')');
        }
        const failing = await waitForStatus(
            machine,
            (status) => status.waitingWal !== null && status.waitingWal.bytes > 0 && status.waitingWal.bytes <= limitBytes
        );
        expect(failing).toMatchObject({ state: 'failing', waitingWal: { limitBytes } });
        expect(failing.problems).toContain('storage-unreadable');
        expect(failing.newestBackup).not.toBeNull();
        const before = await readSaved(machine);
        await delay(1_000);
        expect((await readSaved(machine)).count).toBeGreaterThan(before.count);

        await site.storage.connect();
        await waitForStatus(machine, (status) => status.problems.length === 1 && status.problems[0] === 'wal-lost');
        expect((await machine.runBackupJob()).exitCode).toBe(0);
        expect(await machine.readStatus()).toMatchObject({ state: 'healthy', problems: [] });
    }, TEST_MS);

    it('leaves a server without settings alone, copies an idle database, lets another machine practise, and stops with the settings', async (context) => {
        const site = await createSite(context);
        const machine = await site.startMachine('api');
        const readArchiveMode = () => machine.expectRun('cd / && runuser -u postgres -- psql -Atc "SHOW archive_mode"');
        await machine.applyBackupSettings();
        expect(await machine.readStatus()).toMatchObject({ state: 'not-configured', newestBackup: null });
        expect(await readArchiveMode()).toBe('off');
        expect((await machine.run('systemctl cat rallar-database-backup.timer')).exitCode).not.toBe(0);
        expect(await machine.expectRun('source /controller/database-backup/configure-database-backup.sh; print_rallar_database_backup_status'))
            .toBe('Database backups are not configured: a lost server loses its database.');

        await machine.writeBackupSettings({ RALLAR_BACKUP_ENCRYPTION_KEY: 'short' });
        await expect(machine.applyBackupSettings()).rejects.toThrow('RALLAR_BACKUP_ENCRYPTION_KEY');
        expect(await readArchiveMode()).toBe('off');

        await machine.writeBackupSettings({});
        const applied = await machine.applyBackupSettings();
        expect(applied).not.toContain('synthetic');
        await waitForStatus(machine, (status) => status.state === 'healthy');
        await waitForStatus(machine, isHealthyAfter(Date.now() + 60_000));

        const practice = await site.startMachine('api');
        await practice.writeBackupSettings({});
        const drill = await practice.restore('--drill');
        expect(drill.exitCode, drill.output).toBe(0);
        expect(await practice.expectRun('cd / && runuser -u postgres -- psql -Atc "SHOW archive_mode"')).toBe('off');
        expect((await practice.run('systemctl cat rallar-database-backup.timer')).exitCode).not.toBe(0);
        await waitForStatus(machine, isHealthyAfter(Date.now()));

        await machine.expectRun('rm /etc/rallar/database-backup.env');
        await machine.applyBackupSettings();
        expect(await machine.readStatus()).toMatchObject({ state: 'not-configured' });
        expect(await readArchiveMode()).toBe('off');
        expect((await machine.run('systemctl is-active rallar-database-backup-status.timer')).exitCode).not.toBe(0);
    }, TEST_MS);
});

/** A failed restore puts the machine's own PostgreSQL back as it was. */
async function expectFailedRestore(machine: ServerMachine, options: string): Promise<string> {
    const failed = await machine.restore(options);
    expect(failed.exitCode, failed.output).not.toBe(0);
    expect(failed.output).toContain('Putting back what was here before');
    expect(failed.output).not.toContain('synthetic');
    expect(await machine.expectRun('cd / && runuser -u postgres -- psql -Atc "SELECT count(*) FROM pg_database"')).toBe('3');
    return failed.output;
}
