import type { QRtcPeerConnection } from '../qrtc-peer-connection.ts';
import type { RtcNativeObservationScope } from '../rtc-native-observation-scope.ts';
import { readRtcTypedErrorUnavailableReason, toRtcNativeErrorIsTyped } from '../rtc-native-observation-values.ts';
import type { RtcSignalingDiagnostics } from '../rtc-signaling-diagnostics.ts';
export function captureNativeErrorFacts(
    binding: QRtcPeerConnection.NativeBinding,
    read: () => RtcSignalingDiagnostics.NativeErrorFacts
): RtcSignalingDiagnostics.NativeErrorFacts {
    const previousErrorCapture = binding.errorCapturing;
    binding.errorCapturing = true;
    try {
        return read();
    }
    finally {
        binding.errorCapturing = previousErrorCapture;
    }
}
export function retainNativeError(
    binding: QRtcPeerConnection.NativeBinding,
    error: RtcSignalingDiagnostics.NativeError
): 'observed' | 'typed' | 'both' | undefined {
    if (binding.retired) {
        return;
    }
    const first = !binding.firstError;
    const typed = !binding.firstTypedError && toRtcNativeErrorIsTyped(error);
    binding.firstError ??= error;
    binding.typedReadUnavailableReason = readRtcTypedErrorUnavailableReason(
        error,
        binding.typedReadUnavailableReason
    );
    if (typed) {
        binding.firstTypedError = error;
    }

    return first && typed ? 'both' : first ? 'observed' : typed ? 'typed' : undefined;
}

interface ErrorCapture {
    readonly source: RtcSignalingDiagnostics.NativeError['source'];
    readonly read: () => RtcSignalingDiagnostics.NativeErrorFacts;
}
export function captureNativeError(
    binding: QRtcPeerConnection.NativeBinding,
    scope: RtcNativeObservationScope | undefined,
    input: ErrorCapture
): RtcSignalingDiagnostics.NativeError | undefined {
    if (binding.retired || !scope?.getActive() || (binding.firstError && binding.firstTypedError)) {
        return;
    }
    return Object.freeze({
        ...captureNativeErrorFacts(binding, input.read),
        source: input.source,
        identity: binding.identity,
        nativeSequence: scope.nextSequence()
    });
}
