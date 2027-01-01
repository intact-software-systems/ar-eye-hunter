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
    runCommand,
    type BackupSite,
    type BackupStatus,
    type CommandOutcome,
    type ServerMachine
} from './create-backup-site.ts';

const TEST_MS = 900_000;
const STATUS_WAIT_MS = 240_000;
const INTERRUPTED_RESTORE_SECONDS = 120;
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

/** A whole second after everything saved by now, and before everything saved after this. */
async function readMomentAfterNow(machine: ServerMachine): Promise<string> {
    const moment = await machine.query('SELECT to_char(clock_timestamp() AT TIME ZONE \'UTC\' + interval \'1 s\', \'YYYY-MM-DD HH24:MI:SS\')');
    await delay(3_000);
    return moment;
}

interface StatusWait {
    readonly read: () => Promise<BackupStatus | null>;
    readonly isWanted: (status: BackupStatus) => boolean;
    readonly pauseMs: number;
}

async function readUntilStatus({ read, isWanted, pauseMs }: StatusWait): Promise<BackupStatus> {
    const deadline = Date.now() + STATUS_WAIT_MS;
    while (true) {
        const status = await read();
        if (status !== null && isWanted(status)) {
            return status;
        }
        if (Date.now() > deadline) {
            throw new Error(`The wanted status did not come within ${STATUS_WAIT_MS / 1000} s. The last one:\n${JSON.stringify(status, null, 4)}`);
        }
        await delay(pauseMs);
    }
}

/** Waits for a status the machine's own minute job recorded. */
async function waitForStatus(machine: ServerMachine, isWanted: (status: BackupStatus) => boolean): Promise<BackupStatus> {
    const read = async () => {
        const file = await machine.run('cat /var/lib/rallar-database-backup/status.json');
        return file.exitCode === 0 ? JSON.parse(file.output) as BackupStatus : null;
    };
    return await readUntilStatus({ read, isWanted, pauseMs: 1_000 });
}

const isHealthyAfter = (epochMs: number) => (status: BackupStatus) => status.state === 'healthy' && Date.parse(status.newestArchivedWal!.archivedAt) >= epochMs;

