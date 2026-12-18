import type { MixedRoster } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';

import type { HostedRecipeOutcome } from './run-hosted-recipe.ts';

export interface MixedRtcOutcome {
    readonly stage: 'github' | 'cloudflare' | 'join' | 'timeout' | 'cancelled' | HostedRecipeOutcome['stage'];
    readonly controllerSucceeded: boolean | undefined;
    readonly collectionFailure: HostedRecipeOutcome['collectionFailure'];
    readonly cleanup: boolean;
    readonly throttled: boolean;
    readonly providerHttpStatus: number | undefined;
}

export interface MixedRtcBrowser {
    close(): Promise<void>;
}

export interface MixedRtcFleetDependencies<Session extends MixedRtcBrowser, Agent> {
    launchGithub(id: string): Promise<Session>;
    readonly launchCloudflare: ((id: string) => Promise<Session>) | undefined;
    join(browser: Session, provider: keyof MixedRoster, id: string): Promise<Agent>;
    run(agents: readonly Agent[]): Promise<HostedRecipeOutcome>;
}

export async function startMixedRtcFleet<Session extends MixedRtcBrowser, Agent>(
    roster: MixedRoster,
    dependencies: MixedRtcFleetDependencies<Session, Agent>,
    signal: AbortSignal
): Promise<MixedRtcOutcome> {
    const browsers: Session[] = [];
    let stage: MixedRtcOutcome['stage'] = 'github';
    let recipe: HostedRecipeOutcome | undefined;
    let throttled = false;
    let providerHttpStatus: number | undefined;
    try {
        const agents: Agent[] = [];
        for (const provider of ['github', 'cloudflare'] as const) {
            const launch = provider === 'github' ? dependencies.launchGithub : dependencies.launchCloudflare;
            if (!launch) {
                continue;
            }
            for (const id of roster[provider]) {
                signal.throwIfAborted();
                stage = provider;
                const browser = await launch(id);
                browsers.push(browser);
                signal.throwIfAborted();
                stage = 'join';
                agents.push(await dependencies.join(browser, provider, id));
            }
        }
        signal.throwIfAborted();
        stage = 'readiness';
        recipe = await dependencies.run(agents);
        stage = recipe.stage;
    }
    catch (error) {
        // Browser and network errors may contain a launch URL or credentials.
        if (stage === 'cloudflare' && error instanceof Error) {
            const status = /^Cloudflare HTTP ([0-9]{3})$/.exec(error.message);
            providerHttpStatus = status ? Number(status[1]) : undefined;
        }
        throttled = stage === 'cloudflare' && error instanceof Error && /\b429\b/.test(error.message);
    }
    const releases = await Promise.allSettled(browsers.map((browser) => browser.close()));
    const cleanup = releases.every((release) => release.status === 'fulfilled');
    if (signal.aborted) {
        stage = signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled';
    }
    return {
        stage,
        cleanup,
        throttled,
        providerHttpStatus,
        controllerSucceeded: recipe?.controllerSucceeded,
        collectionFailure: recipe?.collectionFailure
    };
}
