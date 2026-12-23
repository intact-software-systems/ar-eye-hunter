import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TestContext } from 'vitest';

import { runOwnedTestProcess, type OwnedTestProcessOutcome } from './owned-test-process.ts';

const repoRoot = path.resolve(__dirname, '../../..');
const faultScriptPath = path.join(repoRoot, 'scripts/hosted-rallar/controller/18-fault-api-replica.sh');
const stoppedUnit = 'rallar-api-v1-2.service';
const stopUnit = `systemctl stop -- ${stoppedUnit}`;
const checkEveryReplica = [
    'systemctl is-active --quiet -- rallar-api-v1.service',
    'systemctl is-active --quiet -- rallar-api-v1-2.service',
    'systemctl is-active --quiet -- rallar-api-v1-3.service'
];
const startEveryReplica = [
    'systemctl start -- rallar-api-v1.service',
    'systemctl start -- rallar-api-v1-2.service',
    'systemctl start -- rallar-api-v1-3.service'
];

// The script replaces the launching shell, so the recorded process id is the script's own. OWNED_OUTPUT_GONE gives it
// output and error pipes whose reader has already left, as a dropped SSH session does.
const launchFault = 'echo "$$" >"${OWNED_PID}"; [[ -z "${OWNED_OUTPUT_GONE:-}" ]] || { exec > >(:) 2>&1; wait "$!"; }; exec bash "$@"';

// A request that is never answered: it ends only when curl's own --max-time does.
const hangUntilMaxTime = 'while (($# > 0)); do [[ "$1" != --max-time ]] || bound="$2"; shift; done; sleep "${bound:-30}"; exit 28';

interface FaultFixture {
    readonly directory: string;
    readonly binDirectory: string;
    readonly blockPath: string;
    readonly callsPath: string;
    readonly pidPath: string;
    readonly recordPath: string;
}

interface FaultRun {
    readonly args: readonly string[];
    readonly environment: Readonly<Record<string, string>>;
}

interface FaultRecord {
    readonly unit: string;
    readonly port: number;
    readonly holdSeconds: number;
    readonly stopMode: string;
    readonly stopRequestedAtEpochMs: number | null;
    readonly stoppedAtEpochMs: number | null;
    readonly startedAtEpochMs: number | null;
    readonly healthyAtEpochMs: number | null;
    readonly outcome: string;
}

interface FaultOutput {
    readonly output: string;
    readonly environment: Readonly<Record<string, string>>;
}

interface InterruptedHold {
    readonly first: NodeJS.Signals;
    readonly second: NodeJS.Signals;
    readonly code: number;
}

interface RefusedArguments {
    readonly refused: string;
    readonly options: Partial<Record<'unit' | 'hold' | 'healthAttempts' | 'record', string>>;
    readonly environment: Readonly<Record<string, string>>;
    readonly stderr: RegExp;
}

/**
 * Stub `systemctl` and `curl` append their calls to one file, so the order across both is read from it.
 * Each then runs its hook, the shell text a test passes to make one call slow, fail or hang.
 */
async function createFaultFixture(context: TestContext): Promise<FaultFixture> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-api-replica-fault-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const binDirectory = path.join(directory, 'bin');
    await mkdir(binDirectory);
    const stubs = {
        systemctl: 'printf "systemctl %s\\n" "$*" >>"${OWNED_CALLS}"; eval "${OWNED_SYSTEMCTL_HOOK:-}"',
        curl: 'printf "curl %s\\n" "${@: -1}" >>"${OWNED_CALLS}"; eval "${OWNED_CURL_HOOK:-}"',
        // The script refuses a caller that is not root before it reads anything else.
        id: 'echo "${OWNED_USER_ID:-0}"'
    };
    for (const [name, body] of Object.entries(stubs)) {
        await writeFile(path.join(binDirectory, name), `#!/usr/bin/env bash\n${body}\n`);
        await chmod(path.join(binDirectory, name), 0o755);
    }
    const blockPath = path.join(directory, 'blocked');
    await writeFile(blockPath, '');
    return {
        directory,
        binDirectory,
        blockPath,
        callsPath: path.join(directory, 'calls.log'),
        pidPath: path.join(directory, 'fault.pid'),
        recordPath: path.join(directory, 'operation', 'fault.json')
    };
}