/** Hands everything saved by now over to the storage, without the wait for the minute that other cases measure. */
async function copyNow(machine: ServerMachine): Promise<void> {
    const second = Math.floor(Date.now() / 1000) * 1000;
    await machine.expectRun('cd / && runuser -u postgres -- psql -Atqc "SELECT pg_switch_wal()"');
    // systemd refuses a job that starts more than five times in ten seconds.
    await readUntilStatus({ read: machine.recordStatus, isWanted: isHealthyAfter(second), pauseMs: 3_000 });
}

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
        // The last change is so new that the lost server could still run.
        const unsure = await machine.restore('');
        expect(unsure.exitCode, unsure.output).toBe(1);
        expect(unsure.output).toMatch(/Another server copied into these backups \d+ s ago[\s\S]*--drill[\s\S]*--old-server-is-off/);
        const startedAt = Date.now();
        const restored = await machine.restore('--old-server-is-off');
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

        // Two rows of the restored server, and a mistake a while after each that a restore of the moment before it undoes.
        await machine.query('INSERT INTO saved (id) VALUES (1000001)');
        const afterFirst = await readMomentAfterNow(machine);
        await machine.query('INSERT INTO saved (id) VALUES (1000002)');
        const afterSecond = await readMomentAfterNow(machine);
        await machine.query('TRUNCATE saved');
        await copyNow(machine);

        const refused = await machine.restore(`--to-time '${afterFirst}'`);
        expect(refused.exitCode).toBe(1);
        expect(refused.output).toContain('--replace-existing-database');
        expect(await machine.query('SELECT count(*) FROM saved')).toBe('0');

        const tooEarly = await machine.restore(`--to-time '${afterFirst}' --replace-existing-database`);
        expect(tooEarly.exitCode, tooEarly.output).toBe(0);
        expect(await readSaved(machine)).toMatchObject({ count: found.count + 1, lastId: 1_000_001 });
        // The later moment is in the history that the first try left.
        const undone = await machine.restore(`--to-time '${afterSecond}' --replace-existing-database`);
        expect(undone.exitCode, undone.output).toBe(0);
        expect(await readSaved(machine)).toMatchObject({ count: found.count + 2, lastId: 1_000_002 });

        // Back to the database with the mistake, with the options the first try printed.
        const back = await machine.restore(/To go back to it: \S+ (.+)/.exec(tooEarly.output)![1]);
        expect(back.exitCode, back.output).toBe(0);
        expect(await machine.query('SELECT count(*) FROM saved')).toBe('0');
        await machine.query('INSERT INTO saved (id) VALUES (3)');
        await copyNow(machine);
        await expectRestoreEndsBeforeNewTimeline(machine);
        expect(await readSaved(machine)).toMatchObject({ count: 1, lastId: 3 });
        await expectRestoreGoesOnInNewTimeline(machine);
        expect(await readSaved(machine)).toMatchObject({ count: 1, lastId: 3 });

        // A damaged database cannot say which copies are its own, so the restore names this server too.
        await copyNow(machine);
        await machine.expectRun('systemctl stop postgresql@16-main && truncate -s 0 /var/lib/postgresql/16/main/global/pg_control');
        const damaged = await machine.restore('--replace-existing-database');
        expect(damaged.exitCode, damaged.output).toBe(1);
        expect(damaged.output).toContain('PostgreSQL here does not answer, so they may be the copies of this server itself.');
        // After five starts in vain systemd refuses the next one, here for ten minutes, and that must not end the restore.
        const refusedStart = await machine.run([
            'mkdir -p /run/systemd/system/postgresql@.service.d',
            'printf \'[Unit]\\nStartLimitIntervalSec=600\\n\' >/run/systemd/system/postgresql@.service.d/start-limit.conf',
            'systemctl daemon-reload',
            'for try in 1 2 3 4 5 6; do systemctl start postgresql@16-main || true; done',
            // The journal may get the refusal a moment after systemctl has answered.
            'journalctl --sync',
            'journalctl -u postgresql@16-main -n 20 --no-pager'
        ].join(' && '));
        expect(refusedStart.output).toContain('Start request repeated too quickly');
        const repaired = await machine.restore('--replace-existing-database --old-server-is-off');
        expect(repaired.exitCode, repaired.output).toBe(0);
        expect(await readSaved(machine)).toMatchObject({ count: 1, lastId: 3 });
    }, TEST_MS);

    it('finds a damaged backup, and restores nothing but a whole older one when a file is damaged, missing or behind a wrong key', async (context) => {
        const site = await createSite(context);
        const lost = await startCopiedMachine(site, 'games');
        await lost.expectRun('cd / && runuser -u postgres -- createdb second_game');
        const older = (await lost.readStatus()).newestBackup!.label;

        // Damage in a WAL file since the newest backup would end every restore there, so a new backup takes its place.
        const archive = '/tmp/backups/rallar-games/archive/rallar-games/16-1';
        const damagedWal = await site.storage.run(`ls ${archive}/*/*.zst | tail -n 1`);
        await site.storage.run(`cp ${damagedWal} /tmp/kept-wal && ${damage(damagedWal, 100)}`);
        expect((await lost.runBackupJob()).exitCode).toBe(0);
        expect(await lost.expectRun('journalctl -u rallar-database-backup --no-pager')).toContain('is damaged');
        const healed = await lost.readStatus();
        expect(healed).toMatchObject({ state: 'healthy', damagedWal: [], newestVerification: { result: 'passed' } });
        const newest = healed.newestBackup!.label;
        expect(newest).not.toBe(older);
        await site.storage.run(`mv /tmp/kept-wal ${damagedWal}`);

        // Backups that cannot be read back are told at once, and read again at the next run.
        await lost.expectRun([
            'rm /var/lib/rallar-database-backup/verification.json',
            'mv /usr/bin/pgbackrest /usr/bin/pgbackrest.kept',
            'printf \'#!/bin/bash\\n[[ " $* " != *" verify "* ]] || exit 55\\nexec /usr/bin/pgbackrest.kept "$@"\\n\' >/usr/bin/pgbackrest',
            'chmod 0755 /usr/bin/pgbackrest'
        ].join(' && '));
        await lost.runBackupJob();
        expect(await lost.readStatus()).toMatchObject({ state: 'failing', problems: ['verification-failed'] });
        await lost.expectRun('mv /usr/bin/pgbackrest.kept /usr/bin/pgbackrest');
        // Some storage that keeps versions goes on listing the folder of a backup that has expired. That is no damage.
        await site.storage.run('mkdir -p /tmp/backups/rallar-games/backup/rallar-games/20260101-030001F && touch "$_/left-behind"');
        await lost.runBackupJob();
        expect(await lost.readStatus()).toMatchObject({ state: 'healthy', newestVerification: { result: 'passed' } });

        const bundle = `/tmp/backups/rallar-games/backup/rallar-games/${newest}/bundle/1`;
        await site.storage.run(damage(bundle, 100_000));
        await lost.expectRun('rm /var/lib/rallar-database-backup/verification.json');
        await lost.runBackupJob();
        expect(await lost.readStatus()).toMatchObject({
            state: 'failing',
            problems: ['verification-failed'],
            newestVerification: { damagedBackups: [newest] }
        });
        // A sound one takes its place, and all of them are read again only when something changed.
        await lost.runBackupJob();
        const replaced = await lost.readStatus();
        expect(replaced.newestBackup!.label > newest).toBe(true);
        expect(replaced.newestVerification).toMatchObject({ damagedBackups: [newest] });
        await lost.runBackupJob();
        expect((await lost.readStatus()).newestVerification).toEqual(replaced.newestVerification);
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
            const unreadable = await machine.restore('--old-server-is-off');
            expect(unreadable.exitCode, unreadable.output).toBe(1);
            expect(unreadable.output).toContain('cannot be read with /etc/rallar/database-backup.env. Nothing was changed.');
            expect(unreadable.output).not.toContain('synthetic');
        }
        await machine.writeBackupSettings({});
        await expectRefusedRoles(machine);
        await expectInterruptedRestore(machine);
        await expectFailedRestore(machine, `--backup ${newest}`);
        await site.storage.run(`mv ${bundle} /tmp/taken-away`);
        await expectFailedRestore(machine, `--backup ${newest}`);

        // PostgreSQL takes a WAL file it cannot get for the end of the WAL, unless the restore tells the two apart.
        const [lostWal, , newestWal] = (await site.storage.run(`ls ${archive}/*/*.zst | tail -n 3`)).split('\n');
        // At its beginning pgBackRest sees the damage itself.
        await site.storage.run(`cp ${newestWal} /tmp/kept-wal && ${damage(newestWal, 5)}`);
        // PostgreSQL is gone here before systemd looks for it, and systemd waits for it as long as a process is left.
        await machine.expectRun([
            'mkdir -p /run/systemd/system/postgresql@.service.d',
            'printf \'[Service]\\nExecStart=\\nExecStart=-/bin/sh -c "pg_ctlcluster --skip-systemctl-redirect %%i start; sleep 3; sleep 1200 & exit 0"\\n\' >/run/systemd/system/postgresql@.service.d/late.conf',
            'systemctl daemon-reload'
        ].join(' && '));
        const damagedEnd = await expectFailedRestore(machine, `--backup ${older}`);
        expect(damagedEnd).toMatch(/The stored WAL file [0-9A-F]{24} is damaged/);
        await machine.expectRun('rm -r /run/systemd/system/postgresql@.service.d && systemctl daemon-reload');
        const readable = /It had read the changes up to \(UTC\): ([0-9: -]+)/.exec(damagedEnd)![1];
        const beforeDamage = await machine.restore(`--old-server-is-off --backup ${older} --to-time '${readable}'`);
        expect(beforeDamage.exitCode, beforeDamage.output).toBe(0);
        const readableRows = await readSaved(machine);
        expect(readableRows.count).toBe(readableRows.lastId);
        expect(readableRows.lastAt).toBeGreaterThan(Date.parse(`${readable}Z`) / 1000 - 2);
        await site.storage.run(`mv /tmp/kept-wal ${newestWal}`);

        const fromOlder = `--old-server-is-off --replace-existing-database --timeline 1 --backup ${older}`;
        await site.storage.run(`mv ${lostWal} /tmp/kept-wal`);
        const beforeLost = await machine.restore(fromOlder);
        expect(beforeLost.exitCode, beforeLost.output).toBe(0);
        expect(beforeLost.output).toMatch(/The WAL file [0-9A-F]{24} is not in the storage, but later ones are/);
        await site.storage.run(`mv /tmp/kept-wal ${lostWal}`);

        const restored = await machine.restore(fromOlder);
        expect(restored.exitCode, restored.output).toBe(0);
        expect(restored.output).not.toContain('is not in the storage');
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
        // This storage knows no lifecycle rules. The backups do not depend on them.
        expect(await machine.expectRun('journalctl -u rallar-database-backup --no-pager'))
            .toContain('The storage did not take the rule that removes deleted backups after 14 days (answer 501).');

        const print = 'source /controller/database-backup/configure-database-backup.sh; print_rallar_database_backup_status';
        expect(await machine.expectRun(print)).toMatch(/^healthy, checked /);
        expect(
            await machine.expectRun(`mkdir /old && jq '.checkedAt = "2026-01-01T00:00:00Z"' /var/lib/rallar-database-backup/status.json >/old/status.json
                export RALLAR_DATABASE_BACKUP_STATE_DIR=/old; ${print}`)
        ).toMatch(/^OUT OF DATE: /);

        const practice = await site.startMachine('api');
        await practice.writeBackupSettings({});
        const forgotten = await practice.restore('');
        expect(forgotten.exitCode, forgotten.output).toBe(1);
        expect(forgotten.output).toContain('To practise:                add --drill.');
        await expectUntouched(practice);
        const drill = await practice.restore('--drill');
        expect(drill.exitCode, drill.output).toBe(0);
        expect(await practice.expectRun('cd / && runuser -u postgres -- psql -Atc "SHOW archive_mode"')).toBe('off');
        expect((await practice.run('systemctl cat rallar-database-backup.timer')).exitCode).not.toBe(0);
        await expect(practice.applyBackupSettings()).rejects.toThrow('This database was restored with --drill');
        await copyNow(machine);

        // A second server that copies spoils the next restore, so the first one tells, until the other's part is removed.
        const second = await practice.restore('--old-server-is-off --replace-existing-database');
        expect(second.exitCode, second.output).toBe(0);
        expect((await practice.runBackupJob()).exitCode).toBe(0);
        const label = (await practice.readStatus()).newestBackup!.label;
        const spoilt = await machine.recordStatus();
        expect(spoilt.problems).toEqual(['other-server-copies']);
        expect(spoilt.newestBackup!.label).not.toBe(label);
        expect(spoilt.newestArchivedWal!.name).toMatch(/^00000001/);
        await practice.lose();
        await machine.expectRun(`cd /; for command in "expire --set=${label}" "repo-rm --recurse archive/rallar-api/16-1/0000000200000000" \
            "repo-rm archive/rallar-api/16-1/00000002.history"; do runuser -u postgres -- pgbackrest --stanza=rallar-api $command; done`);
        expect(await machine.recordStatus()).toMatchObject({ state: 'healthy', problems: [] });

        await machine.expectRun('rm /etc/rallar/database-backup.env');
        await machine.applyBackupSettings();
        expect(await machine.readStatus()).toMatchObject({ state: 'not-configured' });
        expect(await readArchiveMode()).toBe('off');
        expect((await machine.run('systemctl is-active rallar-database-backup-status.timer')).exitCode).not.toBe(0);
    }, TEST_MS);
});

