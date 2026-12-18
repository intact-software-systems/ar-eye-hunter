import type { QRtcPeerConnection } from '../qrtc-peer-connection.ts';
import { attachRtcNativeListener, detachRtcNativeListeners } from '../rtc-native-observation-boundary.ts';
import type { RtcNativeObservationScope } from '../rtc-native-observation-scope.ts';
import { readRtcTransportAttachmentGap, readRtcTransportChain } from '../rtc-native-observation-values.ts';
import type { RtcSignalingDiagnostics } from '../rtc-signaling-diagnostics.ts';

export class RtcNativeTransportListeners {
    private readonly observeNativeState: (
        binding: QRtcPeerConnection.NativeBinding,
        trigger: RtcSignalingDiagnostics.NativeTrigger
    ) => void;
    private readonly observeNativeError: (
        binding: QRtcPeerConnection.NativeBinding,
        event: Event,
        source: RtcSignalingDiagnostics.NativeError['source']
    ) => void;
    constructor(
        observeState: RtcNativeTransportListeners['observeNativeState'],
        observeError: RtcNativeTransportListeners['observeNativeError']
    ) {
        this.observeNativeState = observeState;
        this.observeNativeError = observeError;
    }
    attach(binding: QRtcPeerConnection.NativeBinding): void {
        const { pc } = binding;
        for (
            const [event, trigger] of [
                ['iceconnectionstatechange', 'ice-connection'],
                ['icegatheringstatechange', 'ice-gathering'],
                ['signalingstatechange', 'signaling'],
                ['connectionstatechange', 'connection']
            ] as const
        ) {
            this.attachNativeListener(binding, pc, {
                event,
                listener: () => this.observeNativeState(binding, trigger),
                transport: false
            });
        }
        this.attachNativeListener(binding, pc, {
            event: 'icecandidateerror',
            listener: (event) => this.observeNativeError(binding, event, 'ice-candidate-error'),
            transport: false
        });
        this.bindNativeTransports(binding);
    }
    private attachNativeListener(
        binding: QRtcPeerConnection.NativeBinding,
        target: EventTarget,
        input: QRtcPeerConnection.NativeListenerInput
    ): void {
        if (binding.retired) {
            return;
        }
        const listener = { target, event: input.event, listener: input.listener };
        const attached = attachRtcNativeListener(listener);
        if (binding.retired) {
            detachRtcNativeListeners([listener]);
            return;
        }
        if (attached) {
            (input.transport ? binding.transportDetach : binding.detach).push(listener);
            binding.errorWindowAttached ||= input.event === 'error' || input.event === 'icecandidateerror';
        }
        else {
            binding.listenerCoverage = 'partial';
        }
    }

    bindNativeTransports(binding: QRtcPeerConnection.NativeBinding): void {
        if (binding.retired || binding.capturing) {
            return;
        }
        binding.capturing = true;
        try {
            const chain = readRtcTransportChain(binding.pc);
            if (binding.retired) {
                return;
            }
            binding.transportReason = chain.reason;
            if (chain.sctp === binding.sctp && chain.dtls === binding.dtls && chain.ice === binding.ice) {
                return;
            }
            detachRtcNativeListeners(binding.transportDetach.splice(0));
            if (binding.retired) {
                return;
            }
            binding.sctp = chain.sctp;
            binding.dtls = chain.dtls;
            binding.ice = chain.ice;
            binding.transportOrdinal++;
            binding.attachmentGap ||= readRtcTransportAttachmentGap(chain);
            for (
                const [target, trigger] of [[chain.sctp, 'sctp'], [chain.dtls, 'dtls'], [
                    chain.ice,
                    'ice-transport'
                ]] as const
            ) {
                if (target) {
                    this.attachNativeListener(binding, target, {
                        event: 'statechange',
                        listener: () => this.observeNativeState(binding, trigger),
                        transport: true
                    });
                }
            }
            if (chain.dtls) {
                this.attachNativeListener(binding, chain.dtls, {
                    event: 'error',
                    listener: (event) => this.observeNativeError(binding, event, 'dtls-error'),
                    transport: true
                });
            }
        }
        finally {
            binding.capturing = false;
        }
    }

    detach(binding: QRtcPeerConnection.NativeBinding): void {
        binding.retired = true;
        detachRtcNativeListeners([...binding.detach.splice(0), ...binding.transportDetach.splice(0)]);
    }
    createChannelObservationBinding(
        parent: QRtcPeerConnection.NativeBinding | undefined,
        scope: RtcNativeObservationScope | undefined
    ): QRtcPeerConnection.ChannelObservationBinding | undefined {
        if (!parent || parent.retired || !scope || !parent.admission.admitted) {
            return undefined;
        }
        this.bindNativeTransports(parent);
        if (parent.retired) {
            return undefined;
        }
        const admission = scope.allocate('channel');
        if (!admission.admitted) {
            return undefined;
        }
        return Object.freeze({
            parent,
            admission,
            identity: Object.freeze({ peerConnectionId: parent.identity.peerConnectionId, channelId: admission.id })
        });
    }
}
