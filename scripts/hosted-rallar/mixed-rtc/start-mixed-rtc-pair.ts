export type MixedRtcRunStage = 'readiness' | 'controller' | 'delivery' | 'ice' | 'complete';

export interface MixedRtcOutcome {
    readonly stage: 'github' | 'cloudflare' | 'join' | 'timeout' | 'cancelled' | MixedRtcRunStage;
    readonly cleanup: boolean;
    readonly throttled: boolean;
    readonly providerHttpStatus: number | undefined;
}

export interface MixedRtcBrowser {
    close(): Promise<void>;
}

export interface MixedRtcPairDependencies<Session extends MixedRtcBrowser, Agents> {
    launchGithub(): Promise<Session>;
    readonly launchCloudflare: (() => Promise<Session>) | undefined;
    join(github: Session, cloudflare: Session | undefined): Promise<Agents>;
    run(agents: Agents): Promise<MixedRtcRunStage>;
}

export async function startMixedRtcPair<Session extends MixedRtcBrowser, Agents>(
    dependencies: MixedRtcPairDependencies<Session, Agents>,
    signal: AbortSignal
): Promise<MixedRtcOutcome> {
    const browsers: Session[] = [];
    let stage: MixedRtcOutcome['stage'] = 'github';
    let throttled = false;
    let providerHttpStatus: number | undefined;
    try {
        signal.throwIfAborted();
        const github = await dependencies.launchGithub();
        browsers.push(github);
        signal.throwIfAborted();
        stage = 'cloudflare';
        const cloudflare = await dependencies.launchCloudflare?.();
        if (cloudflare) {
            browsers.push(cloudflare);
        }
        signal.throwIfAborted();
        stage = 'join';
        const agents = await dependencies.join(github, cloudflare);
        signal.throwIfAborted();
        stage = 'readiness';
        stage = await dependencies.run(agents);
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
    return { stage, cleanup, throttled, providerHttpStatus };
}
