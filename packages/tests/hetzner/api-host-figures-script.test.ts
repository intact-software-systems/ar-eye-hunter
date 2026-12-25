import { PGlite } from '@electric-sql/pglite';
import { chmod, cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TestContext } from 'vitest';

import { runOwnedTestProcess, type OwnedTestProcessOutcome } from './owned-test-process.ts';

const repoRoot = path.resolve(__dirname, '../../..');
const controllerDirectory = path.join(repoRoot, 'scripts/hosted-rallar/controller');
const recorderScriptPath = path.join(controllerDirectory, '19-record-api-host-figures.sh');
const recipeScriptPath = path.join(controllerDirectory, '14-run-distributed-recipe.sh');
const units = ['rallar-api-v1.service', 'rallar-api-v1-2.service', 'rallar-api-v1-3.service'] as const;
const secret = 'never-record-this';
const neverAnswers = 'exec sleep 300';
/** The tables other than runtime_state_store that a run adds rows to, with the stub store's counts. */
const queueAndEventRows = {
    resource_inbox: 70,
    resource_inbox_results: 30,
    client_state_events: 12,
    group_state_events: 9,
    rtc_topology_delivery_log: 5
};

// Every launch gives the recorder a parent of its own, as the recipe script is on the host, and notes both process ids.
const launchRecorder = 'echo "$$" >"${OWNED_DIRECTORY}/runner.pid"; bash "$@" & echo "$!" >"${OWNED_DIRECTORY}/recorder.pid"; wait "$!"';
const launchRecipe = 'exec bash "$@"';
// The recipe script under `timeout`, whose TERM goes to its whole process group.
const launchRecipeUnderTimeout = 'timeout 60 bash "$@" & echo "$!" >"${OWNED_DIRECTORY}/runner.pid"; wait "$!"';
// The recorder's output is a pipe whose reader has already left, as a dropped SSH session's is.
const launchRecorderWithoutReader = `exec > >(:) 2>&1; wait "$!"; ${launchRecorder}`;

interface HostFixture {
    readonly directory: string;
    readonly binDirectory: string;
    readonly recordPath: string;
    readonly recorderScriptPath: string;
}

interface RecorderLaunch {
    readonly launch: string;
    readonly role: string;
}

interface ReplicaReading {
    readonly processId?: number | null;
    readonly residentKiB?: number | null;
    readonly notRecorded?: string;
}

interface StoreRows {
    readonly atEpochMs?: number;
    readonly tableRows?: Readonly<Record<string, number>>;
    readonly authUserRows?: number;
    readonly groupRows?: number;
    readonly notRecorded?: string;
}

interface HostFigures {
    readonly schemaVersion: number;
    readonly replicaBuilds: object;
    readonly startedAtEpochMs: number;
    readonly endedAtEpochMs: number | null;
    readonly endedBy: string | null;
    readonly sampleIntervalSeconds: number;
    readonly replicaMemory: {
        readonly notRecorded?: string;
        readonly samples?: readonly { readonly atEpochMs: number; readonly replicas: Readonly<Record<string, ReplicaReading>>; }[];
    };
    readonly storeRows: { readonly before: StoreRows; readonly after: StoreRows; };
}

interface RunnerSummary {
    readonly state: string;
    readonly ok: boolean;
}

/**
 * Stub `systemctl` answers each unit's MainPID, blank lines between them, from a file the test writes, with the id of a
 * live process or 0 for a stopped unit, so the memory is a real process's. Stub `runuser` answers the row count query
 * with one row of runtime_state_store more each time, beside the notice psql gives in a directory it cannot read.
 */
