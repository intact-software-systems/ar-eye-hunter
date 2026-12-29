import { buildSync } from 'esbuild';
import path from 'node:path';
import type { TestContext } from 'vitest';

import { runOwnedTestProcess } from './owned-test-process.ts';

const repoRoot = path.resolve(__dirname, '../../..');

/** The source files the servers' entry points load, and those of them that the Git paths do not match. */
export async function readUncountedServerSources(
    context: TestContext,
    entryPoints: readonly string[],
    paths: string
): Promise<{ readonly loaded: readonly string[]; readonly uncounted: readonly string[]; }> {
    const { stdout } = await runOwnedTestProcess(context, {
        executable: 'git',
        args: ['ls-files', '--', ...paths.trim().split('\n')],
        options: { cwd: repoRoot, maxBuffer: 16 * 1024 * 1024 }
    });
    const counted = new Set(stdout.trim().split('\n'));
    const { metafile } = buildSync({
        absWorkingDir: repoRoot,
        entryPoints: [...entryPoints],
        outdir: 'unwritten',
        bundle: true,
        platform: 'node',
        format: 'esm',
        external: ['bun', 'bun:*'],
        loader: { '.wasm': 'empty', '.data': 'empty' },
        treeShaking: false,
        write: false,
        metafile: true
    });
    const loaded = Object.keys(metafile.inputs).filter((file) => !file.includes('node_modules/'));
    return { loaded, uncounted: loaded.filter((file) => !counted.has(file)) };
}
