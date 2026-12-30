import {
    describe,
    expect,
    it
} from 'vitest';

import {
    ALWAYS_RUN_LANES,
    FJORDFALL_LANES,
    GAME_LANES,
    LANES
} from '../../../../scripts/lane-selection/lanes-by-changed-path.ts';
import { resolveLaneSelection } from '../../../../scripts/lane-selection/resolve-lane-selection.ts';

const AR_EYE_ROOMS = ['ar-eye', 'move-together', 'matchmaking', 'ar-eye-tournaments'];

/** The selected lanes beside those that always run, in the order the gate lists them. */
function select(...changedPaths: readonly string[]): readonly string[] {
    const { lanes } = resolveLaneSelection(changedPaths);
    expect(lanes).toEqual(expect.arrayContaining([...ALWAYS_RUN_LANES]));
    return lanes.filter((lane) => !ALWAYS_RUN_LANES.some((always) => always === lane));
}

function everyLaneExcept(...excluded: readonly string[]): readonly string[] {
    return LANES.filter((lane) => ![...excluded, ...ALWAYS_RUN_LANES].includes(lane));
}

describe('lane selection by changed path', () => {
    it.each([
        ['a game app nobody named', 'apps/new-game/src/main.ts'],
        ['a new top-level folder', 'some/new/file.ts'],
        ['a shared package', 'packages/shared-web/browser/rallar.ts'],
        ['a loose file of the tests, which every lane may load', 'packages/tests/setup-vitest.ts'],
        ['the lockfile', 'package-lock.json'],
        ['the games gate itself', '.github/workflows/games-release-gate.yml'],
        ['the asset plugin that the pages of both games load', 'scripts/prepare-game-assets/create-game-asset-plugin.ts'],
        ['the sampler that game lanes start', 'scripts/github-actions/sample-runner-processes.sh'],
        ['the setup of every lane', '.github/actions/release-gate-setup/action.yml']
    ])('runs every lane for %s', (_label, changedPath) => {
        expect(select(changedPath)).toEqual(everyLaneExcept());
    });

    it('runs every lane when nothing changed', () => {
        expect(resolveLaneSelection([])).toEqual({ lanes: LANES, decidingPaths: [] });
    });

    it('runs the API consumers for hosted Checkers rules while keeping the board local to Table', () => {
        expect(select('apps/rallar-table/server/checkers-court.ts')).toEqual([
            'unit',
            'bun',
            'e2e-app',
            'alm-smoke',
            'alm-full',
            'black-box',
            'e2e-live-recipes',
            'postgres-proofs',
            'checks-games',
            'fjordfall-multiplayer',
            'e2e-rallar-table',
            'dropworks',
            'grumpy-town'
        ]);
        expect(select('apps/rallar-table/src/checkers/checkers-board.tsx')).toEqual(['unit', 'checks-games', 'e2e-rallar-table']);
    });

    it('runs what one game app can change', () => {
        expect(select('apps/grumpy-town/src/main.tsx')).toEqual(['unit', 'grumpy-town']);
        expect(select('apps/dropworks/src/main.tsx')).toEqual(['unit', 'dropworks']);
        expect(select('apps/fjordfall/src/app/app.tsx')).toEqual(['unit', ...FJORDFALL_LANES]);
        // The guest vacancy proof builds and serves the AR Eye page.
        expect(select('apps/ar-eye-hunter-v1/src/app.tsx')).toEqual(['unit', 'postgres-proofs', 'checks-games', ...AR_EYE_ROOMS]);
        expect(select('apps/relic-hunter-server-v1/src/main.ts')).toEqual([
            'unit',
            'bun',
            'postgres-integration',
            'checks-games',
            'bun-games',
            'relic',
            'relic-continuity',
            'matchmaking',
            'relic-tournaments'
        ]);
    });

    it.each([
        ['the page', 'apps/rallar-table/src/table-room.ts', ['unit', 'checks-games', 'e2e-rallar-table']],
        ['the server', 'apps/rallar-table/server/referee.ts', ['unit', 'checks-games', 'e2e-rallar-table']],
        ['the edge socket', 'scripts/game-worker/edge-socket.ts', ['unit', 'checks-games', 'e2e-rallar-table']],
        ['the page worker', 'scripts/game-worker/serve-game-page.ts', ['unit', 'checks-games', 'e2e-rallar-table']],
        ['the page proxy', 'scripts/proxy-page-settings.ts', ['unit', 'checks-games', 'e2e-rallar-table']],
        ['its Vitest tests', 'apps/rallar-table/tests/referee.test.ts', ['unit']],
        ['its browser tests', 'apps/rallar-table/browser/chess.spec.ts', ['e2e-rallar-table']]
    ])('runs what %s of Rallar Table can change', (_part, changedPath, lanes) => {
        expect(select(changedPath)).toEqual(lanes);
    });

    it('adds only the game lanes that read the public root through the API', () => {
        expect(select('scripts/public-apps/public-root.ts').filter((lane) => GAME_LANES.some((game) => game === lane))).toEqual([
            'checks-games',
            'fjordfall-smoke',
            'fjordfall-multiplayer',
            'e2e-rallar-table',
            'dropworks',
            'grumpy-town'
        ]);
    });

    it('adds up the lanes of every changed path, so an app with its own tests needs no rule of its own', () => {
        expect(select('apps/grumpy-town/src/main.tsx', 'packages/tests/grumpy-town/round.test.ts', 'tests/playwright/grumpy-town/round.spec.ts'))
            .toEqual(['unit', 'grumpy-town']);
        expect(select('apps/grumpy-town/src/main.tsx', 'apps/dropworks/src/main.tsx')).toEqual(['unit', 'dropworks', 'grumpy-town']);
    });

    it('runs every lane when one shared-package file changes beside a game app', () => {
        expect(select('apps/grumpy-town/src/main.tsx', 'packages/shared/resilience/Either.ts')).toEqual(everyLaneExcept());
    });

    it('runs only the lane a test belongs to', () => {
        expect(select('packages/tests/shared-web/rallar-data.test.ts')).toEqual(['unit']);
        expect(select('packages/tests/repo/task-file-references.test.ts')).toEqual([]);
        expect(select('tests/playwright/grumpy-town/guest-entry.spec.ts')).toEqual(['grumpy-town']);
        expect(select('tests/playwright/rallar-black-box/recipe-console-history.spec.ts')).toEqual(['e2e-recipe-console']);
    });

    it('runs every lane that uses a shared test helper', () => {
        expect(select('packages/tests/shared-web/authoritative-group-fixtures.ts')).toEqual([
            'unit',
            'bun',
            'e2e-app',
            'e2e-recipe-console',
            'postgres-integration',
            'ar-eye',
            'relic'
        ]);
        expect(select('tests/playwright/dropworks/live-rtc-trial.ts')).toEqual(['dropworks', 'ar-eye']);
    });

    it.each(['apps/api-v1/src/main.ts', '.github/workflows/branch-release-gate.yml'])('leaves every game but Fjordfall out for %s (TOOL5)', (changedPath) => {
        const otherGames = GAME_LANES.filter((lane) => !FJORDFALL_LANES.some((fjordfall) => fjordfall === lane));
        expect(select(changedPath)).toEqual(everyLaneExcept(...otherGames));
    });

    it('leaves only Fjordfall out for the black-box runner, which is product', () => {
        expect(select('packages/shared-test/black-box-runner/runner.ts')).toEqual(everyLaneExcept(...FJORDFALL_LANES));
    });

    it.each([
        'apps/rallar-black-box/src/main.tsx',
        'scripts/governance-gate.mjs',
        '.github/workflows/release-gate.yml'
    ])('leaves the games out for the platform path %s', (changedPath) => {
        expect(select(changedPath)).toEqual(everyLaneExcept(...GAME_LANES));
    });

    it.each([
        'packages/relic-hunters/rules.ts',
        'packages/ar-eye-hunter/simulation.ts',
        'packages/tests/a-new-package/rules.test.ts',
        'playground/alm/measurements.json'
    ])('leaves the full ALM scope and Fjordfall out for %s', (changedPath) => {
        expect(select(changedPath)).toEqual(everyLaneExcept('alm-full', ...FJORDFALL_LANES));
    });

    it.each([
        'docs/production-deployment.md',
        'apps/api-v1/src/configuration/README.md',
        'scripts/hosted-rallar/controller/run.sh',
        '.github/workflows/hetzner-supported-distributed-manifests.yml'
    ])('leaves the full ALM scope and the games out for %s', (changedPath) => {
        expect(select(changedPath)).toEqual(everyLaneExcept('alm-full', ...GAME_LANES));
    });

    it.each([
        'docs/guide.md',
        'plans/active/plan.md',
        'packages/tests/a-new-package/notes.md',
        'apps/new-game/README.md'
    ])('runs only the lanes that always run for %s, a document no build or test beside them reads', (changedPath) => {
        expect(select(changedPath)).toEqual([]);
    });

    it('adds nothing for such a document beside a changed game app', () => {
        expect(select('docs/guide.md', 'apps/grumpy-town/src/main.tsx')).toEqual(['unit', 'grumpy-town']);
    });

    it('names each changed path with the lanes it asks for', () => {
        expect(resolveLaneSelection(['tests/playwright/grumpy-town/a.spec.ts', 'some/new/file.ts']).decidingPaths).toEqual([
            { path: 'tests/playwright/grumpy-town/a.spec.ts', lanes: ['grumpy-town'] },
            { path: 'some/new/file.ts', lanes: 'every lane' }
        ]);
    });
});