async function createHostFixture(context: TestContext): Promise<HostFixture> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-api-host-figures-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const binDirectory = path.join(directory, 'bin');
    await mkdir(binDirectory);
    const stubs = {
        systemctl: 'for unit; do [[ "${unit}" != *.service ]] || { cat "${OWNED_DIRECTORY}/${unit}.pid"; echo; }; done',
        runuser: [
            'echo row >>"${OWNED_DIRECTORY}/reads"',
            'printf %s "${PGOPTIONS:-}" >"${OWNED_DIRECTORY}/session-options"',
            'printf "%s\\0" "$@" >"${OWNED_DIRECTORY}/store-arguments"',
            'env >"${OWNED_DIRECTORY}/store-environment"',
            'echo "could not change directory to \\"/root\\": Permission denied" >&2',
            `queue_and_event_rows='${JSON.stringify(queueAndEventRows)}'`,
            'printf \'{"tableRows":{"runtime_state_store":%s,%s,"authUserRows":4,"groupRows":2,"secret":"%s"}\\n\' ' +
            `"$((100 + $(wc -l <"\${OWNED_DIRECTORY}/reads")))" "\${queue_and_event_rows:1}" "${secret}"`
        ].join('\n'),
        id: 'echo 0',
        curl: controlServerStub
    };
    for (const [name, body] of Object.entries(stubs)) {
        await writeStub(binDirectory, name, body);
    }
    const fixture = { directory, binDirectory, recordPath: path.join(directory, 'run', 'api-host-figures.json'), recorderScriptPath };
    await mkdir(path.dirname(fixture.recordPath));
    await setReplicaProcess(fixture, units[0], process.pid);
    await setReplicaProcess(fixture, units[1], process.ppid);
    await setReplicaProcess(fixture, units[2], 1);
    for (const port of [8080, 8081, 8082]) {
        await setReplicaClockAnswer(fixture, port, `echo '{"serverNowEpochMs":1,"build":{"id":"build-of-${port}","committedAtEpochMs":1}}'`);
    }
    return fixture;
}

// Each replica answers for its build on its own port, as the test's file for that port says. The control server's answer to
// every request is the run in the state the test last wrote.
const controlServerStub = `
output='' url="\${*: -1}"
if [[ "\${url}" =~ ^http://127\\.0\\.0\\.1:([0-9]+)/api/time$ ]]; then
    source "\${OWNED_DIRECTORY}/time-of-\${BASH_REMATCH[1]}"
    exit
fi
arguments=("$@")
for index in "\${!arguments[@]}"; do [[ "\${arguments[index]}" != -o ]] || output="\${arguments[index + 1]}"; done
answer="{\\"state\\":\\"$(cat "\${OWNED_DIRECTORY}/state")\\",\\"files\\":{}}"
if [[ -n "\${output}" ]]; then printf '%s' "\${answer}" >"\${output}"; printf 200; else printf '%s' "\${answer}"; fi`;

async function writeStub(binDirectory: string, name: string, body: string): Promise<void> {
    const ownedDirectory = path.dirname(binDirectory);
    await writeFile(path.join(binDirectory, name), `#!/usr/bin/env bash\nOWNED_DIRECTORY='${ownedDirectory}'\n${body}\n`);
    await chmod(path.join(binDirectory, name), 0o755);
}

async function setReplicaProcess(fixture: HostFixture, unit: string, processId: number): Promise<void> {
    await writeFile(path.join(fixture.directory, `${unit}.pid`), `${processId}\n`);
}

/** What the stub `curl` does for the clock request to the replica on this port. */
async function setReplicaClockAnswer(fixture: HostFixture, port: number, body: string): Promise<void> {
    await writeFile(path.join(fixture.directory, `time-of-${port}`), `${body}\n`);
}

/** The builds and the time the first row count began after the recorder's start, of one whole recording. */
async function recordBuilds(context: TestContext, fixture: HostFixture) {
    const run = runRecorder(context, fixture, { launch: launchRecorder, role: 'api' });
    await waitForReading(fixture, units[0], toLiveReading(process.pid));
    await signalProcess(fixture, 'recorder', 'SIGTERM');
    await run;
    const { replicaBuilds, startedAtEpochMs, storeRows } = await readFigures(fixture);
    return { replicaBuilds, delayMs: Number(storeRows.before.atEpochMs) - startedAtEpochMs };
}

function toEnvironment(fixture: HostFixture): NodeJS.ProcessEnv {
    return {
        PATH: `${fixture.binDirectory}${path.delimiter}${process.env.PATH}`,
        LANG: 'C',
        LC_ALL: 'C',
        OWNED_DIRECTORY: fixture.directory,
        // What the operator's shell exports to every script it runs.
        RALLAR_BLACK_BOX_PASSWORD: secret,
        RALLAR_BLACK_BOX_CONTROL_TOKEN: secret
    };
}

