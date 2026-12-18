import type { QRtcPeerConnection } from '../qrtc-peer-connection.ts';
import {
    readRtcNativeChannelSnapshot,
    readRtcNativeSnapshot,
    toRtcUnavailableNativeState,
    type RtcNativeChannelSnapshotInput
} from '../rtc-native-observation-boundary.ts';
import type { RtcNativeObservationScope } from '../rtc-native-observation-scope.ts';
import { toRtcUnavailable } from '../rtc-native-observation-values.ts';
import type { RtcSignalingDiagnostics } from '../rtc-signaling-diagnostics.ts';

export function captureChannelSnapshot(input: RtcNativeChannelSnapshotInput): RtcSignalingDiagnostics.NativeSnapshot {
    const parent = input.observation.binding.parent;
    const previousCapture = parent.capturing;
    if (previousCapture || parent.retired) {
        return readRtcNativeChannelSnapshot({ ...input, readFailed: true });
    }
    parent.capturing = true;
    try {
        const snapshot = readRtcNativeChannelSnapshot(input);
        return parent.retired
            ? Object.freeze({ ...snapshot, state: toRtcUnavailableNativeState('read-failed') })
            : snapshot;
    }
    finally {
        parent.capturing = previousCapture;
    }
}

export function capturePeerSnapshot(
    scope: RtcNativeObservationScope | undefined,
    context: SnapshotContext,
    binding: QRtcPeerConnection.NativeBinding | undefined
): RtcSignalingDiagnostics.NativeSnapshot {
    const { identity, unavailableReason } = context;
    const input = {
        binding,
        unavailableReason: unavailableReason,
        identity: identity,
        nativeSequence: scope?.nextSequence() ?? 0,
        capture: scope?.getCaptureStatus() ??
            Object.freeze({
                scopeId: toRtcUnavailable(unavailableReason),
                scope: 'unavailable' as const,
                ordinaryRowsSuppressed: false,
                admissionLimited: false,
                payloadLimited: false
            }),
        readFailed: binding?.capturing ?? false
    };
    if (!binding || input.readFailed) {
        return readRtcNativeSnapshot(input);
    }
    binding.capturing = true;
    try {
        const native = readRtcNativeSnapshot(input);
        return binding.retired
            ? Object.freeze({ ...native, state: toRtcUnavailableNativeState('read-failed') })
            : native;
    }
    finally {
        binding.capturing = false;
    }
}

interface SnapshotContext {
    readonly identity: RtcSignalingDiagnostics.NativeIdentity;
    readonly unavailableReason: RtcSignalingDiagnostics.ErrorUnavailableReason;
}