/** A second invocation on the same host: the same stubs, calls and controller lock, its own process and record. */
function createSecondInvocation(fixture: FaultFixture): FaultFixture {
    return { ...fixture, pidPath: `${fixture.pidPath}.second`, recordPath: `${fixture.recordPath}.second` };
}

/**
 * A systemctl hook that keeps every call of one verb from returning until the test releases it, so a test
 * signals a script that is known to be inside that call. Removing the fixture releases it as well.
 */
function blockSystemctl(verb: string): Readonly<Record<string, string>> {
    return { OWNED_SYSTEMCTL_HOOK: `[[ "$1" != ${verb} ]] || while [[ -e "\${OWNED_BLOCK}" ]]; do sleep 0.05; done` };
}

async function releaseSystemctl(fixture: FaultFixture): Promise<void> {
    await rm(fixture.blockPath);
}

function faultArgs(fixture: FaultFixture, unit: string, holdSeconds: number): string[] {
    return ['--unit', unit, '--hold-seconds', String(holdSeconds), '--record', fixture.recordPath];
}

async function runFault(context: TestContext, fixture: FaultFixture, run: FaultRun): Promise<OwnedTestProcessOutcome> {
    return await runOwnedTestProcess(context, {
        executable: 'bash',
        args: ['-c', launchFault, 'bash', faultScriptPath, ...run.args],
        options: {
            env: {
                PATH: `${fixture.binDirectory}${path.delimiter}${process.env.PATH}`,
                LANG: 'C',
                LC_ALL: 'C',
                OWNED_BLOCK: fixture.blockPath,
                OWNED_CALLS: fixture.callsPath,
                OWNED_PID: fixture.pidPath,
                RALLAR_CONTROLLER_LOCK_ROOT: path.join(fixture.directory, 'controller-lock'),
                ...run.environment
            }
        }
    });
}

/** How a run ended: `null` for exit 0, else the error that carries its exit code or signal. */
async function readFaultEnd(run: Promise<OwnedTestProcessOutcome>): Promise<Error | null> {
    return await run.then(() => null, (reason: Error) => reason);
}

async function readCalls(fixture: FaultFixture): Promise<string[]> {
    const calls = await readFile(fixture.callsPath, 'utf8').catch(() => '');
    return calls.split('\n').filter((call) => call !== '');
}

async function waitForCall(fixture: FaultFixture, call: string): Promise<void> {
    await expect.poll(async () => await readCalls(fixture), { timeout: 10_000 }).toContain(call);
}

/** The calls of a fault that ran to its health check: the fleet check, the fault itself, then the restore. */
function completedFaultCalls(unit: string, port: number): string[] {
    return [
        ...checkEveryReplica,
        `systemctl stop -- ${unit}`,
        `systemctl start -- ${unit}`,
        `curl http://127.0.0.1:${port}/api/config`,
        ...startEveryReplica
    ];
}

async function readFaultPid(fixture: FaultFixture): Promise<number> {
    return Number(await readFile(fixture.pidPath, 'utf8'));
}

/** The command lines of the script's child processes; none before the script has started. */
async function readFaultChildren(fixture: FaultFixture): Promise<string[]> {
    const faultPid = await readFile(fixture.pidPath, 'utf8').then((pid) => pid.trim(), () => 'unstarted');
    const children = await readFile(`/proc/${faultPid}/task/${faultPid}/children`, 'utf8').catch(() => '');
    return await Promise.all(
        children.split(' ').filter((child) => child !== '').map(
            async (child) => await readFile(`/proc/${child}/cmdline`, 'utf8').catch(() => '')
        )
    );
}

/** Resolves once the script waits on its hold: its only child then is the hold's `sleep`. */
async function waitForHold(fixture: FaultFixture): Promise<void> {
    await expect.poll(async () => await readFaultChildren(fixture), { timeout: 10_000 }).toEqual([expect.stringMatching(/^sleep\0/)]);
}

async function signalFault(fixture: FaultFixture, signal: NodeJS.Signals): Promise<void> {
    process.kill(await readFaultPid(fixture), signal);
}

async function readFaultRecord(fixture: FaultFixture): Promise<FaultRecord> {
    return JSON.parse(await readFile(fixture.recordPath, 'utf8'));
}

