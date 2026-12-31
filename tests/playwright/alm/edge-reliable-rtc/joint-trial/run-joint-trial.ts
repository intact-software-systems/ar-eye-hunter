import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import {
    JOINT_TRIAL_ROOMS,
    JOINT_TRIAL_WAYS,
    toJointTrialRuns,
    type JointTrialRun
} from './to-joint-trial-runs.ts';

/**
 * Runs the joint trial, one process at a time, each way from its own checkout:
 * `node --import tsx tests/playwright/alm/edge-reliable-rtc/joint-trial/run-joint-trial.ts --out <directory>
 * --checkout T=<directory> --checkout O=<directory> --checkout F=<directory> --checkout EB=<directory>`.
 *
 * A run that has its result, or that failed, is not run again. The page of the trial gives a failed round another number;
 * to run it under its own, delete its `.failed.txt`.
 */
const RUN_SCRIPT = 'tests/playwright/alm/edge-reliable-rtc/run/main.ts';
/** A run takes 2.4 minutes. One that hangs is ended, and counts as failed. */
const LONGEST_RUN_MS = 15 * 60_000;
const KEPT_ERROR_CHARACTERS = 8_000;

const { values } = parseArgs({
    options: {
        out: { type: 'string' },
        /** `<way>=<directory>`, once for each way. */
        checkout: { type: 'string', multiple: true, default: [] },
        rooms: { type: 'string', default: 'slowed,poor,mobile-like,good-15' },
        /** The order that turns; a way that is out is left out here. */
        ways: { type: 'string', default: JOINT_TRIAL_WAYS.join(',') },
        /** In place of the table's own, as for a pilot or a round that takes the place of a void one. Of one room only. */
        'first-round': { type: 'string' },
        rounds: { type: 'string' },
        chromium: { type: 'string', default: '/opt/pw-browsers/chromium' },
        /** Prints each command that would run, and runs none. */
        dry: { type: 'boolean', default: false }
    }
});
if (values.out === undefined) {
    throw new Error('--out names the directory for the results');
}
const rooms = values.rooms.split(',').map((name) => resolveNamed('--rooms', JOINT_TRIAL_ROOMS, name));
if (rooms.length > 1 && values['first-round'] !== undefined) {
    throw new Error('--first-round is for one room, since each has rounds of its own');
}
const ways = values.ways.split(',').map((name) =>
    resolveNamed('--ways', JOINT_TRIAL_WAYS.map((way) => ({ name: way })), name).name
);
const checkoutByWay = new Map(values.checkout.map((text) => {
    const [way, directory = ''] = text.split('=');
    return [way, resolve(directory)];
}));
const outDirectory = resolve(values.out);
const runs = rooms.flatMap((room) =>
    toJointTrialRuns({
        room: {
            ...room,
            firstRound: Number(values['first-round'] ?? room.firstRound),
            rounds: Number(values.rounds ?? room.rounds)
        },
        ways,
        outDirectory,
        chromiumPath: values.chromium
    })
);
runs.forEach(getCheckout);
for (const run of runs) {
    await runOnce(run, getCheckout(run));
}

async function runOnce(run: JointTrialRun, checkout: string): Promise<void> {
    const toPath = (ending: string) => join(run.directory, `${run.name}${ending}`);
    const failurePath = toPath('.failed.txt');
    const command = ['--import', 'tsx', RUN_SCRIPT, ...run.options];
    const isDone = existsSync(toPath('.json')) || existsSync(failurePath);
    const told = `${run.room} ${run.round} ${run.way}`;
    if (isDone) {
        console.log(`# ${told}: there already`);
        return;
    }
    console.log(`# ${told}\n(cd ${checkout} && ${[process.execPath, ...command].join(' ')})`);
    if (values.dry) {
        return;
    }
    await mkdir(run.directory, { recursive: true });
    // Of a run that was broken off: both files are written on from their end.
    await Promise.all(['.rows.jsonl', '.api.log'].map((ending) => rm(toPath(ending), { force: true })));
    const failure = await readFailure(command, checkout);
    if (failure !== undefined || !existsSync(toPath('.json'))) {
        await writeFile(failurePath, failure ?? 'The run ended well and left no result');
        console.log(`# ${told}: failed, see ${failurePath}`);
    }
}

/** Undefined for a run that ended well. The end of its error output says why another did not. */
async function readFailure(command: readonly string[], checkout: string): Promise<string | undefined> {
    const child = spawn(process.execPath, command, {
        cwd: checkout,
        stdio: ['ignore', 'inherit', 'pipe'],
        // It is asked to end, so that it closes its browser and its server.
        timeout: LONGEST_RUN_MS
    });
    let errors = '';
    child.stderr.on('data', (chunk) => {
        process.stderr.write(chunk);
        errors = `${errors}${chunk}`.slice(-KEPT_ERROR_CHARACTERS);
    });
    const [exitCode, signal] = await once(child, 'close');
    return exitCode === 0 ? undefined : `exit code ${exitCode}, signal ${signal}\n${errors}`;
}

function getCheckout({ way }: Pick<JointTrialRun, 'way'>): string {
    const checkout = checkoutByWay.get(way);
    if (checkout === undefined || !existsSync(join(checkout, RUN_SCRIPT))) {
        throw new Error(
            `${way} has no checkout with ${RUN_SCRIPT}: ${checkout ?? `give --checkout ${way}=<directory>`}`
        );
    }
    return checkout;
}

function resolveNamed<Named extends { readonly name: string; }>(
    option: string,
    known: readonly Named[],
    name: string
): Named {
    const named = known.find((each) => each.name === name);
    if (named === undefined) {
        throw new Error(`${option} knows ${known.map((each) => each.name).join(', ')}, and not ${name}`);
    }
    return named;
}
