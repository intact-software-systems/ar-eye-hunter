import path from 'node:path';

import { buildSync } from 'esbuild';
import { describe, expect, it } from 'vitest';

const babylonModelLoading = [
    '@babylonjs/core/Animations/animatable.js',
    '@babylonjs/core/Loading/sceneLoader.js',
    '@babylonjs/core/Meshes/instancedMesh.js',
    '@babylonjs/loaders/glTF/2.0/glTFLoader.js',
    '@babylonjs/loaders/glTF/glTFFileLoader.js'
].map((part) => `packages/game-assets/scene-models.ts -> ${part}`);

const pages = [
    {
        game: 'ar-eye-hunter-v1',
        acceptedLaterParts: [
            // Only when a build turns the browser AI on.
            'apps/ar-eye-hunter-v1/src/game/browser-ai/arena-webllm-provider.ts -> @mlc-ai/web-llm',
            // With the scene. It opens with the page, except from a scheduled session's link (D1291).
            ...babylonModelLoading
        ]
    },
    { game: 'relic-hunters-v1', acceptedLaterParts: babylonModelLoading }
];

/**
 * A deployment removes the script files of the build before it. An open page that asks for one of them later cannot load
 * it, and when React asked for it, the whole page goes blank, also in the middle of a round (D1291). Seen here are the
 * plain and lazy imports of this repository's own files, not a path put together at run time or a package's own parts.
 */
describe.each(pages)('$game after a deployment', ({ game, acceptedLaterParts }) => {
    it('imports nothing later than the page except the accepted parts', () => {
        const { metafile } = buildSync({
            entryPoints: [`apps/${game}/src/main.tsx`],
            absWorkingDir: path.resolve(import.meta.dirname, '../../..'),
            tsconfig: `apps/${game}/tsconfig.json`,
            bundle: true,
            packages: 'external',
            format: 'esm',
            loader: { '.glb': 'empty', '.css': 'empty' },
            outdir: 'unwritten',
            write: false,
            metafile: true,
            logLevel: 'silent'
        });

        const laterParts = Object.entries(metafile.inputs).flatMap(([file, { imports }]) =>
            imports.filter(({ kind }) => kind === 'dynamic-import').map((part) => `${file} -> ${part.path}`)
        );

        expect(laterParts.sort()).toEqual(acceptedLaterParts);
    });
});
