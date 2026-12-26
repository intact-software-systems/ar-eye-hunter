import {
    describe,
    expect,
    it
} from 'vitest';

import { resolveFjordfallSelection } from '../../../../scripts/fjordfall-lane-selection/resolve-fjordfall-selection.mjs';

describe('Fjordfall browser test selection', () => {
    it('skips the tests when nothing changed or every path belongs to something else', () => {
        expect(resolveFjordfallSelection([])).toEqual({ runFjordfall: false, decidingPaths: [] });
        expect(resolveFjordfallSelection([
            'docs/a.md',
            'apps/fjordfall/any-note.md',
            'apps/relic-hunters-v1/src/x.ts',
            'packages/ar-eye-hunter/y.ts',
            'packages/tests/fjordfall/z.test.ts',
            'tests/playwright/relic-hunters/web.spec.ts',
            'scripts/hosted-rallar/a.mjs',
            '.github/workflows/release-gate.yml'
        ])).toEqual({ runFjordfall: false, decidingPaths: [] });
    });

    it.each([
        'apps/fjordfall/src/app/app.tsx',
        'tests/playwright/fjordfall/home.spec.ts',
        'packages/shared/crdt/mod.ts',
        'packages/shared-web/browser/rallar.ts',
        'packages/shared-graph/mod.ts',
        'packages/game-assets/model-quality.ts',
        'packages/shared-server/rallar-server/a.ts',
        'apps/api-v1/src/main.ts',
        'assets/3d/fjord-meadow/fjord-meadow.glb',
        'scripts/prepare-game-assets/prepare-game-assets.ts',
        '.github/workflows/games-release-gate.yml',
        '.github/actions/release-gate-setup/action.yml',
        'package-lock.json',
        'some/new/top-level/file.ts'
    ])('runs the tests for %s', (changedPath) => {
        expect(resolveFjordfallSelection(['docs/a.md', changedPath]))
            .toEqual({ runFjordfall: true, decidingPaths: [changedPath] });
    });
});
