import { load } from 'js-yaml';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import fjordfallMultiplayerConfig from '../../../../apps/fjordfall/multiplayer.config.ts';
import fjordfallSmokeConfig from '../../../../apps/fjordfall/smoke.config.ts';
import {
    ALWAYS_RUN_LANES,
    GAME_ROOM_LANES,
    LANES,
    type Lane
} from '../../../../scripts/lane-selection/lanes-by-changed-path.ts';
import vitestConfig from '../../../../vitest.config.ts';
import postgresVitestConfig from '../../shared-server/vitest.postgres-integration.config.mjs';

interface WorkflowStep {
    readonly if?: string;
    readonly run?: string;
    readonly uses?: string;
    readonly 'working-directory'?: string;
}

interface WorkflowDocument {
    readonly jobs: Readonly<Record<string, Readonly<{ steps: readonly WorkflowStep[]; }>>>;
}

interface TestFileSelection {
    readonly include?: readonly string[];
    readonly exclude?: readonly string[];
}

type SelectedLane = Exclude<Lane, (typeof ALWAYS_RUN_LANES)[number]>;

const API = /^apps\/api-v1\/src\//u;
const BLACK_BOX = /^apps\/(?:api-v1|rallar-black-box|rallar-black-box-control-server|rallar-black-box-headless)\/src\//u;
const AR_EYE = /^apps\/ar-eye-hunter-(?:v1|server-v1)\/(?!test\/)/u;
const FJORDFALL = /^apps\/fjordfall\//u;
const TABLE = /^apps\/rallar-table\/(?!(?:browser|tests)\/)/u;
const RELIC = /^apps\/relic-hunter(?:s-v1|-server-v1)\/(?!tests?\/)/u;

/**
 * What a lane serves, builds or collects without naming it in its command: the apps behind a browser test, and the
 * tests a Playwright configuration finds in its folder. Every lane has an entry, so a new one cannot be forgotten.
 */
