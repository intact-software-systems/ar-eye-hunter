import type { UserConfig } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createPageBuildDefine, getPageBuild } from '@shared-web/browser/connection/server-clock/page-build.ts';
import type { PlatformBuild } from '@shared/api/api-config.ts';

// Preparing the game assets is not what a build's define depends on.
vi.mock('../../../../scripts/prepare-game-assets/create-game-asset-plugin.ts', () => ({
    createGameAssetPlugin: async () => ({ name: 'game-assets' })
}));

const COMMIT_ID = 'b1d5e0c4a7f2963e8d0b1c2a3f4e5d6c7b8a9f01';
const BUILD: PlatformBuild = { id: COMMIT_ID, committedAtEpochMs: 1_799_999_000_000 };
const BUILD_ENVIRONMENT = { RALLAR_BUILD_ID: COMMIT_ID, RALLAR_BUILD_COMMITTED_AT_EPOCH_MS: '1799999000000' };
const APPS = [
    'ar-eye-hunter-v1',
    'dropworks',
    'grumpy-town',
    'rallar-black-box',
    'rallar-black-box-headless',
    'relic-hunters-v1'
];

afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

describe('the build a page is built from', () => {
    it('is none for a build without the two values, as a local build', () => {
        expect(createPageBuildDefine({})).toEqual({ __RALLAR_PAGE_BUILD__: 'null' });
    });

    it('is the checkout\'s commit and commit time the deploy passes', () => {
        const define = createPageBuildDefine(BUILD_ENVIRONMENT);

        expect(JSON.parse(define.__RALLAR_PAGE_BUILD__)).toEqual(BUILD);
    });

    it.for(
        [
            ['the commit id alone', { RALLAR_BUILD_ID: COMMIT_ID }, /RALLAR_BUILD_COMMITTED_AT_EPOCH_MS/],
            ['the commit time alone', { RALLAR_BUILD_COMMITTED_AT_EPOCH_MS: '1799999000000' }, /RALLAR_BUILD_ID/],
            ['an abbreviated commit id', { ...BUILD_ENVIRONMENT, RALLAR_BUILD_ID: COMMIT_ID.slice(0, 12) }, /RALLAR_BUILD_ID/],
            ['an upper-case commit id', { ...BUILD_ENVIRONMENT, RALLAR_BUILD_ID: COMMIT_ID.toUpperCase() }, /RALLAR_BUILD_ID/],
            [
                'a commit time in seconds with a fraction',
                { ...BUILD_ENVIRONMENT, RALLAR_BUILD_COMMITTED_AT_EPOCH_MS: '1799999000.5' },
                /RALLAR_BUILD_COMMITTED_AT_EPOCH_MS/
            ],
            [
                'a negative commit time',
                { ...BUILD_ENVIRONMENT, RALLAR_BUILD_COMMITTED_AT_EPOCH_MS: '-1' },
                /RALLAR_BUILD_COMMITTED_AT_EPOCH_MS/
            ],
            [
                'a commit time that is not a number',
                { ...BUILD_ENVIRONMENT, RALLAR_BUILD_COMMITTED_AT_EPOCH_MS: 'yesterday' },
                /RALLAR_BUILD_COMMITTED_AT_EPOCH_MS/
            ]
        ] as const
    )('fails the build for %s, so no page ships with a wrong build', ([, environment, named]) => {
        expect(() => createPageBuildDefine(environment)).toThrow(named);
    });

    it('reads as none where no build defined it, as under Vitest', () => {
        expect(getPageBuild()).toBeNull();
    });

    it('reads the build the build defined', () => {
        vi.stubGlobal('__RALLAR_PAGE_BUILD__', BUILD);

        expect(getPageBuild()).toEqual(BUILD);
    });
});

describe.each(APPS)('the %s build', (app) => {
    async function readDefine(environment: Readonly<Record<string, string>>): Promise<UserConfig['define']> {
        vi.resetModules();
        for (const [name, value] of Object.entries(environment)) {
            vi.stubEnv(name, value);
        }
        const config = await import(`../../../../apps/${app}/vite.config.ts`) as { readonly default: UserConfig; };
        return config.default.define;
    }

    it('bakes in the build the deploy passes', async () => {
        expect(await readDefine(BUILD_ENVIRONMENT)).toEqual(createPageBuildDefine(BUILD_ENVIRONMENT));
    });

    it('bakes in none without it', async () => {
        vi.stubEnv('RALLAR_BUILD_ID', undefined);
        vi.stubEnv('RALLAR_BUILD_COMMITTED_AT_EPOCH_MS', undefined);

        expect(await readDefine({})).toEqual({ __RALLAR_PAGE_BUILD__: 'null' });
    });

    it('refuses half a build', async () => {
        vi.stubEnv('RALLAR_BUILD_COMMITTED_AT_EPOCH_MS', undefined);

        await expect(readDefine({ RALLAR_BUILD_ID: COMMIT_ID })).rejects.toThrow(/RALLAR_BUILD_COMMITTED_AT_EPOCH_MS/);
    });
});
