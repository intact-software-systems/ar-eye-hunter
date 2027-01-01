import { computeRoomAgreement, computeRoomSharing, toRoomCourse, type RoomCourse } from './compute-room-agreement.ts';
import { readJointTrialRun } from './read-joint-trial-run.ts';

/**
 * `node --import tsx tests/playwright/alm/edge-reliable-rtc/joint-trial/print-room-agreement.ts <run files>` prints for
 * each two ways one JSON line for each round, and after them one that says whether the two shared the room.
 */
const courses: (RoomCourse & { readonly room: string; readonly seed: number; })[] = [];
for (const path of process.argv.slice(2)) {
    const { run, origin: { way } } = readJointTrialRun(path);
    const { condition, pageCount, sendIntervalMs, seed } = run.input;
    courses.push({ ...toRoomCourse(run, way), room: `${condition}-${pageCount}p-${sendIntervalMs}ms`, seed });
}
const agreements = courses.flatMap((left, index) =>
    courses.slice(index + 1)
        .filter(({ room, seed, way }) => room === left.room && seed === left.seed && way !== left.way)
        // So that the two ways have one order in every round.
        .map((right) => left.way < right.way ? [left, right] as const : [right, left] as const)
        .map(([first, second]) => ({
            room: left.room,
            // As `--first-round` numbers it.
            round: left.seed - 1_000,
            ...computeRoomAgreement(first, second)
        }))
);
for (const ofWays of Map.groupBy(agreements, ({ room, ways }) => `${room} ${ways.join(' ')}`).values()) {
    ofWays.forEach((agreement) => console.log(JSON.stringify(agreement)));
    console.log(JSON.stringify({ room: ofWays[0]!.room, ...computeRoomSharing(ofWays) }));
}