async function runRecorder(context: TestContext, fixture: HostFixture, { launch, role }: RecorderLaunch): Promise<OwnedTestProcessOutcome> {
    return await runOwnedTestProcess(context, {
        executable: 'bash',
        args: ['-c', launch, 'bash', fixture.recorderScriptPath, '--record', fixture.recordPath, '--interval-seconds', '1'],
        options: { env: { ...toEnvironment(fixture), RALLAR_CONTROLLER_ROLE: role } }
    });
}

async function waitForFirstCount(fixture: HostFixture): Promise<void> {
    await expect.poll(async () => await readFile(path.join(fixture.directory, 'reads'), 'utf8').catch(() => ''), { timeout: 10_000 })
        .not.toBe('');
}

async function readFigures(fixture: HostFixture): Promise<HostFigures> {
    return JSON.parse(await readFile(fixture.recordPath, 'utf8'));
}

/** The record is whole after every sample, so a test follows the recorder by reading it. */
async function waitForReading(fixture: HostFixture, unit: string, reading: ReplicaReading): Promise<void> {
    await expect.poll(
        async () => (await readFigures(fixture).catch(() => null))?.replicaMemory.samples?.at(-1)?.replicas[unit],
        { timeout: 10_000 }
    ).toEqual(reading);
}

async function signalProcess(fixture: HostFixture, owner: 'runner' | 'recorder', signal: NodeJS.Signals | 0): Promise<void> {
    process.kill(Number(await readFile(path.join(fixture.directory, `${owner}.pid`), 'utf8')), signal);
}

async function waitForRunnerEnd(fixture: HostFixture): Promise<void> {
    await expect.poll(async () => await signalProcess(fixture, 'runner', 0).then(() => 'running', () => 'ended'), { timeout: 10_000 }).toBe('ended');
}

/** The arguments of the row count's command, the statements last, as the recorder gave them. */
async function recordStoreArguments(context: TestContext, fixture: HostFixture): Promise<readonly string[]> {
    const run = runRecorder(context, fixture, { launch: launchRecorder, role: 'api' });
    await waitForReading(fixture, units[0], toLiveReading(process.pid));
    await signalProcess(fixture, 'recorder', 'SIGTERM');
    await run;
    return (await readFile(path.join(fixture.directory, 'store-arguments'), 'utf8')).split('\0').slice(0, -1);
}

function toLiveReading(processId: number): ReplicaReading {
    return { processId, residentKiB: expect.any(Number) };
}

