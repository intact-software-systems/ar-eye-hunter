import type { JsonValue } from '../../../json-compare/compare-json-values.ts';

import type { MixedRoster } from './compute-mixed-fleet.ts';
import { computeParticipants, type Agent } from './compute-participants.ts';
import { isJsonObject } from './decode-mixed-rtc-evidence.ts';
import { mixedRtcRoster } from './mixed-rtc-pair.ts';

export interface MixedRtcReceipts {
    readonly githubToCloudflare: boolean;
    readonly cloudflareToGithub: boolean;
    readonly passed: boolean;
    readonly observations: readonly MixedRtcObservation[];
}

export interface MixedRtcObservation {
    readonly agentId: string;
    readonly route: 'direct' | 'TURN' | 'unknown';
    readonly iceRttMs: number | undefined;
}

export function computeMixedRtcReceipts(
    runId: string,
    rows: readonly JsonValue[],
    samples: readonly JsonValue[]
): MixedRtcReceipts {
    const index = computeParticipants({ runId, rows, roster: mixedRtcRoster });
    const github = index.byId.get(mixedRtcRoster.github[0]);
    const cloudflare = index.byId.get(mixedRtcRoster.cloudflare[0]);
    const observations = samples.flatMap((sample) => decodeObservation(runId, sample, mixedRtcRoster));
    if (!github || !cloudflare || !index.exactRoster || !rows.every(isJsonObject)) {
        return { githubToCloudflare: false, cloudflareToGithub: false, passed: false, observations };
    }
    const githubToCloudflare = computeDelivery(github, cloudflare);
    const cloudflareToGithub = computeDelivery(cloudflare, github);
    const passed = githubToCloudflare && cloudflareToGithub && github.succeeded && cloudflare.succeeded;
    return { githubToCloudflare, cloudflareToGithub, passed, observations };
}

function computeDelivery(sender: Agent, receiver: Agent): boolean {
    const receipt = receiver.positiveControl;
    return sender.sendSucceeded && sender.targetsConsistent && sender.targets.length === 1 &&
        sender.sent.has(receiver.session) &&
        receipt?.actor === sender.client && receipt.peerId === receiver.session &&
        receipt.remotePeerId === sender.session;
}

export function decodeObservation(runId: string, sample: JsonValue, roster: MixedRoster): MixedRtcObservation[] {
    if (
        !isJsonObject(sample) || sample.runId !== runId || sample.selected !== true ||
        typeof sample.agentId !== 'string' ||
        (!roster.github.includes(sample.agentId) && !roster.cloudflare.includes(sample.agentId))
    ) {
        return [];
    }
    const { local, remote, currentRoundTripTime, agentId } = sample;
    const relay = local === 'relay' || remote === 'relay';
    const direct = [local, remote].every((type) => type === 'host' || type === 'prflx' || type === 'srflx');
    const milliseconds = typeof currentRoundTripTime === 'number' ? currentRoundTripTime * 1000 : NaN;
    return [{
        agentId,
        route: relay ? 'TURN' : direct ? 'direct' : 'unknown',
        iceRttMs: Number.isFinite(milliseconds) && milliseconds >= 0 ? milliseconds : undefined
    }];
}
