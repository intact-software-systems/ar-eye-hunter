import { cp, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { build } from 'esbuild';

const { default: configuration } = await import(pathToFileURL(resolve('cloudflare.config.ts')).href);
const upstream = new URL(process.env.GAME_API_TARGET ?? '');
if (upstream.protocol !== 'https:' || upstream.href !== upstream.origin + '/') {
    throw new Error('Expected an HTTPS game API origin');
}

const output = '.cloudflare/output/v1';
const worker = output + '/workers/default';
const { entrypoint, ...settings } = configuration.worker;
const manifest = {
    type: 'complete',
    mainModule: 'worker.mjs',
    modules: { 'worker.mjs': { type: 'esm' } }
};

await mkdir(worker + '/bundle', { recursive: true });
const { metafile } = await build({
    metafile: true,
    entryPoints: [entrypoint],
    outfile: worker + '/bundle/worker.mjs',
    bundle: true,
    define: { GAME_API_TARGET: JSON.stringify(upstream.origin) },
    minify: true,
    platform: 'node',
    target: 'es2022',
    format: 'esm',
    external: ['cloudflare:workers']
});
const expected = new Set(['default', ...Object.keys(settings.exports ?? {})]);
const entry = metafile.outputs[worker + '/bundle/worker.mjs'];
if (entry.exports.length !== expected.size || entry.exports.some((name) => !expected.has(name))) {
    throw new Error('Worker entry must export only the default handler and configured classes');
}
await cp('dist', worker + '/assets', { recursive: true });
await writeFile(output + '/config.json', JSON.stringify({ buildContext: { isPreview: false } }));
await writeFile(worker + '/worker.config.json', JSON.stringify({ ...settings, manifest }));
