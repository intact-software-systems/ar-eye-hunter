import { execFile } from 'node:child_process';
import { parseArgs, promisify } from 'node:util';

import {
    computeMixedFleet,
    type MixedFleet
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';

import { hostedEndpoints } from './join-mixed-rtc-agent.ts';

export interface DispatchPlan {
    readonly ref: string;
    readonly fleets: readonly MixedFleet[];
    readonly qualification: Qualification | undefined;
}

export interface Qualification {
    readonly commit: string;
    readonly apiBuild: string;
    readonly spaAsset: string;
    readonly peak: number;
    readonly cloudflareMinutes: number;
}

const execute = promisify(execFile);

export function decodeDispatchPlan([ref, ...args]: string[]): DispatchPlan | undefined {
    if (!ref || !/^[a-zA-Z0-9_][a-zA-Z0-9._/-]*$/.test(ref) || ref.includes('..')) {
        return undefined;
    }
    if (!args.length || args.length === 2 && args[0] !== '--qualify') {
        const fleet = computeMixedFleet(args[0] ?? '1', args[1] ?? '1');
        return fleet && fleet.total <= 10 ? { ref, fleets: [fleet], qualification: undefined } : undefined;
    }
    const qualification = decodeQualification(args);
    if (!qualification) {
        return undefined;
    }
    const fleets: MixedFleet[] = [];
    let minutes = 0;
    for (const count of ['1', '5', '15']) {
        const fleet = computeMixedFleet(count, count);
        if (!fleet) {
            return undefined;
        }
        minutes += fleet.budget.cloudflareMinutes;
        if (fleet.budget.cloudflarePeak > qualification.peak || minutes > qualification.cloudflareMinutes) {
            return undefined;
        }
        fleets.push(fleet);
        if (count === args[1]) {
            return { ref, fleets, qualification };
        }
    }
    return undefined;
}

function decodeQualification(args: string[]): Qualification | undefined {
    if (args[0] !== '--qualify') {
        return undefined;
    }
    try {
        const { values, tokens } = parseArgs({
            args,
            tokens: true,
            options: {
                qualify: { type: 'string' },
                commit: { type: 'string' },
                'api-build': { type: 'string' },
                'spa-asset': { type: 'string' },
                peak: { type: 'string' },
                'cloudflare-minutes': { type: 'string' },
                'allow-15': { type: 'boolean' }
            }
        });
        const { commit, 'api-build': apiBuild, 'spa-asset': spaAsset, peak, 'cloudflare-minutes': minutes } = values;
        if (
            tokens.length !== Object.keys(values).length || !!values['allow-15'] !== (values.qualify === '15') ||
            !commit || !/^[a-f0-9]{40}$/.test(commit) || !apiBuild || !/^[a-f0-9]{40}$/.test(apiBuild) ||
            !spaAsset || !/^index-[a-zA-Z0-9_-]{1,64}\.js$/.test(spaAsset) ||
            !peak || !minutes || !/^([1-9]|1[0-5])$/.test(peak) || !/^[1-9]\d{0,2}$/.test(minutes) ||
            Number(minutes) > 315
        ) {
            return undefined;
        }
        return { commit, apiBuild, spaAsset, peak: Number(peak), cloudflareMinutes: Number(minutes) };
    }
    catch {
        return undefined;
    }
}

export async function matchesDeployment(qualification: Qualification, signal: AbortSignal): Promise<boolean> {
    const flags = [
        '--disable',
        '--fail',
        '--silent',
        '--max-time',
        '15',
        '--header',
        'Cache-Control: no-cache',
        '--write-out',
        '%{http_code}'
    ];
    const api = await execute('curl', [...flags, hostedEndpoints.apiBaseUrl + '/api/time'], { signal, timeout: 15000 });
    const spa = await execute('curl', [...flags, hostedEndpoints.origin + '/'], { signal, timeout: 15000 });
    if (!api.stdout.endsWith('200') || !spa.stdout.endsWith('200')) {
        return false;
    }
    const scripts = [
        ...spa.stdout.slice(0, -3).matchAll(/<script\b[^>]*?\ssrc=["']\/assets\/(index-[\w-]+\.js)["']/gi)
    ];
    return JSON.parse(api.stdout.slice(0, -3))?.build?.id === qualification.apiBuild && scripts.length === 1 &&
        scripts[0][1] === qualification.spaAsset;
}
