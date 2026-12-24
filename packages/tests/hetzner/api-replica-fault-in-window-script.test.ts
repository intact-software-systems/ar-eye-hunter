import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TestContext } from 'vitest';

import type { ApiJsonValue } from '../../shared/api/api-json-value.ts';
import { runOwnedTestProcess, type OwnedTestProcessOutcome } from './owned-test-process.ts';

const repoRoot = path.resolve(__dirname, '../../..');
const controllerDirectory = path.join(repoRoot, 'scripts/hosted-rallar/controller');
const faultInWindowScriptPath = path.join(controllerDirectory, '20-fault-api-replica-in-window.sh');
const recipeScriptPath = path.join(controllerDirectory, '14-run-distributed-recipe.sh');
const stoppedUnit = 'rallar-api-v1-2.service';
const units = ['rallar-api-v1.service', stoppedUnit, 'rallar-api-v1-3.service'];
const stopUnit = `systemctl stop -- ${stoppedUnit}`;
const startEveryReplica = units.map((unit) => `systemctl start -- ${unit}`);
const adminToken = 'never-print-this';
const group = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const publisher = 'controller-01';
const subscribers = ['controller-02', 'controller-03'];

// The script gets a parent of its own, as the recipe script is on the host; both process ids and the output are files.
const launchBesideRunner = 'echo "$$" >"${OWNED_DIRECTORY}/runner.pid"; ' +
    'bash "$@" --runner-process-id "$$" >"${OWNED_DIRECTORY}/output" 2>&1 & echo "$!" >"${OWNED_DIRECTORY}/fault.pid"; wait "$!"';
// The output is a pipe whose reader has already left, as a dropped SSH session's is.
const launchWithoutReader = 'exec > >(:) 2>&1; wait "$!"; bash "$@" --runner-process-id "$$" & wait "$!"';
const launchRecipe = 'echo "$$" >"${OWNED_DIRECTORY}/runner.pid"; exec bash "$@"';
// The recipe script leads a process group of its own, as under `timeout`, so a test can signal the group.
const launchRecipeInOwnGroup = 'setsid bash "$@" & echo "$!" >"${OWNED_DIRECTORY}/runner.pid"; wait "$!"';
// The reader of the output leaves when the test says so.
const launchRecipeWithLeavingReader = 'exec > >(echo "${BASHPID}" >"${OWNED_DIRECTORY}/reader.pid"; ' +
    `until [[ -e "\${OWNED_DIRECTORY}/reader-may-leave" ]]; do sleep 0.1; done) 2>&1; ${launchRecipe}`;

interface FaultFixture {
    readonly directory: string;
    readonly binDirectory: string;
    readonly manifestPath: string;
    readonly recordPath: string;
}

interface FaultRecord {
    readonly outcome: string;
    readonly stopRequestedAtEpochMs: number;
    readonly stoppedAtEpochMs: number;
    readonly startedAtEpochMs: number;
}

type NotedProcess = 'runner' | 'fault' | 'reader';

interface ScriptRun {
    readonly launch: string;
    readonly args: readonly string[];
    readonly environment: Readonly<Record<string, string>>;
}

/** One reading of a page's statistics, as the control server keeps it: the page's envelope may be inside its own. */
interface AgentReading {
    readonly agentId: string;
    readonly payload: object;
}

const quickFault = { unit: stoppedUnit, holdSeconds: 1, secondsAfterWindowOpens: 0 };
const openWindow = subscribers.map((agentId) => toAgentReading(agentId, 1));
const closedWindow = [toAgentReading(publisher, 9), toAgentReading(subscribers[0], 4), toAgentReading(subscribers[1], 0)];

function toAgentReading(agentId: string, messages: number): AgentReading {
    return { agentId, payload: { kind: 'stats', payload: { counters: { messages } } } };
}

function toFaultManifest(apiReplicaFault: ApiJsonValue): object {
    return {
        distributedRunId: 'run',
        controlRunId: 'control',
        group,
        targetPolicy: { mode: 'role-map', roles: { 'room-1-publisher': [publisher], 'room-1-subscriber': subscribers } },
        metadata: { apiReplicaFault }
    };
}

