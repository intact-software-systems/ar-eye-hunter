import { cp, mkdir, writeFile } from 'node:fs/promises';

import { build } from 'esbuild';

import configuration from '../cloudflare.config.ts';

const output = '.cloudflare/output/v1';
const worker = output + '/workers/default';
const { entrypoint, ...settings } = configuration.worker;
const manifest = {
    type: 'complete',
    mainModule: 'worker.mjs',
    modules: { 'worker.mjs': { type: 'esm' } }
};

await mkdir(worker + '/bundle', { recursive: true });
await build({
    entryPoints: [entrypoint],
    outfile: worker + '/bundle/worker.mjs',
    bundle: true,
    define: { TABLE_API_TARGET: JSON.stringify(process.env.TABLE_API_TARGET ?? 'https://api.rallar.intactss.com') },
    minify: true,
    platform: 'node',
    target: 'es2022',
    format: 'esm',
    external: ['cloudflare:workers']
});
await cp('dist', worker + '/assets', { recursive: true });
await writeFile(output + '/config.json', JSON.stringify({ buildContext: { isPreview: false } }));
await writeFile(worker + '/worker.config.json', JSON.stringify({ ...settings, manifest }));
