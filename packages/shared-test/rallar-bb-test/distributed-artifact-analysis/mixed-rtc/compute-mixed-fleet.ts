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

export function computeMixedFleet(github: string, cloudflare: string): MixedFleet | undefined {
    const qualification = github === '15' && cloudflare === '15';
    const bounded = /^[1-5]$/.test(github) && /^[1-5]$/.test(cloudflare);
    if (!bounded && !qualification) {
        return undefined;
    }
    const local = Number(github);
    const remote = Number(cloudflare);
    const total = local + remote;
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
            jobMinutes: 15,
            cloudflarePeak: remote,
            cloudflareMinutes: remote * 15,
            browserMinutes: total * 15,
            maxDirectedMessages: total * (total - 1)
        }
    };
}