/**
 * Stub `systemctl` and `curl` append to one file, so the order across both is read from it: every unit call, and the
 * control server's requests by method and path. Its run read needs the admin token and a bound, and runs OWNED_POLL_HOOK
 * before it answers with the statistics the test last wrote.
 */
async function createFaultFixture(context: TestContext, manifest: object): Promise<FaultFixture> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-api-replica-fault-in-window-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const binDirectory = path.join(directory, 'bin');
    await mkdir(binDirectory);
    const stubs = {
        // The recorder beside every run reads the units' process ids; that is not a call of the fault.
        systemctl: '[[ "$1" != show ]] || exit 1; printf "systemctl %s\\n" "$*" >>"${OWNED_DIRECTORY}/calls"',
        runuser: 'exit 1',
        id: 'echo 0',
        curl: controlServerStub
    };
    for (const [name, body] of Object.entries(stubs)) {
        await writeStub(binDirectory, name, body);
    }
    const fixture = {
        directory,
        binDirectory,
        manifestPath: path.join(directory, 'manifest.json'),
        recordPath: path.join(directory, 'run', 'api-replica-fault.json')
    };
    await writeFile(fixture.manifestPath, JSON.stringify(manifest));
    await writeFile(path.join(directory, 'control-server.env'), `RALLAR_BLACK_BOX_ADMIN_TOKEN=${adminToken}\n`);
    await writeStats(fixture, []);
    await writeRunState(fixture, 'running');
    return fixture;
}

async function writeStub(binDirectory: string, name: string, body: string): Promise<void> {
    await writeFile(path.join(binDirectory, name), `#!/usr/bin/env bash\n${body}\n`);
    await chmod(path.join(binDirectory, name), 0o755);
}

const controlServerStub = `
output='' method=GET bound='' url="\${*: -1}"
arguments=("$@")
for index in "\${!arguments[@]}"; do
    case "\${arguments[index]}" in
    -o) output="\${arguments[index + 1]}" ;;
    -X) method="\${arguments[index + 1]}" ;;
    --max-time) bound="\${arguments[index + 1]}" ;;
    esac
done
[[ "\${url}" != */api/* ]] || exit 0
printf '%s %s\\n' "\${method}" "/\${url#*//*/}" >>"\${OWNED_DIRECTORY}/calls"
if [[ "\${url}" == */runs/control\\?* ]]; then
    [[ -n "\${bound}" && "$*" == *"Authorization: Bearer ${adminToken}"* ]] || exit 22
    eval "\${OWNED_POLL_HOOK:-}"
    cat "\${OWNED_DIRECTORY}/stats.json"
    exit
fi
answer="{\\"state\\":\\"$(cat "\${OWNED_DIRECTORY}/state")\\",\\"files\\":{}}"
if [[ -n "\${output}" ]]; then printf '%s' "\${answer}" >"\${output}"; printf 200; else printf '%s' "\${answer}"; fi`;

/** Replaces the file as a whole, so no poll reads a part of it. */
async function writeStats(fixture: FaultFixture, stats: readonly AgentReading[]): Promise<void> {
    const partialPath = path.join(fixture.directory, 'stats.partial');
    await writeFile(partialPath, JSON.stringify({ runId: 'control', stats }));
    await rename(partialPath, path.join(fixture.directory, 'stats.json'));
}

async function writeRunState(fixture: FaultFixture, state: string): Promise<void> {
    await writeFile(path.join(fixture.directory, 'state'), state);
}

async function runScript(context: TestContext, fixture: FaultFixture, run: ScriptRun): Promise<OwnedTestProcessOutcome> {
    return await runOwnedTestProcess(context, {
        executable: 'bash',
        args: ['-c', run.launch, 'bash', ...run.args],
        options: {
            env: {
                PATH: `${fixture.binDirectory}${path.delimiter}${process.env.PATH}`,
                LANG: 'C',
                LC_ALL: 'C',
                OWNED_DIRECTORY: fixture.directory,
                RALLAR_CONTROL_HTTP_URL: 'http://control.test',
                RALLAR_CONTROLLER_LOCK_ROOT: path.join(fixture.directory, 'controller-lock'),
                ...run.environment
            }
        }
    });
}

