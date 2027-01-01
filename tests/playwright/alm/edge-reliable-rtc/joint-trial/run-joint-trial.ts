import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { endMarkedProcesses, readBusyPorts, spawnMarkedRun } from './run-processes.ts';
import {
    JOINT_TRIAL_PORTS,
    JOINT_TRIAL_ROOMS,
    JOINT_TRIAL_WAYS,
    toJointTrialRuns,
    type JointTrialRun
} from './to-joint-trial-runs.ts';
import {
    findForeignPackages,
    JOINT_TRIAL_TREE_RULES,
    proveWayCheckout,
    runGit,
    toWayCheckoutName,
    type WayCheckoutName,
    type WayOrigin
} from './way-trees.ts';

/**
 * Runs the joint trial, one process at a time, each way from its own checkout as `open-joint-trial-checkouts.ts` makes
 * them, and started from one of these:
 * `node --import tsx tests/playwright/alm/edge-reliable-rtc/joint-trial/run-joint-trial.ts --checkouts <directory>
 * --out <directory>`.
 *
 * A run that has its result, or that failed, is not run again. The page of the trial gives a failed round another number;
 * to run it under its own, delete its `.failed.txt`. The driver stops, and blames no run, when a checkout is not exactly
 * the code of its way or when somebody else holds a port that the run needs.
 */
const RUN_SCRIPT = 'tests/playwright/alm/edge-reliable-rtc/run/main.ts';
/** A run takes 2.4 minutes. One that hangs is ended, and counts as failed. */
const LONGEST_RUN_MS = 15 * 60_000;
const END_GRACE_MS = 10_000;
const KEPT_ERROR_CHARACTERS = 8_000;
/** Names what this driver started. */
const MARK = `${process.pid}-${Date.now()}`;

const { values } = parseArgs({
    options: {
        out: { type: 'string' },
        /** Holds one checkout for each way, under the way's name, and one more for the slowed page's room. */
        checkouts: { type: 'string' },
        /** `poor-alone` and `mobile-like-alone` are those without the server's help. */
        rooms: { type: 'string', default: JOINT_TRIAL_ROOMS.map(({ name }) => name).join(',') },
        /** The order that turns; a way that is out is left out here. A room takes those of them that it knows. */
        ways: { type: 'string', default: JOINT_TRIAL_WAYS.join(',') },
        /**
         * In place of the table's own, as for a pilot or a round that takes the place of a void one: one number for each
         * room of `--rooms`.
         */
        'first-round': { type: 'string' },
        rounds: { type: 'string' },
        chromium: { type: 'string', default: '/opt/pw-browsers/chromium' },
        /** Prints each command that would run, and runs none. */
        dry: { type: 'boolean', default: false }
    }
});

const { out, checkouts } = values;
if (out === undefined || checkouts === undefined) {
    stop('--out names the directory for the results, and --checkouts that of the checkouts');
}
const outDirectory = resolve(out);
const rooms = values.rooms.split(',').map((name) => resolveNamed('--rooms', JOINT_TRIAL_ROOMS, name));
const firstRounds = values['first-round']?.split(',').map(Number) ?? rooms.map(({ firstRound }) => firstRound);
if (firstRounds.length !== rooms.length) {
    stop(`--first-round needs one number for each of the ${rooms.length} rooms`);
}
const ways = values.ways.split(',').map((name) =>
    resolveNamed('--ways', JOINT_TRIAL_WAYS.map((way) => ({ name: way })), name).name
);
const runs = rooms.flatMap((room, index) =>
    toJointTrialRuns({
        room: { ...room, firstRound: firstRounds[index]!, rounds: Number(values.rounds ?? room.rounds) },
        ways,
        outDirectory,
        chromiumPath: values.chromium
    })
);
const commit = await runGit(import.meta.dirname, ['rev-parse', 'HEAD']);
const proven = new Set<string>();
for (const run of runs) {
    const name = toCheckoutName(run);
    if (!proven.has(name)) {
        proven.add(name);
        const { productHash } = await proveCheckout(run);
        console.log(`# ${name}: harness ${commit}, product ${productHash}`);
    }
}
let isInterrupted = false;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => {
        isInterrupted = true;
        void endMarkedProcesses(MARK, END_GRACE_MS);
    });
}
for (const run of runs) {
    await runOnce(run);
}

