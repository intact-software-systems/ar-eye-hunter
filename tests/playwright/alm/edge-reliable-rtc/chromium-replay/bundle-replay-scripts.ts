import type { Plugin } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { bundleBrowserScript, EDGE_TRIAL_PAGE_SCRIPT } from '../run/bundle-edge-trial-page.ts';
import { MEASURED_PAGE_GLOBAL } from './replay-pages-contract.ts';

/** One line more lets the replay read what the product's channels answered to each try. */
const COUNTED_SOURCE: SourceChange = {
    path: /webrtc\/qrtc-data-channel\.ts$/,
    from: '        this.counters[status] += 1;\n',
    to: '        this.counters[status] += 1;\n' +
        `        globalThis.${MEASURED_PAGE_GLOBAL}.countTry(this.input.dataChannelName, status, reason);\n`
};

interface SourceChange {
    readonly path: RegExp;
    readonly from: string;
    readonly to: string;
}

export interface ReplayScripts {
    readonly measuredPage: string;
    /** Runs in the measured page before its own script. */
    readonly measuredPageShim: string;
    readonly neighboursPage: string;
}

export async function bundleReplayScripts(): Promise<ReplayScripts> {
    const bundleOwnScript = async (name: string) =>
        await bundleBrowserScript({ entryPoints: [join(import.meta.dirname, name)], format: 'iife' });
    const [measuredPage, measuredPageShim, neighboursPage] = await Promise.all([
        bundleBrowserScript({ ...EDGE_TRIAL_PAGE_SCRIPT, plugins: [createSourceChangePlugin(COUNTED_SOURCE)] }),
        bundleOwnScript('measured-page-shim.ts'),
        bundleOwnScript('neighbours-page.ts')
    ]);
    return { measuredPage, measuredPageShim, neighboursPage };
}

/** Changes a source as it is bundled, and never on disk. One that no longer has the text once ends the bundling. */
function createSourceChangePlugin({ path: filter, from, to }: SourceChange): Plugin {
    return {
        name: 'source-change',
        setup: ({ onLoad }) => {
            onLoad({ filter }, async ({ path }) => {
                const parts = (await readFile(path, 'utf8')).split(from);
                if (parts.length !== 2) {
                    throw new Error(`${path} has changed: the replay cannot count there`);
                }
                return { loader: 'ts', contents: parts.join(to) };
            });
        }
    };
}
