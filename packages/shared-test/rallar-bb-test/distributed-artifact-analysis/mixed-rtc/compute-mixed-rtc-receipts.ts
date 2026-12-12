import type { JsonComparisonObject, JsonValue } from '../../../json-compare/compare-json-values.ts';

import type { MixedRoster } from './compute-mixed-fleet.ts';
import { mixedRtcRoster, validateMixedRtcRunId } from './mixed-rtc-pair.ts';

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

interface Participant {
    readonly clientId: string;
    readonly sentTo: string | undefined;
    readonly receipt: Receipt | undefined;
    readonly succeeded: boolean;
}

export interface Receipt {
    readonly peerId: string;
    readonly remotePeerId: string;
    readonly actor: string;
}

export function computeMixedRtcReceipts(
    runId: string,
    rows: readonly JsonValue[],
    samples: readonly JsonValue[]
): MixedRtcReceipts {
    const github = decodeParticipant(runId, mixedRtcRoster.github[0], rows);
    const cloudflare = decodeParticipant(runId, mixedRtcRoster.cloudflare[0], rows);
    const observations = samples.flatMap((sample) => decodeObservation(runId, sample, mixedRtcRoster));
    if (
        !github || !cloudflare || github.clientId === cloudflare.clientId ||
        validateMixedRtcRunId(runId).length || !rows.every(isJsonObject)
    ) {
        return { githubToCloudflare: false, cloudflareToGithub: false, passed: false, observations };
    }
    const githubToCloudflare = computeDelivery(github, cloudflare);
    const cloudflareToGithub = computeDelivery(cloudflare, github);
    const passed = githubToCloudflare && cloudflareToGithub && github.succeeded && cloudflare.succeeded;
    return { githubToCloudflare, cloudflareToGithub, passed, observations };
}

function computeDelivery(sender: Participant, receiver: Participant): boolean {
    const receipt = receiver.receipt;
    if (!receipt || receipt.actor !== sender.clientId || receipt.peerId !== sender.sentTo) {
        return false;
    }
    const senderPeer = sender.receipt?.peerId ?? receiver.sentTo;
    return receipt.remotePeerId === senderPeer && receipt.peerId !== senderPeer;
}

interface MixedStart {
    readonly results: readonly JsonComparisonObject[];
    readonly succeeded: boolean;
}
export function decodeMixedStart(runId: string, agentId: string, rows: readonly JsonValue[]): MixedStart | undefined {
    const commandId = 'distributed-dist-' + runId + '-start-' + agentId + '-rtc-absence-wait-recipe';
    const starts = rows.filter(isJsonObject).filter((row) => row.commandId === commandId);
    const start = starts[0];
    if (starts.length !== 1 || start.agentId !== agentId || start.replayed !== false) {
        return undefined;
    }
    const full = start.fullResult;
    if (
        !isJsonObject(full) || full.commandId !== commandId || !isJsonObject(full.value) ||
        !Array.isArray(full.value.results)
    ) {
        return undefined;
    }
    const results = full.value.results.filter(isJsonObject);
    return {
        results,
        succeeded: start.ok === true && start.status === 'SUCCESS' && full.ok === true &&
            results.length === full.value.results.length && results.every((result) => result.ok === true)
    };
}

function decodeParticipant(runId: string, agentId: string, rows: readonly JsonValue[]): Participant | undefined {
    const start = decodeMixedStart(runId, agentId, rows);
    if (!start) {
        return undefined;
    }
    const { results, succeeded } = start;
    const connection = decodeCommand(results, 'rtc-absence-connect');
    const send = decodeCommand(results, 'rtc-absence-send-control');
    const wait = decodeCommand(results, 'rtc-absence-positive-control');
    if (
        !connection || connection.roomId !== runId || typeof connection.clientId !== 'string' ||
        !connection.clientId.trim()
    ) {
        return undefined;
    }
    return {
        clientId: connection.clientId,
        sentTo: decodeSentPeer(send, connection.clientId),
        receipt: decodeReceipt(runId, wait?.event),
        succeeded
    };
}

export function decodeReceipt(runId: string, event: JsonValue | undefined): Receipt | undefined {
    if (!isJsonObject(event) || !isJsonObject(event.payload)) {
        return undefined;
    }
    const { peerId, remotePeerId, data, roomId } = event.payload;
    if (typeof peerId !== 'string' || !peerId.trim() || typeof remotePeerId !== 'string' || !remotePeerId.trim()) {
        return undefined;
    }
    const received = event.kind === 'message' && event.connection === 'absenceRtc' && event.transport === 'realtime' &&
        event.topic === 'rallar.browser.realtime.message' && roomId === runId && isJsonObject(data) &&
        data.topic === 'black-box.absence.control' && data.marker === 'same-room-positive-control';
    return received && typeof data.actor === 'string' ? { peerId, remotePeerId, actor: data.actor } : undefined;
}

export function decodeCommand(
    results: readonly JsonComparisonObject[],
    commandId: string
): JsonComparisonObject | undefined {
    const matches = results.filter((result) => result.commandId === commandId);
    const command = matches[0];
    return matches.length === 1 && command.ok === true && isJsonObject(command.value) ? command.value : undefined;
}

function decodeSentPeer(send: JsonComparisonObject | undefined, clientId: string): string | undefined {
    if (!send || send.actor !== clientId || !Array.isArray(send.results) || send.results.length !== 1) {
        return undefined;
    }
    const target = send.results[0];
    return isJsonObject(target) && isJsonObject(target.result) && target.result.status === 'sent' &&
            typeof target.peerId === 'string'
        ? target.peerId
        : undefined;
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

export function isJsonObject(value: JsonValue | undefined): value is JsonComparisonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
