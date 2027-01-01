import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { computePlayVerdict } from './compute-play-verdict.ts';
import { computeMachineRooms, computePlayerRooms, type PlayedGame, type PlayerRoom } from './compute-player-rooms.ts';
import { computeWindowStart } from './compute-window-start.ts';
import { toGameOrigins } from './game-origins.ts';
import { startLocalServers } from './local-servers/start-local-servers.ts';
import type { MachineRun } from './machine-run.ts';
import { measureProcessorLoad } from './measure-processor-load.ts';
import { parsePlayArguments, type PlayCommand } from './play-arguments.ts';
import {
    closeUnplayedRoom,
    gatherRoom,
    LOST_ROOM_PICTURES,
    playRoom,
    prepareFirstTurn,
    type GatheredRoom,
    type ReadyRoom
} from './play-room.ts';
import { toPlayReport } from './to-play-report.ts';
import { RoomMessages } from './watch-room-messages.ts';

const OUTPUT_DIRECTORY = 'tmp/perf/fifty-players';
/** The pages that take longest to load come first, while the machine still has little to draw. */
const GATHER_ORDER: readonly PlayedGame[] = ['fjordfall', 'dropworks', 'grumpy-town', 'rallar-table'];
const READY_TOO_LATE = 'the machine was ready only after the start, so it did not play';
const MACHINE_FILE = /^machine-\d+-of-\d+\.json$/u;

const command = parsePlayArguments(process.argv.slice(2));
if (command.kind === 'merge') {
    await reportVerdict();
}
else {
    await playOnThisMachine(command);
}

type PlayOrder = Extract<PlayCommand, { kind: 'play'; }>;
type PlayedRooms = Pick<MachineRun, 'rooms' | 'processorLoad'>;

async function playOnThisMachine(command: PlayOrder): Promise<void> {
    const { plan, machine, machineCount, startAtEpochMs } = command;
    const rooms = computeMachineRooms(computePlayerRooms(plan.players), { machine, machineCount });
    await rm(OUTPUT_DIRECTORY, { recursive: true, force: true });
    await rm(LOST_ROOM_PICTURES, { recursive: true, force: true });
    await mkdir(OUTPUT_DIRECTORY, { recursive: true });
    // A machine that begins too late cannot play any more, so it opens nothing on the target.
    const beginsLate = computeWindowStart({ startAtEpochMs, readyAtEpochMs: Date.now() }) === undefined;
    const played = beginsLate
        ? await playRooms(
            rooms.map((room) => ({
                room,
                messages: new RoomMessages(),
                seats: [],
                seatedAfterMs: null,
                failure: READY_TOO_LATE
            })),
            command
        )
        : await gatherAndPlayRooms(rooms, command);
    const run: MachineRun = { machine, machineCount, plan, ...played };
    await writeFile(
        path.join(OUTPUT_DIRECTORY, `machine-${machine}-of-${machineCount}.json`),
        JSON.stringify(run, null, 2)
    );
    // Only the maintainer learns how a live run went, and a runner shows its exit code to everyone.
    if (machineCount === 1 && plan.target === 'local') {
        await reportVerdict();
    }
}

async function gatherAndPlayRooms(rooms: readonly PlayerRoom[], command: PlayOrder): Promise<PlayedRooms> {
    const { plan, startAtEpochMs } = command;
    await using _servers = plan.target === 'local' ? await startLocalServers() : undefined;
    const gathered = await gatherRooms(rooms, command);
    if (startAtEpochMs !== null) {
        await sleep(Math.max(0, startAtEpochMs - plan.longestPauseMs - Date.now()));
    }
    const ready = await Promise.all(gathered.map((room) => prepareFirstTurn(room, plan)));
    return await playRooms(ready, command);
}

/** One room after another, so that the players of a machine do not all open their pages in the same moment. */
async function gatherRooms(rooms: readonly PlayerRoom[], { plan }: PlayOrder): Promise<readonly GatheredRoom[]> {
    const options = {
        origins: toGameOrigins(plan.target),
        accountInvitationCode: process.env.RALLAR_BLACK_BOX_INVITATION_CODE || null
    };
    const gathered: GatheredRoom[] = [];
    const ordered = rooms.toSorted((left, right) => GATHER_ORDER.indexOf(left.game) - GATHER_ORDER.indexOf(right.game));
    for (const room of ordered) {
        const result = await gatherRoom(room, options);
        gathered.push(result);
        console.log(`${room.roomId}: ${result.failure ?? `${room.players} players are seated`}`);
    }
    return gathered;
}

async function playRooms(
    ready: readonly ReadyRoom[],
    { plan, startAtEpochMs }: PlayOrder
): Promise<PlayedRooms> {
    const readyAtEpochMs = Date.now();
    const fromEpochMs = computeWindowStart({ startAtEpochMs, readyAtEpochMs });
    const stopMeasuring = measureProcessorLoad();
    if (fromEpochMs === undefined) {
        const rooms = await Promise.all(ready.map((room) => closeUnplayedRoom(room, room.failure ?? READY_TOO_LATE)));
        return { rooms, processorLoad: stopMeasuring() };
    }
    await sleep(fromEpochMs - readyAtEpochMs);
    const window = { fromEpochMs, untilEpochMs: fromEpochMs + plan.playSeconds * 1000 };
    const rooms = await Promise.all(ready.map((room) => playRoom(room, window, plan)));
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
