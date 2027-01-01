export interface MixedRoster {
    readonly github: readonly string[];
    readonly cloudflare: readonly string[];
}

export interface MixedFleet {
    readonly roster: MixedRoster;
    readonly total: number;
    readonly budget: {
        readonly jobMinutes: number;
        readonly cloudflarePeak: number;
        readonly cloudflareMinutes: number;
        readonly browserMinutes: number;
        readonly maxDirectedMessages: number;
    };
}

/** The stages of a qualification in order. 50 + 25 stands between the even sizes, so that each step adds 25 on one side. */
export const MIXED_QUALIFICATION_STAGES = [
    { github: '1', cloudflare: '1' },
    { github: '5', cloudflare: '5' },
    { github: '15', cloudflare: '15' },
    { github: '25', cloudflare: '25' },
    { github: '50', cloudflare: '25' },
    { github: '50', cloudflare: '50' }
] as const;
export const MIXED_GITHUB_SHARD_SIZE = 10;

export function computeGithubShardCount(github: number): number {
    return github > 15 ? Math.ceil(github / MIXED_GITHUB_SHARD_SIZE) : 1;
}

export function computeMixedFleet(github: string, cloudflare: string): MixedFleet | undefined {
    const qualification = MIXED_QUALIFICATION_STAGES.some((stage) =>
        stage.github === github && stage.cloudflare === cloudflare
    );
    const bounded = /^[1-5]$/.test(github) && /^[1-5]$/.test(cloudflare);
    return bounded || qualification ? createFleet(github, cloudflare) : undefined;
}

export function computeEnduranceFleet(github: string, cloudflare: string): MixedFleet | undefined {
    return github === cloudflare && (github === '20' || github === '35')
        ? createFleet(github, cloudflare)
        : computeMixedFleet(github, cloudflare);
}

function createFleet(github: string, cloudflare: string): MixedFleet {
    const local = Number(github);
    const remote = Number(cloudflare);
    const total = local + remote;
    const jobMinutes = 15;
    return {
        roster: {
            github: Array.from({ length: local }, (_, index) => 'github-' + String(index + 1).padStart(2, '0')),
            cloudflare: Array.from(
                { length: remote },
                (_, index) => 'cloudflare-' + String(local + index + 1).padStart(2, '0')
            )
        },
        total,
        budget: {
            jobMinutes,
            cloudflarePeak: remote,
            cloudflareMinutes: remote * jobMinutes,
            browserMinutes: total * jobMinutes,
            maxDirectedMessages: total * (total - 1)
        }
    };
}
