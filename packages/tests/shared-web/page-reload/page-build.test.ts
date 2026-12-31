import { Window } from 'happy-dom';
import path from 'node:path';
import { build, type Plugin, type PluginOption, type Rolldown, type UserConfig } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createPageBuildPlugin, getPageBuild } from '@shared-web/browser/page-reload/page-build.ts';

import {
    BUILD,
    BUILD_ENVIRONMENT,
    PLATFORM_BUILD_ENVIRONMENT_SPELLINGS
} from '../../shared/api/platform-build-environment-spellings.ts';

// Preparing the game assets is not what a page's build depends on.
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

interface EmittedPage {
    readonly html: string;
    /** Every other file of the build, by its name. */
    readonly assets: ReadonlyMap<string, string | Uint8Array>;
}

afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

describe('the build a page is built from', () => {
    it('is none for a page built without the two values, as a local build', async () => {
        openPage((await emitPage(createPageBuildPlugin({}))).html);

        expect(getPageBuild()).toBeNull();
    });

    it.for(PLATFORM_BUILD_ENVIRONMENT_SPELLINGS.filter((spelling) => spelling.refusedName === undefined))(
        'is the checkout\'s commit and commit time for $name, as the API reads it',
        async ({ environment }) => {
            openPage((await emitPage(createPageBuildPlugin(environment))).html);

            expect(getPageBuild()).toEqual(BUILD);
        }
    );

    it.for(PLATFORM_BUILD_ENVIRONMENT_SPELLINGS.filter((spelling) => spelling.refusedName !== undefined))(
        'fails the build for $name, as the API refuses it, so no page ships with a wrong build',
        ({ environment, refusedName }) => {
            expect(() => createPageBuildPlugin(environment)).toThrow(`${refusedName}: `);
        }
    );

    it.for([
        { name: 'is no JSON', content: '{"id":' },
        { name: 'is no build', content: '"abc"' },
        { name: 'misses the commit time', content: `{"id":"${'a'.repeat(40)}"}` },
        { name: 'states an invalid commit id', content: '{"id":"abc","committedAtEpochMs":1000}' }
    ])('is none where the page\'s statement $name', ({ content }) => {
        openPage(`<meta name="rallar-page-build" content='${content}'>`);

        expect(getPageBuild()).toBeNull();
    });

    it('is none without a document, as in a worker', () => {
        expect(getPageBuild()).toBeNull();
    });

    it('changes only the HTML, so a release that changes nothing else is not downloaded again', async () => {
        const [first, second] = await Promise.all([
            { RALLAR_BUILD_ID: 'a'.repeat(40), RALLAR_BUILD_COMMITTED_AT_EPOCH_MS: '1000' },
            { RALLAR_BUILD_ID: 'b'.repeat(40), RALLAR_BUILD_COMMITTED_AT_EPOCH_MS: '2000' }
        ].map((environment) => emitPage(createPageBuildPlugin(environment))));

        expect([...first.assets.keys()].map((name) => path.extname(name)).sort()).toEqual(['.css', '.js']);
        expect(second.assets).toEqual(first.assets);
        expect(second.html).not.toBe(first.html);
    });
});

describe.each(APPS)('the %s build', (app) => {
    it('states the build the deploy passes in its page', async () => {
        vi.resetModules();
        // A developer's HTTPS files are not what a page's build depends on.
        for (const name of Object.keys(process.env).filter((key) => /_TLS_(?:CERT|KEY)$/.test(key))) {
            vi.stubEnv(name, undefined);
        }
        for (const [name, value] of Object.entries(BUILD_ENVIRONMENT)) {
            vi.stubEnv(name, value);
        }
        const config = await import(`../../../../apps/${app}/vite.config.ts`) as { readonly default: UserConfig; };
        const plugins = await readPlugins(config.default.plugins);

        openPage((await emitPage(plugins.find((plugin) => plugin.name === 'rallar-page-build'))).html);
        expect(getPageBuild()).toEqual(BUILD);
    });
});

/** Builds the fixture page as an app's page is built, in memory. */
async function emitPage(plugin: PluginOption): Promise<EmittedPage> {
    const { output } = await build({
        root: path.join(import.meta.dirname, 'page-build-fixture'),
        configFile: false,
        logLevel: 'silent',
        plugins: [plugin],
        build: { write: false }
    }) as Rolldown.RolldownOutput;
    const assets = new Map(output.map((file) => [file.fileName, file.type === 'chunk' ? file.code : file.source]));
    const html = String(assets.get('index.html'));
    assets.delete('index.html');
    return { html, assets };
}

/** Makes the built HTML the document the page's code runs in. */
function openPage(html: string): void {
    const { document } = new Window();
    document.write(html);
    vi.stubGlobal('document', document);
}

async function readPlugins(option: PluginOption): Promise<readonly Plugin[]> {
    const plugin = await option;
    if (Array.isArray(plugin)) {
        return (await Promise.all(plugin.map(readPlugins))).flat();
    }
    return plugin ? [plugin] : [];
}
