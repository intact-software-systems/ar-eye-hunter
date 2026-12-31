import { build, type BuildOptions } from 'esbuild';
import { join, resolve } from 'node:path';

const REPOSITORY_ROOT = resolve(import.meta.dirname, '../../../../..');

const EDGE_TRIAL_PAGE_ENTRY: BuildOptions = {
    entryPoints: ['tests/playwright/alm/edge-reliable-rtc/page/edge-trial-page.ts']
};

/** The page as one classic script, as the bench and the replay in Chromium run it: their ids follow its function names. */
export const EDGE_TRIAL_PAGE_SCRIPT: BuildOptions = {
    ...EDGE_TRIAL_PAGE_ENTRY,
    format: 'iife',
    // The page puts counting classes in place of these, and all its code must then find those.
    define: { WebSocket: 'globalThis.WebSocket', RTCPeerConnection: 'globalThis.RTCPeerConnection' }
};

/** One script of `entry` and all it imports, for a browser. */
export async function bundleBrowserScript(entry: BuildOptions): Promise<string> {
    const { outputFiles } = await build({
        absWorkingDir: REPOSITORY_ROOT,
        tsconfig: join(REPOSITORY_ROOT, 'tsconfig.json'),
        bundle: true,
        platform: 'browser',
        target: 'es2022',
        logLevel: 'error',
        ...entry,
        write: false
    });
    return outputFiles[0]!.text;
}

export async function bundleEdgeTrialPage(): Promise<string> {
    return await bundleBrowserScript({ ...EDGE_TRIAL_PAGE_ENTRY, format: 'esm' });
}
