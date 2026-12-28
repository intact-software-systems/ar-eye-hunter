import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { build, loadConfigFromFile, type Rolldown } from 'vite';
import { describe, expect, it } from 'vitest';

import nativeBigIntJsbi from '@shared-web/page-bundle/native-big-int-jsbi.ts';

const repoRoot = path.resolve(import.meta.dirname, '../../../..');
const pageConfigs = readdirSync(path.join(repoRoot, 'apps'))
    .map((app) => `apps/${app}/vite.config.ts`)
    .filter((config) => existsSync(path.join(repoRoot, config)));

describe('what a page build takes in place of a package (D1364)', () => {
    it('finds the page builds', () => {
        expect(pageConfigs).toEqual(expect.arrayContaining([
            'apps/ar-eye-hunter-v1/vite.config.ts',
            'apps/dropworks/vite.config.ts',
            'apps/fjordfall/vite.config.ts',
            'apps/grumpy-town/vite.config.ts',
            'apps/rallar-black-box/vite.config.ts',
            'apps/rallar-black-box-headless/vite.config.ts',
            'apps/rallar-table/vite.config.ts',
            'apps/relic-hunters-v1/vite.config.ts'
        ]));
    });

    it.each(pageConfigs)('%s leaves jsbi out and takes the native module', async (configPath) => {
        const modules = await readBundledModules(configPath);

        expect(modules).toContainEqual(expect.stringContaining('/node_modules/@js-temporal/polyfill/'));
        expect(modules).toContain(path.join(repoRoot, 'packages/shared-web/page-bundle/native-big-int-jsbi.ts'));
        expect(modules).not.toContainEqual(expect.stringContaining('/node_modules/jsbi/'));
    });

    // An upgrade of the library that calls one more function would fail only in a page, when that call runs.
    it('has exactly the functions the installed date library calls', () => {
        const sources = readDateLibrarySources();
        const imports = sources.flatMap((source) => source.match(/^import .* from 'jsbi';$/gm) ?? []);
        const called = sources.flatMap((source) => [...source.matchAll(/\bJSBI\.(\w+)/g)].map((match) => match[1]));

        expect([...new Set(imports)].sort()).toEqual([`import JSBI from 'jsbi';`, `import type JSBI from 'jsbi';`]);
        expect(Object.keys(nativeBigIntJsbi).sort()).toEqual([...new Set(called)].sort());
    });
});

/** Builds one module that imports the date library with the resolution of an app's own config, and nothing else of it. */
async function readBundledModules(configPath: string): Promise<readonly string[]> {
    const loaded = await loadConfigFromFile(
        { command: 'build', mode: 'production' },
        path.join(repoRoot, configPath),
        undefined,
        'silent'
    );
    const result = await build({
        configFile: false,
        root: repoRoot,
        logLevel: 'silent',
        resolve: loaded?.config.resolve,
        build: {
            write: false,
            minify: false,
            lib: { entry: path.join(repoRoot, 'packages/shared/queuebox/ResourceEntry.ts'), formats: ['es'] }
        }
    });
    return [result].flat()
        .flatMap((built) => 'output' in built ? built.output : [])
        .flatMap((part: Rolldown.OutputChunk | Rolldown.OutputAsset) => part.type === 'chunk' ? Object.keys(part.modules) : []);
}

/** The library publishes its TypeScript source beside the build; only there do the calls carry the name `JSBI`. */
function readDateLibrarySources(): readonly string[] {
    const sourceDirectory = path.join(repoRoot, 'node_modules/@js-temporal/polyfill/lib');
    return readdirSync(sourceDirectory)
        .filter((file) => file.endsWith('.ts') && !file.endsWith('.d.ts'))
        .map((file) => readFileSync(path.join(sourceDirectory, file), 'utf8'));
}