describe('Hetzner api replica fault script', () => {
    it.for<FaultOutput>([
        { output: 'open', environment: {} },
        { output: 'gone', environment: { OWNED_OUTPUT_GONE: '1' } }
    ])(
        'stops only the named replica, holds, starts it, waits for its own loopback port and records the fault with its output $output',
        async (input, context) => {
            const fixture = await createFaultFixture(context);
            const launchedAtEpochMs = Date.now();

            await runFault(context, fixture, { args: faultArgs(fixture, stoppedUnit, 1), environment: input.environment });

            expect(await readCalls(fixture)).toEqual(completedFaultCalls(stoppedUnit, 8081));
            const record = await readFaultRecord(fixture);
            expect(record).toMatchObject({ unit: stoppedUnit, port: 8081, holdSeconds: 1, stopMode: 'graceful', outcome: 'recovered' });
            expect(record.stopRequestedAtEpochMs).toBeGreaterThanOrEqual(launchedAtEpochMs);
            expect(record.stoppedAtEpochMs).toBeGreaterThanOrEqual(record.stopRequestedAtEpochMs ?? Number.NaN);
            expect((record.startedAtEpochMs ?? Number.NaN) - (record.stoppedAtEpochMs ?? Number.NaN)).toBeGreaterThanOrEqual(1000);
            expect(record.healthyAtEpochMs).toBeGreaterThanOrEqual(record.startedAtEpochMs ?? Number.NaN);
        }
    );

    // Ubuntu 26.04's date prints %3N without its leading zeros, so 90 ms past the second reads as 900. The stub is wrong
    // on every call, where that date is wrong on one in ten.
    it('records the true time of each step when date prints wrong milliseconds', async (context) => {
        const fixture = await createFaultFixture(context);
        const datePath = path.join(fixture.binDirectory, 'date');
        await writeFile(datePath, '#!/usr/bin/env bash\necho "${EPOCHSECONDS}9"\n');
        await chmod(datePath, 0o755);
        const launchedAtEpochMs = Date.now();

        await runFault(context, fixture, { args: faultArgs(fixture, stoppedUnit, 1), environment: {} });

        const endedAtEpochMs = Date.now();
        const record = await readFaultRecord(fixture);
        const steps = [record.stopRequestedAtEpochMs, record.stoppedAtEpochMs, record.startedAtEpochMs, record.healthyAtEpochMs];
        for (const stepAtEpochMs of steps) {
            expect(stepAtEpochMs).toBeGreaterThanOrEqual(launchedAtEpochMs);
            expect(stepAtEpochMs).toBeLessThanOrEqual(endedAtEpochMs);
        }
    });

    // A fault script that is told to end during the hold must not leave the fleet a replica short, and a caller
    // that signals again while the replicas are starting must not end that either.
    it.for<InterruptedHold>([
        { first: 'SIGTERM', second: 'SIGTERM', code: 143 },
        { first: 'SIGINT', second: 'SIGTERM', code: 130 }
    ])('starts every api replica when $first ends the hold and $second arrives during the starts', async (input, context) => {
        const fixture = await createFaultFixture(context);

        const end = readFaultEnd(runFault(context, fixture, { args: faultArgs(fixture, stoppedUnit, 120), environment: blockSystemctl('start') }));
        await waitForHold(fixture);
        await signalFault(fixture, input.first);
        await waitForCall(fixture, startEveryReplica[0]);
        await signalFault(fixture, input.second);
        await releaseSystemctl(fixture);

        expect(await end).toMatchObject({ code: input.code });
        expect(await readCalls(fixture)).toEqual([...checkEveryReplica, stopUnit, ...startEveryReplica]);
        const record = await readFaultRecord(fixture);
        expect(record).toMatchObject({ outcome: 'interrupted', healthyAtEpochMs: null });
        expect(record.startedAtEpochMs).toBeGreaterThanOrEqual(record.stoppedAtEpochMs ?? Number.NaN);
    });

    it('records a stop that completed although it was terminated while stopping', async (context) => {
        const fixture = await createFaultFixture(context);

        const end = readFaultEnd(runFault(context, fixture, { args: faultArgs(fixture, stoppedUnit, 120), environment: blockSystemctl('stop') }));
        await waitForCall(fixture, stopUnit);
        await signalFault(fixture, 'SIGTERM');
        const stopReturnedAfterEpochMs = Date.now();
        await releaseSystemctl(fixture);

        expect(await end).toMatchObject({ code: 143 });
        expect(await readCalls(fixture)).toEqual([...checkEveryReplica, stopUnit, ...startEveryReplica]);
        const record = await readFaultRecord(fixture);
        expect(record.outcome).toBe('interrupted');
        expect(record.stoppedAtEpochMs).toBeGreaterThanOrEqual(stopReturnedAfterEpochMs);
    });

    it('starts nothing when it is terminated before its stop', async (context) => {
        const fixture = await createFaultFixture(context);

        const end = readFaultEnd(runFault(context, fixture, { args: faultArgs(fixture, stoppedUnit, 1), environment: blockSystemctl('is-active') }));
        await waitForCall(fixture, checkEveryReplica[0]);
        await signalFault(fixture, 'SIGTERM');
        await releaseSystemctl(fixture);

        expect(await end).toMatchObject({ code: 143 });
        expect(await readCalls(fixture)).toEqual(checkEveryReplica.slice(0, 1));
        expect(await readFaultRecord(fixture)).toMatchObject({ outcome: 'interrupted', stopRequestedAtEpochMs: null, startedAtEpochMs: null });
    });

    // Bash runs the exit trap for these signals too, so the replicas are started, but nothing names the signal.
    it('starts every api replica and records a failure when a signal it does not name ends the hold', async (context) => {
        const fixture = await createFaultFixture(context);

        const end = readFaultEnd(runFault(context, fixture, { args: faultArgs(fixture, stoppedUnit, 120), environment: {} }));
        await waitForHold(fixture);
        await signalFault(fixture, 'SIGUSR1');

        expect(await end).not.toBeNull();
        expect(await readCalls(fixture)).toEqual([...checkEveryReplica, stopUnit, ...startEveryReplica]);
        expect(await readFaultRecord(fixture)).toMatchObject({ outcome: 'failed', healthyAtEpochMs: null });
    });

    it('starts every api replica and records the failure when the stop fails', async (context) => {
        const fixture = await createFaultFixture(context);

        const run = runFault(context, fixture, {
            args: faultArgs(fixture, stoppedUnit, 1),
            environment: { OWNED_SYSTEMCTL_HOOK: '[[ "$1" != stop ]] || exit 1' }
        });

        await expect(run).rejects.toMatchObject({ code: 1 });
        expect(await readCalls(fixture)).toEqual([...checkEveryReplica, stopUnit, ...startEveryReplica]);
        expect(await readFaultRecord(fixture)).toMatchObject({ outcome: 'failed', stoppedAtEpochMs: null });
    });

    it('gives up on a replica that never answers within the stated bound, exits non-zero and starts every replica', async (context) => {
        const fixture = await createFaultFixture(context);
        const launchedAtEpochMs = Date.now();

        const run = runFault(context, fixture, {
            args: [...faultArgs(fixture, 'rallar-api-v1-3.service', 1), '--health-attempts', '1'],
            environment: { OWNED_CURL_HOOK: hangUntilMaxTime }
        });

        await expect(run).rejects.toMatchObject({ code: 1 });
        // The 1 s hold, then one attempt of at most 3 s, with as much again for process starts on a loaded runner.
        expect(Date.now() - launchedAtEpochMs).toBeLessThan(8_000);
        expect(await readCalls(fixture)).toEqual(completedFaultCalls('rallar-api-v1-3.service', 8082));
        expect(await readFaultRecord(fixture)).toMatchObject({ unit: 'rallar-api-v1-3.service', outcome: 'unhealthy', healthyAtEpochMs: null });
    }, 15_000);

    it('exits non-zero when the record cannot be written after the replica is back', async (context) => {
        const fixture = await createFaultFixture(context);

        const run = runFault(context, fixture, {
            args: faultArgs(fixture, stoppedUnit, 1),
            environment: { OWNED_SYSTEMCTL_HOOK: `[[ "$1" != stop ]] || rm -rf '${path.dirname(fixture.recordPath)}'` }
        });

        await expect(run).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('Could not write the fault record') });
        expect(await readCalls(fixture)).toEqual(completedFaultCalls(stoppedUnit, 8081));
    });

    it('refuses, stopping nothing, while another invocation holds the controller lock', async (context) => {
        const holder = await createFaultFixture(context);
        const refused = createSecondInvocation(holder);
        const holderEnd = readFaultEnd(runFault(context, holder, { args: faultArgs(holder, stoppedUnit, 120), environment: {} }));
        await waitForCall(holder, stopUnit);

        const run = runFault(context, refused, { args: faultArgs(refused, 'rallar-api-v1-3.service', 1), environment: {} });

        await expect(run).rejects.toMatchObject({ code: 3 });
        expect(await readCalls(holder)).toEqual([...checkEveryReplica, stopUnit]);
        expect(await readFaultRecord(refused)).toMatchObject({ unit: 'rallar-api-v1-3.service', outcome: 'refused', stopRequestedAtEpochMs: null });
        await signalFault(holder, 'SIGTERM');
        expect(await holderEnd).toMatchObject({ code: 143 });
    });

    // The hold waits on a background process that outlives a killed script. The run ends only when its output
    // closes, so that process must hold neither the output nor the controller lock.
    it('closes its output, leaves no earlier record and frees the controller lock when it is killed during the hold', async (context) => {
        const killed = await createFaultFixture(context);
        const next = createSecondInvocation(killed);
        await mkdir(path.dirname(killed.recordPath));
        await writeFile(killed.recordPath, '{"outcome":"recovered"}');
        const killedEnd = readFaultEnd(runFault(context, killed, { args: faultArgs(killed, stoppedUnit, 10), environment: {} }));
        await waitForHold(killed);
        await signalFault(killed, 'SIGKILL');

        expect(await killedEnd).toMatchObject({ signal: 'SIGKILL' });
        expect(await readFile(killed.recordPath, 'utf8')).toBe('');
        await runFault(context, next, { args: faultArgs(next, stoppedUnit, 1), environment: {} });
        expect(await readFaultRecord(next)).toMatchObject({ outcome: 'recovered' });
    });

    it('refuses, stopping nothing, when a replica is not active', async (context) => {
        const fixture = await createFaultFixture(context);

        const run = runFault(context, fixture, {
            args: faultArgs(fixture, stoppedUnit, 1),
            environment: { OWNED_SYSTEMCTL_HOOK: '[[ "$*" != "is-active --quiet -- rallar-api-v1-3.service" ]] || exit 3' }
        });

        await expect(run).rejects.toMatchObject({ code: 3, stderr: expect.stringContaining('rallar-api-v1-3.service is not active') });
        expect(await readCalls(fixture)).toEqual(checkEveryReplica);
        expect(await readFaultRecord(fixture)).toMatchObject({ outcome: 'refused', stopRequestedAtEpochMs: null, startedAtEpochMs: null });
    });

    it('records the refusal and exits 3 when a replica is not active and its output is gone', async (context) => {
        const fixture = await createFaultFixture(context);

        const run = runFault(context, fixture, {
            args: faultArgs(fixture, stoppedUnit, 1),
            environment: { OWNED_OUTPUT_GONE: '1', OWNED_SYSTEMCTL_HOOK: '[[ "$1" != is-active ]] || exit 3' }
        });

        await expect(run).rejects.toMatchObject({ code: 3 });
        expect(await readFaultRecord(fixture)).toMatchObject({ outcome: 'refused' });
    });

    it('exits 2 for an invalid argument when its output is gone', async (context) => {
        const fixture = await createFaultFixture(context);

        const run = runFault(context, fixture, { args: faultArgs(fixture, stoppedUnit, 0), environment: { OWNED_OUTPUT_GONE: '1' } });

        await expect(run).rejects.toMatchObject({ code: 2 });
    });

    it('refuses a record path that is a symbolic link and leaves the file it names untouched', async (context) => {
        const fixture = await createFaultFixture(context);
        const linkedPath = path.join(fixture.directory, 'linked');
        await writeFile(linkedPath, 'kept');
        await mkdir(path.dirname(fixture.recordPath));
        await symlink(linkedPath, fixture.recordPath);

        const run = runFault(context, fixture, { args: faultArgs(fixture, stoppedUnit, 1), environment: {} });

        await expect(run).rejects.toMatchObject({ code: 2, stderr: expect.stringContaining('--record must name a regular file') });
        expect(await readCalls(fixture)).toEqual([]);
        expect(await readFile(linkedPath, 'utf8')).toBe('kept');
    });

    it('refuses before any systemctl call when a command it requires is missing', async (context) => {
        const fixture = await createFaultFixture(context);
        // The stubs and the two host commands the script runs before its check, so jq and flock are not found.
        const hostDirectory = path.join(fixture.directory, 'host');
        await mkdir(hostDirectory);
        await runOwnedTestProcess(context, {
            executable: 'bash',
            args: ['-c', 'ln -s "$(command -v bash)" "$(command -v dirname)" "$1"', 'bash', hostDirectory],
            options: {}
        });

        const run = runFault(context, fixture, {
            args: faultArgs(fixture, stoppedUnit, 1),
            environment: { PATH: `${fixture.binDirectory}${path.delimiter}${hostDirectory}` }
        });

        await expect(run).rejects.toMatchObject({ code: 2, stderr: expect.stringContaining('Missing required command: jq') });
        expect(await readCalls(fixture)).toEqual([]);
        await expect(readFile(fixture.recordPath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it.for<RefusedArguments>([
        { refused: 'a caller that is not root', options: {}, environment: { OWNED_USER_ID: '1000' }, stderr: /Run this script as root/ },
        { refused: 'a role that does not exist', options: {}, environment: { RALLAR_CONTROLLER_ROLE: 'bogus' }, stderr: /Invalid RALLAR_CONTROLLER_ROLE/ },
        {
            refused: 'a unit the role does not list',
            options: { unit: 'rallar-api-v1-4.service' },
            environment: {},
            stderr: /Not an api replica unit of this role: rallar-api-v1-4\.service/
        },
        {
            refused: 'the control role\'s own unit',
            options: { unit: 'rallar-black-box-control.service' },
            environment: { RALLAR_CONTROLLER_ROLE: 'control' },
            stderr: /not an api replica unit: rallar-black-box-control\.service/
        },
        {
            refused: 'the database unit listed as a replica by the environment',
            options: { unit: 'postgresql.service' },
            environment: { RALLAR_API_REPLICA_SERVICES: 'postgresql.service' },
            stderr: /not an api replica unit: postgresql\.service/
        },
        {
            refused: 'a replica whose environment list also names the proxy unit',
            options: {},
            environment: { RALLAR_API_REPLICA_SERVICES: 'rallar-api-v1.service\ncaddy.service' },
            stderr: /not an api replica unit: caddy\.service/
        },
        {
            refused: 'a replica with no port at its position',
            options: { unit: 'rallar-api-v1-2.service' },
            environment: { RALLAR_API_REPLICA_PORTS: '8080' },
            stderr: /No loopback port is configured for rallar-api-v1-2\.service/
        },
        { refused: 'a zero hold', options: { hold: '0' }, environment: {}, stderr: /--hold-seconds must be an integer from 1 to 300/ },
        { refused: 'a hold above the ceiling', options: { hold: '301' }, environment: {}, stderr: /--hold-seconds must be an integer from 1 to 300/ },
        { refused: 'a hold that is not an integer', options: { hold: '30s' }, environment: {}, stderr: /--hold-seconds must be an integer from 1 to 300/ },
        { refused: 'no health attempt', options: { healthAttempts: '0' }, environment: {}, stderr: /--health-attempts must be an integer from 1 to 60/ },
        { refused: 'a record path that is a directory', options: { record: '.' }, environment: {}, stderr: /--record must name a regular file/ },
        { refused: 'a record path under a regular file', options: { record: 'bin/id/fault.json' }, environment: {}, stderr: /Cannot write the record/ }
    ])('refuses $refused before any systemctl call', async (input, context) => {
        const fixture = await createFaultFixture(context);
        const options = { unit: 'rallar-api-v1.service', hold: '30', healthAttempts: '30', record: 'operation/fault.json', ...input.options };

        const run = runFault(context, fixture, {
            args: [
                '--unit',
                options.unit,
                '--hold-seconds',
                options.hold,
                '--health-attempts',
                options.healthAttempts,
                '--record',
                path.join(fixture.directory, options.record)
            ],
            environment: input.environment
        });

        await expect(run).rejects.toMatchObject({ code: 2, stderr: expect.stringMatching(input.stderr) });
        expect(await readCalls(fixture)).toEqual([]);
        await expect(readFile(fixture.recordPath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    });
});