it('tells another server from the ended timeline of this one', async () => {
    const now = Math.floor(Date.now() / 1000);
    const computeWroteAt = async (own: string, ...timelines: readonly string[]) =>
        await runCommand('bash', [
            '-Eeuo',
            'pipefail',
            '-c',
            'source scripts/hosted-rallar/controller/database-backup/read-backup-storage.sh; compute_other_server_wrote_at "$1" "$2"',
            'bash',
            own,
            timelines.join('\n')
        ]);
    const began = now - 3_600;
    const own = `00000002 ${began} ${now - 10} 000000020000000000000009`;
    const nothing = { exitCode: 0, output: '' };
    expect(await computeWroteAt('00000002', `00000001 0 ${began + 5} x`, own)).toEqual(nothing);
    // The old server was still on after its database was restored elsewhere, and is off now.
    expect(await computeWroteAt('00000002', `00000001 0 ${now - 900} x`, own)).toEqual(nothing);
    expect(await computeWroteAt('00000002', `00000001 0 ${now - 30} x`, own)).toEqual({ exitCode: 0, output: `${now - 30}` });
    expect(await computeWroteAt('00000002', own, `00000003 ${now - 1_800} 0 `)).toEqual({ exitCode: 0, output: `${now - 1_800}` });
    expect(await computeWroteAt('', own)).toEqual({ exitCode: 0, output: `${now - 10}` });
});

