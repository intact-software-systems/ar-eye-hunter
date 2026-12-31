import { bundlePageScript } from '../bundle-page-script.ts';

const HARNESS_ENTRY = 'tests/playwright/alm/harness/durable-send-harness-page.ts';
/** esbuild opens every module of an unminified bundle with a `// <path>` line naming its source. */
const MODULE_MARKER = /^\/\/ (\S+\.[cm]?[jt]sx?)$/;

export interface BundledModule {
    readonly startLine: number;
    readonly source: string;
}

export interface DurableSendHarnessBundle {
    readonly script: string;
    readonly modules: readonly BundledModule[];
}

export async function bundleDurableSendHarness(): Promise<DurableSendHarnessBundle> {
    const script = await bundlePageScript(HARNESS_ENTRY);
    return { script, modules: toBundledModules(script) };
}

function toBundledModules(script: string): readonly BundledModule[] {
    const modules: BundledModule[] = [];
    script.split('\n').forEach((line, index) => {
        const source = MODULE_MARKER.exec(line)?.[1];
        if (source !== undefined) {
            modules.push({ startLine: index, source });
        }
    });
    return modules;
}
