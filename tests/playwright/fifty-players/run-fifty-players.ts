import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { computePlayVerdict } from './compute-play-verdict.ts';
import { computeMachineRooms, computePlayerRooms, type PlayedGame, type PlayerRoom } from './compute-player-rooms.ts';
import { toGameOrigins } from './game-origins.ts';
import { startLocalServers } from './local-servers/start-local-servers.ts';
import type { MachineRun } from './machine-run.ts';
import { measureProcessorLoad } from './measure-processor-load.ts';
import { parsePlayArguments, type PlayCommand } from './play-arguments.ts';
import { gatherRoom, LOST_ROOM_PICTURES, playRoom, type GatheredRoom, type GatherOptions } from './play-room.ts';
import { toPlayReport } from './to-play-report.ts';

const OUTPUT_DIRECTORY = 'tmp/perf/fifty-players';
/** The pages that take longest to load come first, while the machine still has little to draw. */
const GATHER_ORDER: readonly PlayedGame[] = ['fjordfall', 'dropworks', 'grumpy-town', 'rallar-table'];
const MACHINE_FILE = /^machine-\d+-of-\d+\.json$/u;

const command = parsePlayArguments(process.argv.slice(2));
if (command.kind === 'merge') {
    await reportVerdict();
}
else {
    await playOnThisMachine(command);
}

async function playOnThisMachine(command: Extract<PlayCommand, { kind: 'play'; }>): Promise<void> {
    const { plan, machine, machineCount } = command;
    const rooms = computeMachineRooms(computePlayerRooms(plan.players), { machine, machineCount });
    await rm(OUTPUT_DIRECTORY, { recursive: true, force: true });
    await rm(LOST_ROOM_PICTURES, { recursive: true, force: true });
    await mkdir(OUTPUT_DIRECTORY, { recursive: true });
    await using _servers = plan.target === 'local' ? await startLocalServers() : undefined;
    const gathered = await gatherRooms(rooms, {
        origins: toGameOrigins(plan.target),
        accountInvitationCode: process.env.RALLAR_BLACK_BOX_INVITATION_CODE || null
    });
    if (command.startAtEpochMs !== null) {
        await sleep(Math.max(0, command.startAtEpochMs - Date.now()));
    }
    const run: MachineRun = { machine, machineCount, plan, ...await playRooms(gathered, plan) };
    await writeFile(
        path.join(OUTPUT_DIRECTORY, `machine-${machine}-of-${machineCount}.json`),
        JSON.stringify(run, null, 2)
    );
    if (machineCount === 1) {
        await reportVerdict();
    }
}

/** One room after another, so that the players of a machine do not all open their pages in the same moment. */
async function gatherRooms(rooms: readonly PlayerRoom[], options: GatherOptions): Promise<readonly GatheredRoom[]> {
    const gathered: GatheredRoom[] = [];
    const ordered = rooms.toSorted((left, right) => GATHER_ORDER.indexOf(left.game) - GATHER_ORDER.indexOf(right.game));
    for (const room of ordered) {
        const result = await gatherRoom(room, options);
        console.log(`${room.roomId}: ${result.failure ?? `${room.players} players are in play`}`);
        gathered.push(result);
    }
    return gathered;
}

async function playRooms(
    gathered: readonly GatheredRoom[],
    { playSeconds, shownWithinMs }: MachineRun['plan']
): Promise<Pick<MachineRun, 'rooms' | 'processorLoad'>> {
    const fromEpochMs = Date.now();
    const window = { fromEpochMs, untilEpochMs: fromEpochMs + playSeconds * 1000, shownWithinMs };
    const stopMeasuring = measureProcessorLoad();
    const rooms = await Promise.all(gathered.map((room) => playRoom(room, window)));
    return { rooms, processorLoad: stopMeasuring() };
}

/** Joins the machine files in the output folder, and fails this process unless all players played together. */
async function reportVerdict(): Promise<void> {
    const names = (await readdir(OUTPUT_DIRECTORY)).filter((name) => MACHINE_FILE.test(name));
    const [first, ...others] = await Promise.all(
        names.map(async (name) => JSON.parse(await readFile(path.join(OUTPUT_DIRECTORY, name), 'utf8')) as MachineRun)
    );
    if (first === undefined) {
        throw new Error(`There is no machine file in ${OUTPUT_DIRECTORY}.`);
    }
    const verdict = computePlayVerdict([first, ...others]);
    const report = toPlayReport(verdict, [first, ...others]);
    await writeFile(path.join(OUTPUT_DIRECTORY, 'verdict.json'), JSON.stringify(verdict, null, 2));
    await writeFile(path.join(OUTPUT_DIRECTORY, 'report.md'), report);
    console.log(report);
    process.exitCode = verdict.passed ? 0 : 1;
}
