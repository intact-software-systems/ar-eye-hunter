import type { UserConfig } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getPageBuild, toPageBuildDefine } from '@shared-web/browser/page-reload/page-build.ts';

import {
    BUILD,
    BUILD_ENVIRONMENT,
    COMMIT_ID,
    PLATFORM_BUILD_ENVIRONMENT_SPELLINGS
} from '../../shared/api/platform-build-environment-spellings.ts';

// Preparing the game assets is not what a build's define depends on.
vi.mock('../../../../scripts/prepare-game-assets/create-game-asset-plugin.ts', () => ({
    createGameAssetPlugin: async () => ({ name: 'game-assets' })
}));

const APPS = [
    'ar-eye-hunter-v1',
    'dropworks',
    'fjordfall',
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
        expect(toPageBuildDefine({})).toEqual({ __RALLAR_PAGE_BUILD__: 'null' });
    });

    it.for(PLATFORM_BUILD_ENVIRONMENT_SPELLINGS.filter((spelling) => spelling.refusedName === undefined))(
        'is the checkout\'s commit and commit time for $name, as the API reads it',
        ({ environment }) => {
            expect(JSON.parse(toPageBuildDefine(environment).__RALLAR_PAGE_BUILD__)).toEqual(BUILD);
        }
    );

    it.for(PLATFORM_BUILD_ENVIRONMENT_SPELLINGS.filter((spelling) => spelling.refusedName !== undefined))(
        'fails the build for $name, as the API refuses it, so no page ships with a wrong build',
        ({ environment, refusedName }) => {
            expect(() => toPageBuildDefine(environment)).toThrow(`${refusedName}: `);
        }
    );

    it('reads as none where no build defined it, as under Vitest', () => {
        expect(getPageBuild()).toBeNull();
    });

    it('reads the build the build defined', () => {
        vi.stubGlobal('__RALLAR_PAGE_BUILD__', BUILD);

        expect(getPageBuild()).toEqual(BUILD);
    });
});

describe.each(APPS)('the %s build', (app) => {
    it('bakes in the build the deploy passes', async () => {
        vi.resetModules();
        // A developer's HTTPS files are not what a build's define depends on.
        for (const name of Object.keys(process.env).filter((key) => /_TLS_(?:CERT|KEY)$/.test(key))) {
            vi.stubEnv(name, undefined);
        }
        for (const [name, value] of Object.entries(BUILD_ENVIRONMENT)) {
            vi.stubEnv(name, value);
        }
        const config = await import(`../../../../apps/${app}/vite.config.ts`) as { readonly default: UserConfig; };

        expect(config.default.define).toEqual({
            __RALLAR_PAGE_BUILD__: JSON.stringify({ id: COMMIT_ID, committedAtEpochMs: 1_799_999_000_000 })
        });
    });
});
