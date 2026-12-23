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
    readonly env: { readonly VITE_RALLAR_API_BASE_URL: string; };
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

/** A server already on the port is reused for the development page only: nothing tells which build it serves. */
export function createFullStackPageServer(input: CreateFullStackPageServerInput): FullStackPageServer {
    const run = `npm --workspace ${input.workspace} run`;
    const port = portFromBaseUrl(input.spaBaseUrl);
    return {
        command: input.build === 'production'
            ? `cd ../.. && ${run} build && ${run} preview -- --host 127.0.0.1 --strictPort --port ${port}`
            : `cd ../.. && ${run} dev -- --port ${port} --force`,
        env: { VITE_RALLAR_API_BASE_URL: input.apiBaseUrl },
        url: input.workspace === 'rallar-black-box-headless' ? `${input.spaBaseUrl}/headless/` : input.spaBaseUrl,
        reuseExistingServer: input.build === 'development' && input.reuseExistingServer,
        timeout: FULL_STACK_SPA_START_TIMEOUT_MS
    };
}
