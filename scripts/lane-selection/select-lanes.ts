#!/usr/bin/env node

import { appendFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { GAME_LANES, GAME_ROOM_LANES } from './lanes-by-changed-path.ts';
import { readLaneSelection } from './read-lane-selection.ts';
import { type LaneSelection } from './resolve-lane-selection.ts';

try {
    const { values } = parseArgs({
        options: { 'main-ref': { type: 'string', default: '' }, head: { type: 'string', default: '' } },
        strict: true
    });
    const selection = readLaneSelection({ repoRoot: process.cwd(), mainRef: values['main-ref'], head: values.head });

    const githubOutputPath = process.env.GITHUB_OUTPUT;
    if (githubOutputPath !== undefined && githubOutputPath.length > 0) {
        appendFileSync(githubOutputPath, toGithubOutput(selection), 'utf8');
    }
    console.log(toReport(selection));
}
catch (error) {
    console.error(`FAIL: lane selection: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
}

function toGithubOutput({ lanes }: LaneSelection): string {
    const gameRooms = GAME_ROOM_LANES.filter((lane) => lanes.includes(lane));
    const runGames = GAME_LANES.some((lane) => lanes.includes(lane));
    return `lanes=${JSON.stringify(lanes)}\ngame_rooms=${JSON.stringify(gameRooms)}\nrun_games=${String(runGames)}\n`;
}

function toReport({ lanes, decidingPaths }: LaneSelection): string {
    const pathsByLanes = Map.groupBy(decidingPaths, (deciding) => toLaneNames(deciding.lanes));
    return [
        `SELECTED: ${lanes.join(', ')}`,
        ...[...pathsByLanes].map(([laneNames, paths]) => `${laneNames}: ${paths.map(({ path }) => path).join(', ')}`)
    ].join('\n');
}

function toLaneNames(lanes: LaneSelection['decidingPaths'][number]['lanes']): string {
    if (lanes === 'every lane') {
        return lanes;
    }
    return lanes.length === 0 ? 'only the lanes that always run' : lanes.join(', ');
}