/** A failed restore puts the machine's own PostgreSQL back as it was. */
async function expectFailedRestore(machine: ServerMachine, options: string): Promise<string> {
    const failed = await machine.restore(`--old-server-is-off ${options}`);
    expect(failed.exitCode, failed.output).not.toBe(0);
    expect(failed.output).toContain('Putting back what was here before');
    expect(failed.output).not.toContain('synthetic');
    await expectUntouched(machine);
    return failed.output;
}

/** Neither another database nor a setting stays behind on a machine that has not been restored. */
async function expectUntouched(machine: ServerMachine): Promise<void> {
    expect(await machine.expectRun('cd / && runuser -u postgres -- psql -Atc "SELECT count(*), current_setting(\'archive_mode\') FROM pg_database"')).toBe(
        '3|off'
    );
    expect(await machine.expectRun('ls -d /etc/pgbackrest/pgbackrest.conf /etc/postgresql/16/main/conf.d/* /var/lib/postgresql/16/main.* 2>/dev/null || true'))
        .toBe('');
}

async function expectRefusedRoles(machine: ServerMachine): Promise<void> {
    const forgotten = await machine.run('unset RALLAR_CONTROLLER_ROLE; /controller/23-restore-database.sh --old-server-is-off 2>&1');
    expect(forgotten.exitCode, forgotten.output).toBe(1);
    expect(forgotten.output).toContain('export RALLAR_CONTROLLER_ROLE=api, or games');
    const wrong = await machine.run(
        'touch /etc/rallar/relic-hunter-server-v1.env; RALLAR_CONTROLLER_ROLE=api /controller/23-restore-database.sh --old-server-is-off 2>&1'
    );
    expect(wrong.exitCode, wrong.output).toBe(1);
    expect(wrong.output).toContain('/etc/rallar/relic-hunter-server-v1.env belongs to the other role');
    await expectUntouched(machine);
}

