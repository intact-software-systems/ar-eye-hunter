import {
    RTC_NATIVE_SIGNAL_DISPOSITIONS,
    RTC_SERVICE_SIGNAL_DISPOSITIONS
} from '../../../../../shared/webrtc/rtc-signaling-diagnostics.ts';
import type { JsonComparisonObject, JsonValue } from '../../../../json-compare/compare-json-values.ts';
import { isIdentity } from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';

import { isJsonObject } from '../decode-mixed-rtc-evidence.ts';

import type { NegotiationSample } from './decode-negotiation-histories.ts';

interface SignalingObservation {
    readonly stage: string;
    readonly peer: string;
    readonly connectionId: string | undefined;
    readonly offerId: string | undefined;
}

function observed(field: JsonValue | undefined): string | undefined {
    return isJsonObject(field) && field.status === 'observed' && isIdentity(field.value) ? field.value : undefined;
}

function stateStage(trigger: JsonValue | undefined, state: JsonValue | undefined): string | undefined {
    if (!isJsonObject(state)) {
        return undefined;
    }
    if (trigger === 'signaling') {
        const signal = observed(state.signalingState);
        if (signal && ['have-local-offer', 'have-remote-offer', 'stable', 'closed'].includes(signal)) {
            return signal;
        }
    }
    if (trigger === 'ice-connection') {
        const ice = observed(state.iceConnectionState);
        if (ice && ['new', 'checking', 'connected', 'completed', 'disconnected', 'failed', 'closed'].includes(ice)) {
            return 'ice-' + ice;
        }
    }
    return undefined;
}

function nativeStage(data: JsonComparisonObject): string | undefined {
    const { kind, native, action, error } = data;
    if (!isJsonObject(native)) {
        return undefined;
    }
    if (kind === 'native-state') {
        return stateStage(data.trigger, native.state);
    }
    if (
        kind === 'native-lifetime' && isJsonObject(native.identity) && !observed(native.identity.channelId) &&
        (action === 'created' || action === 'retiring')
    ) {
        return 'native-' + action;
    }
    if (kind === 'native-first-error' && isJsonObject(error)) {
        const source = error.source;
        if (
            isIdentity(source) &&
            ['ice-candidate-error', 'channel-error', 'dtls-error', 'candidate-rejection', 'description-rejection']
                .includes(source)
        ) {
            return source;
        }
    }
    return undefined;
}

function signalStage(data: JsonComparisonObject): string | undefined {
    const { kind, signalType, disposition } = data;
    if (kind !== 'service-signal-route' && kind !== 'native-signal-decision') {
        return nativeStage(data);
    }
    if (signalType !== 'Offer' && signalType !== 'Answer' && signalType !== 'IceCandidate') {
        return undefined;
    }
    const allowed = kind === 'service-signal-route' ? RTC_SERVICE_SIGNAL_DISPOSITIONS : RTC_NATIVE_SIGNAL_DISPOSITIONS;
    return allowed.some((stage) => stage === disposition) ? signalType + ':' + disposition : undefined;
}

export function decodeSignalingObservation(
    sample: NegotiationSample,
    session: string
): SignalingObservation | undefined {
    const { event, payload: { data } } = sample;
    if (
        event.kind !== 'diagnostic' || event.topic !== 'rallar.browser.rtc.signaling_diagnostics' ||
        !isJsonObject(data) || data.localSessionId !== session || !isIdentity(data.peerSessionId)
    ) {
        return undefined;
    }
    const stage = signalStage(data);
    if (!stage) {
        return undefined;
    }
    const identity = isJsonObject(data.native) ? data.native.identity : data.nativeIdentity;
    const connectionId = isJsonObject(identity) ? observed(identity.peerConnectionId) : undefined;
    const offerId = isIdentity(data.offerId) ? data.offerId : undefined;
    return { stage, connectionId, offerId, peer: data.peerSessionId };
}
