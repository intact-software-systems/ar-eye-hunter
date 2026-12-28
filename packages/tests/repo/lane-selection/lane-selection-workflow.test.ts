import { load } from 'js-yaml';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import {
    describe,
    expect,
    it
} from 'vitest';

import { ALWAYS_RUN_LANES, GAME_ROOM_LANES, LANES } from '../../../../scripts/lane-selection/lanes-by-changed-path.ts';

interface LaneJob {
    readonly if?: string;
    readonly steps?: readonly Readonly<{ run?: string; }>[];
    readonly with?: Readonly<Record<string, string>>;
    readonly strategy?: Readonly<{ matrix: Readonly<{ lane?: string; }>; }>;
}

interface LaneWorkflow {
    readonly on: Readonly<{ workflow_call?: Readonly<{ inputs: Readonly<Record<string, Readonly<{ default?: string; }>>>; }>; }>;
    readonly jobs: Readonly<Record<string, LaneJob>>;
}

/** What the caller's selection job ended with. */
interface SelectionOutcome {
    readonly result: string;
    readonly outputs: Readonly<Record<string, string>>;
}

type ExpressionValue = boolean | string | readonly string[];

const repoRoot = path.resolve(__dirname, '../../../..');
const branchGate = readWorkflow('branch-release-gate.yml');
const releaseGate = readWorkflow('release-gate.yml');
const gamesGate = readWorkflow('games-release-gate.yml');
const deploy = readWorkflow('deploy.yml');

describe('lanes that run for a selection', () => {
    it('knows every job and every game room of both gates, and names none that does not exist', () => {
        expect(toRunLanes({ result: 'success', outputs: toOutputs(LANES) }).toSorted()).toEqual([...LANES].toSorted());
        expect(toStaticLanes().toSorted()).toEqual([...LANES].toSorted());
    });

    it('starts exactly the selected lanes', () => {
        for (const lane of LANES) {
            const selected = LANES.filter((candidate) => candidate === lane || ALWAYS_RUN_LANES.some((always) => always === candidate));

            expect(toRunLanes({ result: 'success', outputs: toOutputs(selected) }), lane).toEqual(selected);
        }
    });

    it.each(['failure', 'cancelled', 'skipped'])('runs every lane after a selection that ended as %s', (result) => {
        expect(toRunLanes({ result, outputs: {} })).toEqual(LANES);
        expect(toRunLanes({ result, outputs: toOutputs(ALWAYS_RUN_LANES) })).toEqual(LANES);
    });

    it('runs every lane after a selection that wrote nothing', () => {
        expect(toRunLanes({ result: 'success', outputs: {} })).toEqual(LANES);
    });

    it('runs every platform lane but the full ALM scope before a deployment', () => {
        const caller = deploy.jobs['release-gate'];
        expect(caller.with).toEqual({ candidate_ref: '${{ github.sha }}' });

        const inputs = { lanes: releaseGate.on.workflow_call?.inputs.lanes.default ?? 'no default' };
        const lanes = Object.keys(releaseGate.jobs).filter((lane) => isTrue(releaseGate.jobs[lane].if, { inputs, github: { event_name: 'push' } }));

        expect(lanes.toSorted()).toEqual(Object.keys(releaseGate.jobs).filter((lane) => lane !== 'alm-full').toSorted());
    });

    it.each([
        { selection: 'success', runGames: 'false', games: 'skipped', concluded: 'skipped' },
        { selection: 'success', runGames: 'true', games: 'success', concluded: 'success' },
        { selection: 'success', runGames: 'true', games: 'failure', concluded: 'failure' },
        { selection: 'success', runGames: 'true', games: 'skipped', concluded: 'failure' },
        { selection: 'failure', runGames: '', games: 'success', concluded: 'failure' },
        { selection: 'cancelled', runGames: '', games: 'success', concluded: 'failure' }
    ])('concludes the games as $concluded for $games games after a selection that ended as $selection', ({ selection, runGames, games, concluded }) => {
        const [step] = branchGate.jobs['games-release-result'].steps ?? [];
        const values = {
            needs: {
                'lane-selection': { result: selection, outputs: { run_games: runGames } },
                'validation-evidence': { outputs: { mode: 'broad' } },
                'games-release-gate': { result: games }
            }
        };
        const script = (step.run ?? '').replaceAll(/\$\{\{[^}]+\}\}/gu, (expression) => String(evaluate(expression, values)));

        const run = spawnSync('bash', ['-e', '-c', `GITHUB_OUTPUT=$(mktemp)\n${script}\ncat "$GITHUB_OUTPUT"\nrm "$GITHUB_OUTPUT"`], { encoding: 'utf8' });

        expect(run.stdout).toBe(`result=${concluded}\n`);
    });
});