interface RestoreInterruption {
    readonly signal: 'HUP' | 'INT';
    readonly options: string;
    /** A shell condition that holds from the moment on at which the signal comes. */
    readonly isDue: string;
}

/** Sends the signal until the restore ends. Docker may start a command with a signal ignored, hence env. */
async function interruptRestore(machine: ServerMachine, { signal, options, isDue }: RestoreInterruption): Promise<CommandOutcome> {
    return await machine.run(
        `env --default-signal=${signal} setsid /controller/23-restore-database.sh ${options} >/restore.log 2>&1 & restore=$!
        give_up() { echo "$1"; cat /restore.log; ps ax -o pid,etimes,args | grep -E 'postgres|systemctl'; exit 99; }
        until ${isDue}; do kill -0 "$restore" 2>/dev/null || give_up 'The restore ended before the signal.'; sleep 0.02; done
        deadline=$((SECONDS + ${INTERRUPTED_RESTORE_SECONDS}))
        while kill -${signal} -- "-$restore" 2>/dev/null; do
            ((SECONDS < deadline)) || give_up 'The restore still ran ${INTERRUPTED_RESTORE_SECONDS} s after the signal.'
            sleep 0.2
        done
        status=0; wait "$restore" || status=$?; cat /restore.log; exit "$status"`
    );
}