describe('Hetzner api host figures recorder', { timeout: 30_000 }, () => {
    it('records each replica\'s memory through a stop and a restart under a new process, and the row counts on both sides', async (context) => {
        const fixture = await createHostFixture(context);
        const launchedAtEpochMs = Date.now();
        const run = runRecorder(context, fixture, { launch: launchRecorder, role: 'api' });

        await waitForReading(fixture, units[1], toLiveReading(process.ppid));
        await setReplicaProcess(fixture, units[1], 0);
        await waitForReading(fixture, units[1], { processId: null, residentKiB: null });
        await setReplicaProcess(fixture, units[1], process.pid);
        await waitForReading(fixture, units[1], toLiveReading(process.pid));
        await signalProcess(fixture, 'recorder', 'SIGTERM');
        const { stdout, stderr } = await run;

        const figures = await readFigures(fixture);
        expect(figures).toMatchObject({
            schemaVersion: 1,
            endedBy: 'run-ended',
            sampleIntervalSeconds: 1,
            storeRows: {
                before: { tableRows: { runtime_state_store: 101, ...queueAndEventRows }, authUserRows: 4, groupRows: 2 },
                after: { tableRows: { runtime_state_store: 102, ...queueAndEventRows }, authUserRows: 4, groupRows: 2 }
            }
        });
        const samples = figures.replicaMemory.samples ?? [];
        for (const sample of samples) {
            expect(Object.keys(sample.replicas)).toEqual(units);
            expect(sample.replicas[units[0]].residentKiB).toBeGreaterThan(1000);
        }
        const times = [
            launchedAtEpochMs,
            figures.storeRows.before.atEpochMs,
            ...samples.map((sample) => sample.atEpochMs),
            figures.storeRows.after.atEpochMs,
            Date.now()
        ];
        expect(times).toEqual(times.toSorted((left, right) => Number(left) - Number(right)));
        expect(`${stdout}${stderr}${await readFile(fixture.recordPath, 'utf8')}`).not.toContain(secret);
        // The database server ends the count itself: it goes on with a query whose client is gone.
        expect(await readFile(path.join(fixture.directory, 'session-options'), 'utf8')).toMatch(/statement_timeout=\d+s .*lock_timeout=\d+s/u);
    });

    it('records the build each replica states on its own port, and that one states none', async (context) => {
        const fixture = await createHostFixture(context);
        await setReplicaClockAnswer(fixture, 8081, 'echo \'{"serverNowEpochMs":1,"build":null}\'');

        expect((await recordBuilds(context, fixture)).replicaBuilds).toEqual({
            [units[0]]: 'build-of-8080',
            [units[1]]: null,
            [units[2]]: 'build-of-8082'
        });
    });

    it('says why it recorded no build of a replica, and records the rest', async (context) => {
        const fixture = await createHostFixture(context);
        await setReplicaClockAnswer(fixture, 8080, `echo ${secret} >&2; exit 7`);
        await setReplicaClockAnswer(fixture, 8081, `echo '<html>${secret}'`);
        await setReplicaClockAnswer(fixture, 8082, 'echo \'{"serverNowEpochMs":1}\'');

        expect((await recordBuilds(context, fixture)).replicaBuilds).toEqual({
            [units[0]]: { notRecorded: 'GET /api/time failed with curl exit code 7' },
            [units[1]]: { notRecorded: 'GET /api/time answered without a build' },
            [units[2]]: { notRecorded: 'GET /api/time answered without a build' }
        });
    });

    it('waits 2 s for all the builds together when no replica answers', async (context) => {
        const fixture = await createHostFixture(context);
        for (const port of [8080, 8081, 8082]) {
            await setReplicaClockAnswer(fixture, port, neverAnswers);
        }

        const { replicaBuilds, delayMs } = await recordBuilds(context, fixture);

        const unread = { notRecorded: 'GET /api/time gave no answer within 2 s' };
        expect(replicaBuilds).toEqual({ [units[0]]: unread, [units[1]]: unread, [units[2]]: unread });
        // One wait after another would be 6 s.
        expect(delayMs).toBeLessThan(4_000);
    });

    it('gives the row count\'s command nothing of what the operator\'s shell exports', async (context) => {
        const fixture = await createHostFixture(context);

        await recordStoreArguments(context, fixture);

        const environment = await readFile(path.join(fixture.directory, 'store-environment'), 'utf8');
        expect(environment).toContain('PGOPTIONS=');
        expect(environment).not.toContain(secret);
        expect(environment).not.toContain('RALLAR_');
    });

    it('counts in the API\'s database, in a transaction that can write nothing', async (context) => {
        const storeArguments = await recordStoreArguments(context, await createHostFixture(context));
        expect(storeArguments[storeArguments.indexOf('-d') + 1]).toBe('rallar_api_v1');

        const store = await PGlite.create();
        context.onTestFinished(() => store.close());
        await store.exec(`CREATE TABLE runtime_state_store (store_namespace text);
            INSERT INTO runtime_state_store VALUES ('auth-users:by-username'), ('group-state:groups'), ('other');
            ${Object.keys(queueAndEventRows).map((table) => `CREATE TABLE ${table} ();`).join('\n')}`);
        const statements = storeArguments.at(-1) ?? '';
        const [counts] = (await store.exec(statements)).flatMap(({ rows }) => rows);
        expect(counts).toEqual({
            json_build_object: {
                tableRows: { runtime_state_store: 3, ...Object.fromEntries(Object.keys(queueAndEventRows).map((table) => [table, 0])) },
                authUserRows: 1,
                groupRows: 1
            }
        });

        // A table whose reading writes: only the transaction's own mode can stop that.
        await store.exec(`CREATE TABLE written (at_read int);
            DROP TABLE resource_inbox;
            CREATE FUNCTION write_on_read() RETURNS SETOF int LANGUAGE sql VOLATILE AS 'INSERT INTO written VALUES (1) RETURNING at_read';
            CREATE VIEW resource_inbox AS SELECT * FROM write_on_read();`);
        await expect(store.exec(statements)).rejects.toMatchObject({ code: '25006' });
    });

    it('ends by itself at its limit of 1,440 samples, so that a run without an end leaves a bounded record', async (context) => {
        const fixture = await createHostFixture(context);
        const script = await readFile(recorderScriptPath, 'utf8');
        expect(script.match(/^MAX_SAMPLES=.*$/gm)).toEqual(['MAX_SAMPLES=1440']);
        // 1,440 samples take over a minute even without their pauses, so a copy with a limit of 3 shows that the limit holds.
        const shortenedDirectory = path.join(fixture.directory, 'controller');
        await cp(controllerDirectory, shortenedDirectory, { recursive: true });
        const shortenedScriptPath = path.join(shortenedDirectory, path.basename(recorderScriptPath));
        await writeFile(shortenedScriptPath, script.replace('MAX_SAMPLES=1440', 'MAX_SAMPLES=3'));

        await runRecorder(context, { ...fixture, recorderScriptPath: shortenedScriptPath }, { launch: launchRecorder, role: 'api' });

        const figures = await readFigures(fixture);
        expect(figures.endedBy).toBe('sample-limit');
        expect(figures.replicaMemory.samples).toHaveLength(3);
        expect(figures.storeRows.after.tableRows).toMatchObject({ runtime_state_store: 102 });
    });

    it('ends by itself when the script that started it is killed, with a whole record', async (context) => {
        const fixture = await createHostFixture(context);
        const run = runRecorder(context, fixture, { launch: launchRecorder, role: 'api' });

        await waitForReading(fixture, units[0], toLiveReading(process.pid));
        await signalProcess(fixture, 'runner', 'SIGKILL');

        // The run settles once the recorder has closed the output it shares with the killed script.
        await expect(run).rejects.toMatchObject({ signal: 'SIGKILL' });
        expect(await readFigures(fixture)).toMatchObject({ endedBy: 'runner-gone', storeRows: { after: { tableRows: { runtime_state_store: 102 } } } });
    });

    it('ends by itself when nobody reads its output any more, as after a lost connection', async (context) => {
        const fixture = await createHostFixture(context);

        await runRecorder(context, fixture, { launch: launchRecorderWithoutReader, role: 'api' });

        expect(await readFigures(fixture)).toMatchObject({ endedBy: 'output-gone', storeRows: { after: { tableRows: { runtime_state_store: 102 } } } });
    });

    it('says what it could not record and why, and records the rest', async (context) => {
        const fixture = await createHostFixture(context);
        await writeStub(fixture.binDirectory, 'systemctl', `echo ${secret} >&2; exit 4`);
        await writeStub(fixture.binDirectory, 'runuser', `echo ${secret} >&2; exit 8`);
        const run = runRecorder(context, fixture, { launch: launchRecorder, role: 'api' });

        await waitForReading(fixture, units[2], { notRecorded: 'systemctl show failed with exit code 4' });
        await signalProcess(fixture, 'recorder', 'SIGTERM');
        await run;

        const unread = { notRecorded: 'the store\'s row counts could not be read (exit code 8)' };
        expect((await readFigures(fixture)).storeRows).toEqual({ before: unread, after: unread });
        expect(await readFile(fixture.recordPath, 'utf8')).not.toContain(secret);
    });

    it.for([
        {
            refusal: 'echo "ERROR:  55P03" >&2; exit 1',
            before: 'the row count was cut off: it waited more than 2 s for a lock on a table',
            after: 'the row count was cut off: it waited more than 2 s for a lock on a table'
        },
        {
            refusal: 'echo "ERROR:  57014" >&2; exit 1',
            before: 'the row count was cut off: the database server had not finished it after 15 s',
            after: 'the row count was cut off: the database server had not finished it after 8 s'
        },
        { refusal: 'echo not-counts', before: 'the store answered without the row counts', after: 'the store answered without the row counts' }
    ])('says why no row count was recorded: $before', async ({ refusal, before, after }, context) => {
        const fixture = await createHostFixture(context);
        await writeStub(fixture.binDirectory, 'runuser', refusal);
        const run = runRecorder(context, fixture, { launch: launchRecorder, role: 'api' });

        await waitForReading(fixture, units[0], toLiveReading(process.pid));
        await signalProcess(fixture, 'recorder', 'SIGTERM');
        await run;

        expect((await readFigures(fixture)).storeRows).toEqual({ before: { notRecorded: before }, after: { notRecorded: after } });
    });

    it('ends within 14 s of the run when neither the store nor systemd answers any more', async (context) => {
        const fixture = await createHostFixture(context);
        await writeStub(fixture.binDirectory, 'systemctl', neverAnswers);
        await writeStub(fixture.binDirectory, 'runuser', 'echo not-counts');
        const run = runRecorder(context, fixture, { launch: launchRecorder, role: 'api' });

        await waitForReading(fixture, units[2], { notRecorded: 'systemctl show failed with exit code 124' });
        await writeStub(fixture.binDirectory, 'runuser', neverAnswers);
        const runEndedAtEpochMs = Date.now();
        await signalProcess(fixture, 'recorder', 'SIGTERM');
        await run;

        expect(Date.now() - runEndedAtEpochMs).toBeLessThan(14_000);
        const after = { notRecorded: 'the row count was cut off: the store gave no answer within 9 s' };
        expect(await readFigures(fixture)).toMatchObject({ endedBy: 'run-ended', storeRows: { after } });
    });

    it('does not count again when the run ends during the count before it', async (context) => {
        const fixture = await createHostFixture(context);
        await writeStub(fixture.binDirectory, 'runuser', `echo row >>"\${OWNED_DIRECTORY}/reads"; ${neverAnswers}`);
        const run = runRecorder(context, fixture, { launch: launchRecorder, role: 'api' });

        await waitForFirstCount(fixture);
        await signalProcess(fixture, 'recorder', 'SIGTERM');
        await run;

        expect(await readFigures(fixture)).toMatchObject({
            endedBy: 'run-ended',
            replicaMemory: { samples: [] },
            storeRows: { after: { notRecorded: 'the run ended during the count before it' } }
        });
    });

    it('records nothing on a host of another role, and says so', async (context) => {
        const fixture = await createHostFixture(context);

        await runRecorder(context, fixture, { launch: launchRecorder, role: 'control' });

        const elsewhere = { notRecorded: 'this host has the control role; the api replicas and their store are on the api host' };
        expect(await readFigures(fixture)).toMatchObject({
            endedBy: 'not-an-api-host',
            replicaBuilds: elsewhere,
            replicaMemory: elsewhere,
            storeRows: { before: elsewhere, after: elsewhere }
        });
    });
});