async function runFaultInWindow(
    context: TestContext,
    fixture: FaultFixture,
    { launch, environment }: Omit<ScriptRun, 'args'>
): Promise<OwnedTestProcessOutcome> {
    return await runScript(context, fixture, {
        launch,
        args: [faultInWindowScriptPath, '--manifest', fixture.manifestPath, '--record', fixture.recordPath],
        environment: { RALLAR_BLACK_BOX_ADMIN_TOKEN: adminToken, ...environment }
    });
}

async function runRecipe(
    context: TestContext,
    fixture: FaultFixture,
    { launch, environment }: Omit<ScriptRun, 'args'> = { launch: launchRecipe, environment: {} }
): Promise<OwnedTestProcessOutcome> {
    return await runScript(context, fixture, {
        launch,
        args: [recipeScriptPath],
        environment: {
            RALLAR_CONTROL_ENV_FILE: path.join(fixture.directory, 'control-server.env'),
            RALLAR_DISTRIBUTED_MANIFEST_PATH: fixture.manifestPath,
            RALLAR_DISTRIBUTED_ARTIFACT_DIR: fixture.directory,
            RALLAR_DISTRIBUTED_RUN_ID: 'run',
            RALLAR_DISTRIBUTED_CONTROL_RUN_ID: 'control',
            RALLAR_BLACK_BOX_APPLICATION_ID: group.applicationId,
            RALLAR_BLACK_BOX_WORKSPACE_ID: group.workspaceId,
            RALLAR_BLACK_BOX_ROOM_ID: group.groupId,
            ...environment
        }
    });
}

/** How a run ended: `null` for exit 0, else the error that carries its exit code or signal. */
async function readEnd(run: Promise<OwnedTestProcessOutcome>): Promise<Error | null> {
    return await run.then(() => null, (reason: Error) => reason);
}

async function readCalls(fixture: FaultFixture): Promise<string[]> {
    const calls = await readFile(path.join(fixture.directory, 'calls'), 'utf8').catch(() => '');
    return calls.split('\n').filter((call) => call !== '');
}

async function readUnitCalls(fixture: FaultFixture): Promise<string[]> {
    return (await readCalls(fixture)).filter((call) => call.startsWith('systemctl '));
}

async function readPolls(fixture: FaultFixture): Promise<string[]> {
    return (await readCalls(fixture)).filter((call) => call.startsWith('GET /runs/control?'));
}

async function waitForPolls(fixture: FaultFixture, count: number): Promise<void> {
    await expect.poll(async () => (await readPolls(fixture)).length, { timeout: 15_000 }).toBeGreaterThanOrEqual(count);
}

async function waitForFirstPoll(fixture: FaultFixture): Promise<void> {
    await waitForPolls(fixture, 1);
}

async function waitForOpenWindow(fixture: FaultFixture): Promise<void> {
    await expect.poll(async () => await readFile(path.join(fixture.directory, 'output'), 'utf8').catch(() => ''), { timeout: 15_000 })
        .toContain('The publishing window is open');
}

async function waitForCall(fixture: FaultFixture, call: string): Promise<void> {
    await expect.poll(async () => await readCalls(fixture), { timeout: 15_000 }).toContain(call);
}

async function readRecord(fixture: FaultFixture): Promise<FaultRecord> {
    return JSON.parse(await readFile(fixture.recordPath, 'utf8'));
}

async function readProcessId(fixture: FaultFixture, owner: NotedProcess): Promise<number> {
    return Number(await readFile(path.join(fixture.directory, `${owner}.pid`), 'utf8'));
}

async function signalProcess(fixture: FaultFixture, owner: NotedProcess, signal: NodeJS.Signals | 0): Promise<void> {
    process.kill(await readProcessId(fixture, owner), signal);
}

async function waitForEnd(fixture: FaultFixture, owner: NotedProcess): Promise<void> {
    await expect.poll(async () => await signalProcess(fixture, owner, 0).then(() => 'running', () => 'ended'), { timeout: 10_000 })
        .toBe('ended');
}

