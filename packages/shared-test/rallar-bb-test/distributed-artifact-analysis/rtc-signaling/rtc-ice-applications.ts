import { isApiJsonObject } from '../../../../shared/api/api-json-value.ts';
import type { RtcSignalingDiagnostics } from '../../../../shared/webrtc/rtc-signaling-diagnostics.ts';
import { isNonnegativeInteger } from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { isOneOf } from '../artifact-json-value-guards.ts';
import type { Negotiation, RtcSignalingTrace } from './compute-rtc-signaling-trace.ts';
import type { BrowserSample, SignalTransport } from './decode-browser-sample.ts';
import type { Message } from './join-rtc-api-timing.ts';
import type { EndpointGenerations } from './receiver/endpoint-generations.ts';
import { answerDescription, nativeLifetimeKey } from './rtc-answer-timing.ts';

interface IceCandidateEvidence {
    readonly sender: string;
    readonly recipient: string;
    readonly generation: number;
    readonly key: string;
    readonly message: Message;
}

interface ApplicationStage extends
    Pick<
        RtcSignalingDiagnostics.CandidateApplication,
        | 'operationOrdinal'
        | 'applicationOrdinal'
        | 'source'
        | 'stage'
        | 'currentPeerConnection'
        | 'dataIceFragmentComparison'
    > {
    readonly atEpochMs: number;
}

interface Endpoint {
    readonly iceConnectedAtEpochMs: number | null;
    readonly dtlsConnectedAtEpochMs: number | null;
    readonly localGeneration: number;
    readonly remoteGeneration: number;
    readonly receiptsAtEpochMs: readonly number[];
    readonly applications: readonly ApplicationStage[];
}

export interface IceApplications {
    readonly negotiationIndex: number;
    readonly offerer: Endpoint | null;
    readonly answerer: Endpoint | null;
}

// Receipts follow the remote sender generation. Native operations follow the local
// connection across renegotiations. Neither stream identifies the other’s candidate.
export class RtcIceApplications {
    readonly candidates = new Map<string, IceCandidateEvidence>();
    private readonly ice = new Map<string, number>();
    private readonly dtls = new Map<string, number>();
    private readonly applications = new Map<string, ApplicationStage[]>();
    private readonly receipts = new Map<string, number[]>();

    recordNative(sample: BrowserSample): void {
        if (sample.data.kind === 'native-candidate-application' && sample.data.signalType === 'IceCandidate') {
            this.recordApplication(sample);
        }
        else if (sample.data.kind === 'native-state') {
            this.recordState(sample);
        }
    }

    recordTransport(source: string, target: string, transport: SignalTransport): void {
        const { key, observation, generation } = transport;
        if (observation.stage === 'receipt') {
            const receiptKey = JSON.stringify([source, target, generation]);
            const receipts = this.receipts.get(receiptKey) ?? [];
            receipts.push(observation.atEpochMs);
            this.receipts.set(receiptKey, receipts);
        }
        const identity = JSON.stringify([source, target, generation, key]);
        const candidate: IceCandidateEvidence = this.candidates.get(identity) ?? {
            sender: source,
            recipient: target,
            generation,
            key,
            message: { transport: [], server: [] }
        };
        candidate.message.transport.push(observation);
        this.candidates.set(identity, candidate);
    }

    private recordState(sample: BrowserSample): void {
        const { native } = sample.data;
        if (!isApiJsonObject(native) || !isApiJsonObject(native.state)) {
            return;
        }
        const key = nativeLifetimeKey(sample, native.identity);
        if (!key) {
            return;
        }
        const { iceConnectionState, dtlsState } = native.state;
        const { atEpochMs } = sample;
        if (
            isApiJsonObject(iceConnectionState) && iceConnectionState.status === 'observed' &&
            (iceConnectionState.value === 'connected' || iceConnectionState.value === 'completed')
        ) {
            this.ice.set(key, Math.min(this.ice.get(key) ?? atEpochMs, atEpochMs));
        }
        if (isApiJsonObject(dtlsState) && dtlsState.status === 'observed' && dtlsState.value === 'connected') {
            this.dtls.set(key, Math.min(this.dtls.get(key) ?? atEpochMs, atEpochMs));
        }
    }

    private recordApplication(sample: BrowserSample): void {
        const { data, atEpochMs } = sample;
        if (!isApiJsonObject(data.candidate)) {
            return;
        }
        const {
            operationOrdinal,
            applicationOrdinal,
            source,
            stage,
            currentPeerConnection,
            dataIceFragmentComparison,
            identity
        } = data.candidate;
        const key = nativeLifetimeKey(sample, identity);
        if (
            !key || !isNonnegativeInteger(operationOrdinal) || !isNonnegativeInteger(applicationOrdinal) ||
            !isOneOf(source, ['direct', 'queue-drain'] as const) ||
            !isOneOf(stage, ['submitted', 'returned', 'rejected'] as const) ||
            !isOneOf(dataIceFragmentComparison, ['equal', 'different', 'unknown'] as const) ||
            typeof currentPeerConnection !== 'boolean'
        ) {
            return;
        }
        const applications = this.applications.get(key) ?? [];
        applications.push({
            atEpochMs,
            operationOrdinal,
            applicationOrdinal,
            source,
            stage,
            currentPeerConnection,
            dataIceFragmentComparison
        });
        this.applications.set(key, applications);
    }

    trace(
        generations: readonly EndpointGenerations[],
        sessions: readonly Negotiation[],
        negotiations: RtcSignalingTrace['negotiations']
    ): IceApplications[] {
        return generations.map(({ negotiationIndex, offerGeneration, answerGeneration }) => {
            const { descriptions } = sessions[negotiationIndex];
            const { answerTiming } = negotiations[negotiationIndex];
            return {
                negotiationIndex,
                offerer: answerTiming?.offerer
                    ? this.endpoint(descriptions, 'Answer', offerGeneration, answerGeneration)
                    : null,
                answerer: answerTiming?.answerer
                    ? this.endpoint(descriptions, 'Offer', answerGeneration, offerGeneration)
                    : null
            };
        });
    }

    private endpoint(
        descriptions: readonly BrowserSample[],
        signalType: 'Offer' | 'Answer',
        localGeneration: number | null,
        remoteGeneration: number | null
    ): Endpoint | null {
        const description = answerDescription(descriptions, signalType);
        const nativeKey = description && nativeLifetimeKey(description, description.data.nativeIdentity);
        if (!description || !nativeKey || localGeneration === null || remoteGeneration === null) {
            return null;
        }
        const { localSessionId, peerSessionId } = description.data;
        const receiptKey = JSON.stringify([peerSessionId, localSessionId, remoteGeneration]);
        return {
            localGeneration,
            remoteGeneration,
            iceConnectedAtEpochMs: this.ice.get(nativeKey) ?? null,
            dtlsConnectedAtEpochMs: this.dtls.get(nativeKey) ?? null,
            receiptsAtEpochMs: (this.receipts.get(receiptKey) ?? []).sort((a, b) => a - b),
            applications: (this.applications.get(nativeKey) ?? []).sort((a, b) => a.atEpochMs - b.atEpochMs)
        };
    }
}