function toOutputs(lanes: readonly string[]): Readonly<Record<string, string>> {
    const gameRooms = GAME_ROOM_LANES.filter((lane) => lanes.includes(lane));
    const runGames = gameRooms.length > 0 || lanes.includes('checks-games') || lanes.includes('bun-games');
    return { lanes: JSON.stringify(lanes), game_rooms: JSON.stringify(gameRooms), run_games: String(runGames) };
}

/** The lanes both gates start on a ready pull request for a selection, evaluated from the caller's inputs down. */
function toRunLanes(selection: SelectionOutcome): readonly string[] {
    const caller = {
        github: { event_name: 'pull_request', event: { pull_request: { draft: false, head: { sha: 'head' } } } },
        needs: { 'validation-evidence': { result: 'success', outputs: { mode: 'broad' } }, 'lane-selection': selection }
    };
    const [platform, games] = [branchGate.jobs['release-gate'], branchGate.jobs['games-release-gate']];
    const running = new Set([
        ...(isTrue(platform.if, caller) ? toRunJobs(releaseGate, { ...caller, inputs: toInputs(platform, caller) }) : []),
        ...(isTrue(games.if, caller) ? toRunJobs(gamesGate, { ...caller, inputs: toInputs(games, caller) }) : [])
    ]);
    return LANES.filter((lane) => running.has(lane));
}

function toRunJobs(workflow: LaneWorkflow, values: object): readonly string[] {
    return Object.entries(workflow.jobs)
        .filter(([, job]) => isTrue(job.if, values))
        .flatMap(([jobId, job]) => {
            const gameRooms = job.strategy?.matrix.lane;
            return gameRooms === undefined ? [jobId] : evaluate(gameRooms, values) as readonly string[];
        });
}

function toInputs(job: LaneJob, values: object): Readonly<Record<string, ExpressionValue>> {
    return Object.fromEntries(
        Object.entries(job.with ?? {})
            .filter(([name]) => ['lanes', 'game_rooms'].includes(name))
            .map(([name, value]) => [name, evaluate(value, values)])
    );
}

/** The lanes as the two workflows declare them, whatever a selection says. */
function toStaticLanes(): readonly string[] {
    return [
        ...Object.keys(releaseGate.jobs),
        ...Object.keys(gamesGate.jobs).filter((jobId) => jobId !== 'e2e-game-rooms'),
        ...evaluate(gamesGate.jobs['e2e-game-rooms'].strategy?.matrix.lane ?? '', { inputs: { game_rooms: '' } }) as readonly string[]
    ];
}

function isTrue(condition: string | undefined, values: object): boolean {
    return condition === undefined || evaluate(condition, values) === true;
}

/** Evaluates one `${{ … }}` text. The gates use only what GitHub's expression language and JavaScript share. */
function evaluate(text: string, values: object): ExpressionValue {
    const expression = /^\$\{\{([\s\S]+)\}\}$/u.exec(text)?.[1];
    if (expression === undefined) {
        throw new Error(`Unsupported workflow expression: ${text}`);
    }
    const value: ExpressionValue = runInNewContext(expression.replace(/needs\.([\w-]+)/gu, 'needs["$1"]'), {
        ...values,
        cancelled: () => false,
        contains: (searched: string, item: string) => searched.includes(item),
        fromJSON: JSON.parse
    });
    return value;
}

function readWorkflow(name: string): LaneWorkflow {
    return load(readFileSync(path.join(repoRoot, '.github/workflows', name), 'utf8')) as LaneWorkflow;
}