describe('Hetzner api replica fault in the publishing window', { timeout: 30_000 }, () => {
    it('stops the replica the stated time after every subscriber has counted a message, and not before', async (context) => {
        const fixture = await createFaultFixture(context, toFaultManifest({ ...quickFault, secondsAfterWindowOpens: 2 }));
        await writeStats(fixture, closedWindow);
        const run = runFaultInWindow(context, fixture, { launch: launchBesideRunner, environment: {} });

        await waitForPolls(fixture, 3);
        expect(await readUnitCalls(fixture)).toEqual([]);
        const openedAfterEpochMs = Date.now();
        // A page that sends its statistics without an envelope of its own counts as well.
        await writeStats(fixture, [...closedWindow, { agentId: subscribers[1], payload: { counters: { messages: 1 } } }]);
        await run;

        const record = await readRecord(fixture);
        expect(record.outcome).toBe('recovered');
        expect(record.stopRequestedAtEpochMs - openedAfterEpochMs).toBeGreaterThanOrEqual(2000);
        expect(record.startedAtEpochMs - record.stoppedAtEpochMs).toBeGreaterThanOrEqual(1000);
        // The control server keeps the run's commands and events whole; a poll asks for none of them.
        expect(new Set(await readPolls(fixture))).toEqual(
            new Set([
                'GET /runs/control?limitStats=200&limitCommands=0&limitResults=0&limitEvents=0&limitReports=0&limitHeartbeats=0'
            ])
        );
        expect(await readFile(path.join(fixture.directory, 'output'), 'utf8')).not.toContain(adminToken);
    });

    it.for([
        { failure: 'is refused', firstPoll: 'exit 22' },
        { failure: 'is not JSON', firstPoll: 'echo "<html>"; exit 0' },
        { failure: 'is never answered', firstPoll: 'sleep "${bound}"; exit 28' }
    ])('polls again when a poll $failure', async ({ firstPoll }, context) => {
        const fixture = await createFaultFixture(context, toFaultManifest(quickFault));
        await writeStats(fixture, openWindow);

        await runFaultInWindow(context, fixture, {
            launch: launchBesideRunner,
            environment: { OWNED_POLL_HOOK: `[[ -e "\${OWNED_DIRECTORY}/polled" ]] || { : >"\${OWNED_DIRECTORY}/polled"; ${firstPoll}; }` }
        });

        expect(await readPolls(fixture)).toHaveLength(2);
        expect(await readRecord(fixture)).toMatchObject({ outcome: 'recovered' });
    });

    it.for(
        [
            { owner: 'fault', signal: 'SIGTERM', phase: 'before the window opens', stats: closedWindow, waitForPhase: waitForFirstPoll },
            { owner: 'fault', signal: 'SIGTERM', phase: 'after the window opened', stats: openWindow, waitForPhase: waitForOpenWindow },
            { owner: 'runner', signal: 'SIGKILL', phase: 'before the window opens', stats: closedWindow, waitForPhase: waitForFirstPoll },
            { owner: 'runner', signal: 'SIGKILL', phase: 'after the window opened', stats: openWindow, waitForPhase: waitForOpenWindow }
        ] as const
    )('touches no unit when a $signal ends the $owner $phase', async ({ owner, signal, stats, waitForPhase }, context) => {
        const fixture = await createFaultFixture(context, toFaultManifest({ ...quickFault, secondsAfterWindowOpens: 3 }));
        await writeStats(fixture, stats);
        const end = readEnd(runFaultInWindow(context, fixture, { launch: launchBesideRunner, environment: {} }));

        await waitForPhase(fixture);
        await signalProcess(fixture, owner, signal);
        await waitForEnd(fixture, 'fault');

        expect(await end).not.toBeNull();
        expect(await readUnitCalls(fixture)).toEqual([]);
        await expect(readFile(fixture.recordPath)).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('touches no unit when nobody reads its output any more, as after a lost connection', async (context) => {
        const fixture = await createFaultFixture(context, toFaultManifest(quickFault));
        await writeStats(fixture, openWindow);

        const end = await readEnd(runFaultInWindow(context, fixture, { launch: launchWithoutReader, environment: {} }));

        expect(end).not.toBeNull();
        expect(await readPolls(fixture)).toHaveLength(1);
        expect(await readUnitCalls(fixture)).toEqual([]);
    });
});

describe('Hetzner distributed recipe run with an api replica fault', { timeout: 30_000 }, () => {
    it('starts nothing for a manifest without the fault', async (context) => {
        const fixture = await createFaultFixture(context, { ...toFaultManifest(quickFault), metadata: {} });
        await writeStats(fixture, openWindow);
        const run = runRecipe(context, fixture);

        // One read waits for the ready state, the next ones for the end: a fault would have been started between them.
        await expect.poll(async () => (await readCalls(fixture)).filter((call) => call === 'GET /distributed-runs/run').length, { timeout: 10_000 })
            .toBeGreaterThanOrEqual(3);
        await writeRunState(fixture, 'passed');
        const { stdout, stderr } = await run;

        expect(await readPolls(fixture)).toEqual([]);
        expect(await readUnitCalls(fixture)).toEqual([]);
        expect(`${stdout}${stderr}`).not.toMatch(/replica fault/iu);
    });

    it('stops the replica after the start of the run and leaves the record among its artifacts', async (context) => {
        const fixture = await createFaultFixture(context, toFaultManifest(quickFault));
        await writeStats(fixture, openWindow);
        const run = runRecipe(context, fixture);

        await expect.poll(async () => (await readRecord(fixture).catch(() => null))?.outcome, { timeout: 15_000 }).toBe('recovered');
        await writeRunState(fixture, 'passed');
        const { stdout, stderr } = await run;

        const calls = await readCalls(fixture);
        expect(calls.indexOf(stopUnit)).toBeGreaterThan(calls.indexOf('POST /distributed-runs/run/start'));
        expect(JSON.parse(await readFile(path.join(fixture.directory, 'run/runner-summary.json'), 'utf8'))).toMatchObject({ ok: true });
        expect(`${stdout}${stderr}`).not.toContain(adminToken);
        expect(stderr).not.toContain('api replica fault did not complete');
    });

    it('ends a fault that outlasts its run, with every replica started before the artifacts are read, and keeps the run\'s result', async (context) => {
        const fixture = await createFaultFixture(context, toFaultManifest({ ...quickFault, holdSeconds: 120 }));
        await writeStats(fixture, openWindow);
        const run = runRecipe(context, fixture);

        await waitForCall(fixture, stopUnit);
        await writeRunState(fixture, 'passed');
        const { stderr } = await run;

        expect(await readRecord(fixture)).toMatchObject({ outcome: 'interrupted' });
        const calls = await readCalls(fixture);
        const exportAt = calls.indexOf('GET /runs/control/events.jsonl');
        expect(calls.slice(0, exportAt).filter((call) => call.startsWith('systemctl start'))).toEqual(startEveryReplica);
        expect(JSON.parse(await readFile(path.join(fixture.directory, 'run/runner-summary.json'), 'utf8'))).toMatchObject({ ok: true });
        expect(stderr).toContain('The api replica fault did not complete: exit code 143');
    });

    it.for([
        { end: 'passed', timeLimitSeconds: '60', state: 'passed' },
        { end: 'was given up at its time limit', timeLimitSeconds: '6', state: 'running' }
    ])('ends a fault that outlasts its run when nobody reads the output any more and the run $end', async ({ timeLimitSeconds, state }, context) => {
        const fixture = await createFaultFixture(context, toFaultManifest({ ...quickFault, holdSeconds: 15 }));
        await writeStats(fixture, openWindow);
        const end = readEnd(runRecipe(context, fixture, {
            launch: launchRecipeWithLeavingReader,
            environment: { RALLAR_DISTRIBUTED_TERMINAL_TIMEOUT_SECONDS: timeLimitSeconds }
        }));

        await waitForCall(fixture, stopUnit);
        await writeFile(path.join(fixture.directory, 'reader-may-leave'), '');
        await waitForEnd(fixture, 'reader');
        await writeRunState(fixture, state);
        await end;

        // The record of a fault left to itself says that the replica recovered, after the whole hold.
        await expect.poll(async () => (await readRecord(fixture).catch(() => null))?.outcome, { timeout: 25_000 }).toBeDefined();
        expect(await readRecord(fixture)).toMatchObject({ outcome: 'interrupted' });
        expect((await readUnitCalls(fixture)).slice(-3)).toEqual(startEveryReplica);
    });

    it('touches no unit when its script is killed before the fault beside it has begun', async (context) => {
        const fixture = await createFaultFixture(context, toFaultManifest(quickFault));
        await writeStats(fixture, openWindow);
        const heldBack = 'if [[ "$1" == */20-* ]]; then : >"${OWNED_DIRECTORY}/fault-held-back"; ' +
            'until [[ -e "${OWNED_DIRECTORY}/fault-may-begin" ]]; do sleep 0.1; done; fi; exec "$(type -ap setsid | sed -n 2p)" "$@"';
        await writeStub(fixture.binDirectory, 'setsid', heldBack);
        const end = readEnd(runRecipe(context, fixture));

        await expect.poll(async () => await readdir(fixture.directory), { timeout: 15_000 }).toContain('fault-held-back');
        await signalProcess(fixture, 'runner', 'SIGKILL');
        await waitForEnd(fixture, 'runner');
        await writeFile(path.join(fixture.directory, 'fault-may-begin'), '');
        // The killed script's wait for the run's state is a process of its own, and ends with that state.
        await writeRunState(fixture, 'passed');

        // The run settles once every process it left, the fault among them, has closed the output they share.
        expect(await end).toMatchObject({ signal: 'SIGKILL' });
        expect(await readUnitCalls(fixture)).toEqual([]);
        await expect(readRecord(fixture)).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it.for(['SIGTERM', 'SIGKILL'] as const)('lets the replica recover when a %s ends the process group of its script', async (signal, context) => {
        const fixture = await createFaultFixture(context, toFaultManifest({ ...quickFault, holdSeconds: 2 }));
        await writeStats(fixture, openWindow);
        const end = readEnd(runRecipe(context, fixture, { launch: launchRecipeInOwnGroup, environment: {} }));

        await waitForCall(fixture, stopUnit);
        process.kill(-await readProcessId(fixture, 'runner'), signal);

        expect(await end).not.toBeNull();
        expect(await readRecord(fixture)).toMatchObject({ outcome: 'recovered' });
    });

    it('leaves no record of an earlier run under the same id when the stop was not tried', async (context) => {
        const fixture = await createFaultFixture(context, toFaultManifest(quickFault));
        await writeStats(fixture, closedWindow);
        await mkdir(path.dirname(fixture.recordPath));
        await writeFile(fixture.recordPath, '{"outcome":"recovered"}');
        const run = runRecipe(context, fixture);

        await waitForPolls(fixture, 1);
        await writeRunState(fixture, 'passed');
        await run;

        await expect(readRecord(fixture)).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it.for([
        { refused: 'no object', manifest: toFaultManifest(null), reason: 'metadata.apiReplicaFault must be an object' },
        { refused: 'no unit', manifest: toFaultManifest({ holdSeconds: 30, secondsAfterWindowOpens: 60 }), reason: 'unit must be one of' },
        {
            refused: 'a unit that is no api replica of the host',
            manifest: toFaultManifest({ ...quickFault, unit: 'postgresql.service' }),
            reason: 'unit must be one of'
        },
        { refused: 'no hold', manifest: toFaultManifest({ unit: stoppedUnit, secondsAfterWindowOpens: 60 }), reason: 'holdSeconds must be' },
        { refused: 'a hold in text', manifest: toFaultManifest({ ...quickFault, holdSeconds: '30' }), reason: 'holdSeconds must be' },
        { refused: 'a hold above the ceiling', manifest: toFaultManifest({ ...quickFault, holdSeconds: 301 }), reason: 'holdSeconds must be' },
        { refused: 'no wait', manifest: toFaultManifest({ unit: stoppedUnit, holdSeconds: 30 }), reason: 'secondsAfterWindowOpens must be' },
        {
            refused: 'a wait of half a second',
            manifest: toFaultManifest({ ...quickFault, secondsAfterWindowOpens: 0.5 }),
            reason: 'secondsAfterWindowOpens must be'
        },
        {
            refused: 'no subscriber to open the window',
            manifest: { ...toFaultManifest(quickFault), targetPolicy: { mode: 'role-map', roles: { 'room-1-publisher': [publisher] } } },
            reason: 'targetPolicy.roles names no subscriber'
        }
    ])('refuses a fault with $refused before it asks the control server for anything', async ({ manifest, reason }, context) => {
        const fixture = await createFaultFixture(context, manifest);
        await writeRunState(fixture, 'passed');

        await expect(runRecipe(context, fixture)).rejects.toMatchObject({ stderr: expect.stringContaining(reason) });

        expect(await readCalls(fixture)).toEqual([]);
    });
});
