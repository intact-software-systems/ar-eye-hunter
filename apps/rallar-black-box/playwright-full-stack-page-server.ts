import { FULL_STACK_SPA_START_TIMEOUT_MS } from '../../packages/shared-test/rallar-bb-test/browser-test-budgets/full-stack-web-server-start-timeouts.ts';

import { portFromBaseUrl } from './playwright-full-stack-api-server.ts';

type EnvReader = Readonly<Record<string, string | undefined>>;

/**
 * React's development build compares every changed input of a component at each redraw, the page's whole event history
 * among them, so a page that stays open slows down as its history grows. The production build does not.
 */
export type FullStackPageBuild = 'development' | 'production';

export interface CreateFullStackPageServerInput {
    readonly workspace: 'rallar-black-box' | 'rallar-black-box-headless';
    readonly build: FullStackPageBuild;
    readonly spaBaseUrl: string;
    readonly apiBaseUrl: string;
    readonly reuseExistingServer: boolean;
}

export interface FullStackPageServer {
    readonly command: string;
    readonly env: { readonly VITE_RALLAR_API_BASE_URL: string; readonly NODE_ENV?: 'production'; };
    /** Playwright hides a server's output unless it is piped; the build prints its type errors there. */
    readonly stdout: 'ignore' | 'pipe';
    readonly url: string;
    readonly reuseExistingServer: boolean;
    readonly timeout: number;
}

export function readFullStackPageBuild(env: EnvReader = process.env): FullStackPageBuild {
    const build = env.RALLAR_BLACK_BOX_PAGE_BUILD?.trim() || 'development';
    if (build !== 'development' && build !== 'production') {
        throw new Error(`RALLAR_BLACK_BOX_PAGE_BUILD is development or production, not "${build}".`);
    }
    return build;
}

export function createFullStackPageServer(input: CreateFullStackPageServerInput): FullStackPageServer {
    const run = `npm --workspace ${input.workspace} run`;
    const port = portFromBaseUrl(input.spaBaseUrl);
    const url = input.workspace === 'rallar-black-box-headless' ? `${input.spaBaseUrl}/headless/` : input.spaBaseUrl;
    if (input.build === 'development') {
        return {
            command: `cd ../.. && ${run} dev -- --port ${port} --force`,
            env: { VITE_RALLAR_API_BASE_URL: input.apiBaseUrl },
            stdout: 'ignore',
            url,
            reuseExistingServer: input.reuseExistingServer,
            timeout: FULL_STACK_SPA_START_TIMEOUT_MS
        };
    }
    // The preview reads its directory at each request, so two runs in one checkout need a directory each.
    const outDir = `--outDir ../../tmp/full-stack-page/${port}`;
    return {
        command: `cd ../.. && ${run} build -- ${outDir} && ` +
            `${run} preview -- ${outDir} --host 127.0.0.1 --strictPort --port ${port}`,
        env: { VITE_RALLAR_API_BASE_URL: input.apiBaseUrl, NODE_ENV: 'production' },
        stdout: 'pipe',
        url,
        // Nothing tells which build a server already on the port serves.
        reuseExistingServer: false,
        timeout: FULL_STACK_SPA_START_TIMEOUT_MS
    };
}