async function runOnce(run: JointTrialRun): Promise<void> {
    const toPath = (ending: string) => join(run.directory, `${run.name}${ending}`);
    const failurePath = toPath('.failed.txt');
    const command = ['--import', 'tsx', RUN_SCRIPT, ...run.options];
    const told = `${run.room} ${run.round} ${run.way}`;
    if (existsSync(toPath('.json')) || existsSync(failurePath)) {
        console.log(`# ${told}: there already`);
        return;
    }
    const checkout = toCheckout(run);
    console.log(`# ${told}\n(cd ${checkout} && ${[process.execPath, ...command].join(' ')})`);
    if (values.dry) {
        return;
    }
    const busyPorts = readBusyPorts(JOINT_TRIAL_PORTS);
    if (busyPorts.length > 0) {
        stop(`${told} was not started: somebody listens on port ${busyPorts.join(', ')}. End that and start again`);
    }
    // Once more, since hours lie between the start and the last run.
    const origin = await proveCheckout(run);
    await mkdir(run.directory, { recursive: true });
    // Of a run that was broken off: both files are written on from their end.
    await Promise.all(['.rows.jsonl', '.api.log'].map((ending) => rm(toPath(ending), { force: true })));
    await writeFile(toPath('.origin.json'), JSON.stringify(origin));
    stopIfInterrupted(told);
    const failure = await readFailure(command, checkout);
    stopIfInterrupted(told);
    if (failure !== undefined || !existsSync(toPath('.json'))) {
        await writeFile(failurePath, failure ?? 'The run ended well and left no result');
        console.log(`# ${told}: failed, see ${failurePath}`);
    }
}

/** Undefined for a run that ended well. The end of its error output says why another did not. */
async function readFailure(command: readonly string[], checkout: string): Promise<string | undefined> {
    const child = spawnMarkedRun({ command, directory: checkout, mark: MARK });
    let errors = '';
    child.stderr!.on('data', (chunk) => {
        process.stderr.write(chunk);
        errors = `${errors}${chunk}`.slice(-KEPT_ERROR_CHARACTERS);
    });
    const outputClosed = once(child, 'close');
    // It is asked to end, so that it closes its browser and its server.
    const hanging = setTimeout(() => child.kill('SIGTERM'), LONGEST_RUN_MS);
    const [exitCode, signal] = await once(child, 'exit');
    clearTimeout(hanging);
    await endMarkedProcesses(MARK, END_GRACE_MS);
    await outputClosed;
    return exitCode === 0 ? undefined : `exit code ${exitCode}, signal ${signal}\n${errors}`;
}

async function proveCheckout(run: JointTrialRun): Promise<WayOrigin> {
    const checkout = toCheckout(run);
    const name = toCheckoutName(run);
    if (!existsSync(join(checkout, RUN_SCRIPT))) {
        stop(`${name} has no checkout at ${checkout}`);
    }
    const foreignPackages = findForeignPackages(checkout);
    if (foreignPackages !== undefined) {
        stop(`The checkout of ${name} cannot be used: ${foreignPackages}`);
    }
    const { way, readsOldestFirst } = run;
    const proof = await proveWayCheckout({ checkout, commit, way, readsOldestFirst, rules: JOINT_TRIAL_TREE_RULES });
    return proof.fold(
        (difference) => stop(`The checkout of ${name} is not its code: ${difference}`),
        (origin) => origin
    );
}

function toCheckout(run: JointTrialRun): string {
    return resolve(checkouts!, toCheckoutName(run));
}

function toCheckoutName({ way, readsOldestFirst }: JointTrialRun): WayCheckoutName {
    return toWayCheckoutName(way, readsOldestFirst);
}

/** The run it broke off did not fail by itself: it leaves neither a result nor a failure, and is run again. */
function stopIfInterrupted(told: string): void {
    if (isInterrupted) {
        stop(`It was interrupted at ${told}, which will run again`);
    }
}

function stop(reason: string): never {
    console.error(`The joint trial stopped. ${reason}`);
    process.exit(2);
}

function resolveNamed<Named extends { readonly name: string; }>(
    option: string,
    known: readonly Named[],
    name: string
): Named {
    return known.find((each) => each.name === name) ??
        stop(`${option} knows ${known.map((each) => each.name).join(', ')}, and not ${name}`);
}
