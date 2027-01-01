import { dirname } from 'node:path';

import { computeRoomAgreement, computeRoomSharing, toCoursePairs, toRoomCourse } from './compute-room-agreement.ts';
import { readJointTrialRun } from './read-joint-trial-run.ts';

/**
 * `node --import tsx tests/playwright/alm/edge-reliable-rtc/joint-trial/print-room-agreement.ts <run files>` prints for
 * each two ways one JSON line for each round, and after them one that says whether the two shared the room. The files lie
 * as the driver writes them, `<room>/<way>/<run>.json`, and the room is told by its directory: `poor` and `poor-alone`
 * have the same rounds.
 */
const courses = process.argv.slice(2).map((path) => {
    const { run, origin: { way } } = readJointTrialRun(path);
    // The seed is a thousand more than the round.
    return { ...toRoomCourse(run, way), room: dirname(dirname(path)), round: run.input.seed - 1_000 };
});
const agreements = toCoursePairs(courses).map(([left, right]) => ({
    room: left.room,
    round: left.round,
    ...computeRoomAgreement(left, right)
}));
for (const ofWays of Map.groupBy(agreements, ({ room, ways }) => `${room} ${ways.join(' ')}`).values()) {
    ofWays.forEach((agreement) => console.log(JSON.stringify(agreement)));
    console.log(JSON.stringify({ room: ofWays[0]!.room, ...computeRoomSharing(ofWays) }));
}