/** The connection is lost while the files come back. */
async function expectInterruptedRestore(machine: ServerMachine): Promise<void> {
    const interrupted = await interruptRestore(machine, {
        signal: 'HUP',
        options: '--old-server-is-off',
        isDue: '{ ls -d /var/lib/postgresql/16/main.before-restore-* && pgrep -x pgbackrest; } >/dev/null 2>&1'
    });
    expect(interrupted.exitCode, interrupted.output).toBe(1);
    expect(interrupted.output).toContain('The database is as it was');
    await expectUntouched(machine);
}

/**
 * Ctrl-C after PostgreSQL removed recovery.signal and before it is in its new timeline. The storage answers slowly there,
 * and clients are in the middle of a query that does not end at once.
 */
async function expectRestoreEndsBeforeNewTimeline(machine: ServerMachine): Promise<void> {
    const timeline = await readTimeline(machine);
    await machine.expectRun(`mv /usr/bin/pgbackrest /usr/bin/pgbackrest.kept
        cat >/usr/bin/pgbackrest <<'EOF_PGBACKREST'
#!/bin/bash
if [[ " $* " == *" archive-get "*".history "* && ! -e /var/lib/postgresql/16/main/recovery.signal ]]; then touch /tmp/ends-recovery; sleep 20; fi
exec /usr/bin/pgbackrest.kept "$@"
EOF_PGBACKREST
        chmod 0755 /usr/bin/pgbackrest
        cat >/client.sh <<'EOF_CLIENT'
while true; do psql -Atqc "SELECT md5(repeat(repeat('x', 1000000), 400))"; done
EOF_CLIENT
        for client in 1 2; do systemd-run --quiet --unit "client-$client" --uid postgres --property WorkingDirectory=/ bash /client.sh; done`);
    const interrupted = await interruptRestore(machine, {
        signal: 'INT',
        options: '--replace-existing-database',
        isDue: '[[ -e /tmp/ends-recovery ]]'
    });
    await machine.expectRun('systemctl stop client-1 client-2; mv /usr/bin/pgbackrest.kept /usr/bin/pgbackrest');
    expect(interrupted.exitCode, interrupted.output).toBe(1);
    expect(interrupted.output).toContain('The database is as it was');
    expect(await readTimeline(machine)).toBe(timeline);
    // With a client connected PostgreSQL may never end a smart shutdown that comes while it ends its recovery.
    expect(await machine.expectRun('cat /var/log/postgresql/postgresql-16-main.log')).not.toContain('received smart shutdown request');
    await copyNow(machine);
}

/** Ctrl-C from the moment PostgreSQL is in its new timeline: the storage gets that timeline, so only going on is safe. */
async function expectRestoreGoesOnInNewTimeline(machine: ServerMachine): Promise<void> {
    const newTimeline = parseInt(await readTimeline(machine), 16) + 1;
    const interrupted = await interruptRestore(machine, {
        signal: 'INT',
        options: '--replace-existing-database',
        isDue:
            `/usr/lib/postgresql/16/bin/pg_controldata /var/lib/postgresql/16/main 2>/dev/null | grep -qE "^Latest checkpoint's TimeLineID: +${newTimeline}$"`
    });
    expect(interrupted.exitCode, interrupted.output).toBe(0);
    expect(parseInt(await readTimeline(machine), 16)).toBe(newTimeline);
    expect(await machine.expectRun('systemctl is-active rallar-database-backup.timer rallar-database-backup-status.timer')).toBe('active\nactive');
    await copyNow(machine);
}

/** The number of the history the database writes, as in the names of its WAL files. */
async function readTimeline(machine: ServerMachine): Promise<string> {
    return await machine.query('SELECT substr(pg_walfile_name(pg_current_wal_lsn()), 1, 8)');
}

/** A shell command that overwrites a few bytes in a stored file. */
function damage(file: string, offset: number): string {
    return `printf damaged-by-the-test | dd of=${file} bs=1 seek=${offset} conv=notrunc 2>/dev/null`;
}