const UNNAMED_ENTRY_FILES: Readonly<Record<SelectedLane, readonly RegExp[]>> = {
    unit: [],
    bun: [
        // check-configuration-entry.test.ts builds the path of each game server.
        /^apps\/(?:ar-eye|relic)-hunter-server-v1\/src\/check-configuration\.ts$/u,
        // hosted-games.test.ts asks readHostedApi to import each installed game by name.
        /^apps\/api-v1\/src\/game\/hosts\/[^/]+\.ts$/u
    ],
    'postgres-integration': [],
    'bun-games': [],
    // Their tests come from their Playwright configurations, see `toFjordfallTests`.
    'fjordfall-smoke': [FJORDFALL],
    'fjordfall-multiplayer': [API, FJORDFALL],
    'e2e-rallar-table': [
        API,
        TABLE,
        /^apps\/rallar-table\/browser\/.*\.spec\.ts$/u,
        /^tests\/playwright\/rallar-table\/.*\.spec\.ts$/u
    ],
    'e2e-app': [BLACK_BOX, /^tests\/playwright\/rallar-black-box\/(?!.*recipe-console-).*\.spec\.ts$/u],
    'alm-smoke': [BLACK_BOX],
    'alm-full': [BLACK_BOX],
    'e2e-recipe-console': [/^apps\/rallar-black-box\/src\//u, /^tests\/playwright\/rallar-black-box\/.*recipe-console-.*\.spec\.ts$/u],
    'black-box': [API, /^packages\/shared-test\/black-box-runner\//u],
    'e2e-live-recipes': [BLACK_BOX],
    'postgres-proofs': [BLACK_BOX, /^packages\/shared-test\/black-box-runner\//u, /^apps\/ar-eye-hunter-v1\//u],
    'checks-games': [AR_EYE, RELIC, TABLE],
    dropworks: [API, /^apps\/dropworks\//u, /^tests\/playwright\/dropworks\/.*\.spec\.ts$/u],
    'grumpy-town': [API, /^apps\/grumpy-town\//u],
    'ar-eye': [AR_EYE],
    'move-together': [AR_EYE],
    'ar-eye-tournaments': [AR_EYE],
    relic: [RELIC],
    'relic-continuity': [RELIC],
    'relic-tournaments': [RELIC],
    matchmaking: [AR_EYE, RELIC]
};

/** The files each lane starts from. The lanes that always run are left out, because no changed path can miss them. */
export function readLaneEntryFiles(repoRoot: string, files: ReadonlySet<string>): ReadonlyMap<Lane, ReadonlySet<string>> {
    const lanes = LANES.filter((lane): lane is SelectedLane => !ALWAYS_RUN_LANES.some((always) => always === lane));
    return new Map(lanes.map((lane) => {
        const named = readLaneCommands(repoRoot, lane).flatMap((command) => toNamedFiles(command, files));
        const unnamed = [...files].filter((file) => UNNAMED_ENTRY_FILES[lane].some((pattern) => pattern.test(file)));
        return [lane, new Set([...named, ...unnamed, ...toVitestFiles(lane, files), ...toFjordfallTests(lane, files)])];
    }));
}

interface LaneCommand {
    readonly directory: string;
    readonly command: string;
}

/** The commands of the lane's steps, with every `npm run` followed to the script it names. */
function readLaneCommands(repoRoot: string, lane: Lane): readonly LaneCommand[] {
    const gameRoom = GAME_ROOM_LANES.some((room) => room === lane);
    const workflows = ['release-gate.yml', 'games-release-gate.yml'].map((name) => readYaml<WorkflowDocument>(repoRoot, `.github/workflows/${name}`));
    const job = workflows.map(({ jobs }) => jobs[gameRoom ? 'e2e-game-rooms' : lane]).find((candidate) => candidate !== undefined);
    if (job === undefined) {
        throw new Error(`No workflow runs the lane ${lane}`);
    }
    return job.steps
        .filter((step) => !gameRoom || !step.if?.includes('matrix.lane ==') || step.if.includes(`'${lane}'`))
        .flatMap((step) => readStepCommands(repoRoot, step))
        .flatMap((command) => [command, ...readScriptCommands(repoRoot, command)]);
}

function readStepCommands(repoRoot: string, step: WorkflowStep): readonly LaneCommand[] {
    if (step.uses?.startsWith('./')) {
        const action = readYaml<Readonly<{ runs: Readonly<{ steps: readonly WorkflowStep[]; }>; }>>(repoRoot, `${step.uses}/action.yml`);
        return [{ directory: step.uses, command: './action.yml' }, ...action.runs.steps.flatMap((inner) => readStepCommands(repoRoot, inner))];
    }
    return step.run === undefined ? [] : [{ directory: step['working-directory'] ?? '.', command: step.run }];
}

function readScriptCommands(repoRoot: string, { directory, command }: LaneCommand): readonly LaneCommand[] {
    return [...command.matchAll(/npm (?:--workspace @ar-eye-hunter\/([\w-]+) )?run ([\w:-]+)/gu)].flatMap(([, workspace, name]) => {
        const scriptDirectory = workspace === undefined ? directory : `packages/${workspace}`;
        const manifest = JSON.parse(readFileSync(path.join(repoRoot, scriptDirectory, 'package.json'), 'utf8')) as {
            readonly scripts: Readonly<Record<string, string>>;
        };
        const script = { directory: scriptDirectory, command: manifest.scripts[name] ?? '' };
        return [script, ...readScriptCommands(repoRoot, script)];
    });
}

/** The files a command names, and the tests below each folder it names. */
function toNamedFiles({ directory, command }: LaneCommand, files: ReadonlySet<string>): readonly string[] {
    const directories = [...command.matchAll(/\bcd ([\w./-]+)/gu)].reduce(
        (entered, [, target]) => [...entered, path.posix.join(directory, target), path.posix.join(entered.at(-1) ?? directory, target)],
        [directory]
    );
    const names = [...command.matchAll(/[\w@.-]+(?:\/[\w@.-]*)+/gu)].map(([name]) => name);
    return directories.flatMap((from) => names.flatMap((name) => toFiles(path.posix.join(from, name), files)));
}

function toFiles(name: string, files: ReadonlySet<string>): readonly string[] {
    if (files.has(name)) {
        return [name];
    }
    // A test runner given a folder runs the tests below it.
    const folder = name.endsWith('/') ? name : `${name}/`;
    return /\/(?:test|tests)\//u.test(folder) ? [...files].filter((file) => file.startsWith(folder) && /\.(?:test|spec)\.tsx?$/u.test(file)) : [];
}

function toVitestFiles(lane: Lane, files: ReadonlySet<string>): readonly string[] {
    if (lane === 'postgres-integration') {
        return toCollectedFiles(postgresVitestConfig.test, files);
    }
    const project = vitestConfig.test?.projects?.find((candidate) => typeof candidate === 'object' && 'test' in candidate && candidate.test?.name === lane);
    return typeof project === 'object' && 'test' in project ? toCollectedFiles(project.test ?? {}, files) : [];
}

/** Its smoke lane runs a part of the folder; the other tests run nightly. */
function toFjordfallTests(lane: Lane, files: ReadonlySet<string>): readonly string[] {
    const configs: Partial<Record<Lane, typeof fjordfallSmokeConfig>> = {
        'fjordfall-smoke': fjordfallSmokeConfig,
        'fjordfall-multiplayer': fjordfallMultiplayerConfig
    };
    const globs = [configs[lane]?.testMatch ?? []].flat().map(String);
    return [...files].filter((file) => file.startsWith('tests/playwright/fjordfall/') && globs.some((glob) => path.posix.matchesGlob(file, glob)));
}

function toCollectedFiles({ include = [], exclude = [] }: TestFileSelection, files: ReadonlySet<string>): readonly string[] {
    const isListed = (file: string, globs: readonly string[]): boolean => globs.some((glob) => path.posix.matchesGlob(file, glob));
    return ['packages/tests/setup-vitest.ts', ...[...files].filter((file) => isListed(file, include) && !isListed(file, exclude))];
}

function readYaml<Document>(repoRoot: string, file: string): Document {
    return load(readFileSync(path.join(repoRoot, file), 'utf8')) as Document;
}