describe('Hetzner distributed recipe run with the api host figures recorder', { timeout: 30_000 }, () => {
    async function runRecipe(context: TestContext, fixture: HostFixture, launch: string): Promise<OwnedTestProcessOutcome> {
        const manifestPath = path.join(fixture.directory, 'manifest.json');
        const group = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
        await writeFile(manifestPath, JSON.stringify({ distributedRunId: 'run', controlRunId: 'control', group }));
        return await runOwnedTestProcess(context, {
            executable: 'bash',
            args: ['-c', launch, 'bash', recipeScriptPath],
            options: {
                env: {
                    ...toEnvironment(fixture),
                    RALLAR_CONTROL_ENV_FILE: '/dev/null',
                    RALLAR_DISTRIBUTED_MANIFEST_PATH: manifestPath,
                    RALLAR_DISTRIBUTED_ARTIFACT_DIR: fixture.directory,
                    RALLAR_DISTRIBUTED_RUN_ID: 'run',
                    RALLAR_DISTRIBUTED_CONTROL_RUN_ID: 'control',
                    RALLAR_BLACK_BOX_APPLICATION_ID: group.applicationId,
                    RALLAR_BLACK_BOX_WORKSPACE_ID: group.workspaceId,
                    RALLAR_BLACK_BOX_ROOM_ID: group.groupId
                }
            }
        });
    }

    async function readRunnerSummary(fixture: HostFixture): Promise<RunnerSummary> {
        return JSON.parse(await readFile(path.join(fixture.directory, 'run', 'runner-summary.json'), 'utf8'));
    }

    it('leaves the record among the run\'s artifacts, ended with the run', async (context) => {
        const fixture = await createHostFixture(context);
        await writeFile(path.join(fixture.directory, 'state'), 'running');
        const run = runRecipe(context, fixture, launchRecipe);

        await waitForReading(fixture, units[0], toLiveReading(process.pid));
        await writeFile(path.join(fixture.directory, 'state'), 'passed');
        await run;

        expect(await readFigures(fixture)).toMatchObject({
            endedBy: 'run-ended',
            sampleIntervalSeconds: 5,
            storeRows: { before: { tableRows: { runtime_state_store: 101 } }, after: { tableRows: { runtime_state_store: 102 } } }
        });
        expect(await readRunnerSummary(fixture)).toMatchObject({ state: 'passed', ok: true });
    });

    it('passes a passed run whose recorder cannot write its record, and logs that nothing was recorded', async (context) => {
        const fixture = await createHostFixture(context);
        await mkdir(fixture.recordPath);
        await writeFile(path.join(fixture.directory, 'state'), 'running');
        const run = runRecipe(context, fixture, launchRecipe);

        await waitForFirstCount(fixture);
        await writeFile(path.join(fixture.directory, 'state'), 'passed');
        const { stderr } = await run;

        expect(await readRunnerSummary(fixture)).toMatchObject({ state: 'passed', ok: true });
        expect(stderr).toContain('The api host figures were not recorded');
    });

    it('keeps the figures up to a disk that fills up during the run, and logs that they end early', async (context) => {
        const fixture = await createHostFixture(context);
        await writeFile(path.join(fixture.directory, 'state'), 'running');
        const run = runRecipe(context, fixture, launchRecipe);

        await waitForReading(fixture, units[0], toLiveReading(process.pid));
        await symlink('/dev/full', `${fixture.recordPath}.partial`);
        await expect.poll(async () => await readdir(path.dirname(fixture.recordPath)), { timeout: 10_000 }).not.toContain('api-host-figures.json.partial');
        await writeFile(path.join(fixture.directory, 'state'), 'passed');
        const { stderr } = await run;

        expect(await readRunnerSummary(fixture)).toMatchObject({ state: 'passed', ok: true });
        expect((await readFigures(fixture)).replicaMemory.samples).not.toEqual([]);
        expect(stderr).toContain('The api host figures end before the run did');
    });

    it('leaves a whole record when `timeout` cuts the run off during the first count', async (context) => {
        const fixture = await createHostFixture(context);
        const answer = await readFile(path.join(fixture.binDirectory, 'runuser'), 'utf8');
        await writeStub(fixture.binDirectory, 'runuser', `${answer}\nwhile [[ ! -e "\${OWNED_DIRECTORY}/runner-ended" ]]; do sleep 0.1; done`);
        await writeFile(path.join(fixture.directory, 'state'), 'running');
        const run = runRecipe(context, fixture, launchRecipeUnderTimeout);

        await waitForFirstCount(fixture);
        await signalProcess(fixture, 'runner', 'SIGTERM');
        await waitForRunnerEnd(fixture);
        await writeFile(path.join(fixture.directory, 'runner-ended'), '');

        // The shell gives 143 for GNU's `timeout`, which ends by the signal, and for the one of Ubuntu 26.04, which exits with it.
        await expect(run).rejects.toMatchObject({ code: 143 });
        expect(await readFigures(fixture)).toMatchObject({
            endedBy: 'runner-gone',
            storeRows: { before: { tableRows: { runtime_state_store: 101 } }, after: { tableRows: { runtime_state_store: 102 } } }
        });
    });
});
