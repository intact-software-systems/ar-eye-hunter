import type { FlushRtcIceCandidateQueueObservation } from '../flush-rtc-ice-candidate-queue.ts';

import type { QRtcPeerConnection } from '../qrtc-peer-connection.ts';
import { toRtcCandidateApplication } from '../rtc-native-observation-rows.ts';
import type { RtcNativeObservationScope } from '../rtc-native-observation-scope.ts';
import {
    readRtcCandidateFragments,
    readRtcNativeEventError,
    toRtcUnavailable
} from '../rtc-native-observation-values.ts';
import {
    recordRtcNativeObservation,
    type RtcSignalingDiagnostics
} from '../rtc-signaling-diagnostics.ts';

import {
    createRtcNativeBinding,
    toRtcRetiredNativeSnapshot,
    type RtcNativeChannelSnapshotInput
} from '../rtc-native-observation-boundary.ts';
import { captureNativeError, retainNativeError } from './rtc-native-errors.ts';
import { captureChannelSnapshot, capturePeerSnapshot } from './rtc-native-snapshots.ts';
import { RtcNativeTransportListeners } from './rtc-native-transport-listeners.ts';

export abstract class RtcNativePeerObservation {
    abstract readonly input: QRtcPeerConnection.InputDto;
    abstract status: QRtcPeerConnection.Status;
    protected abstract readonly dependencies: QRtcPeerConnection.Dependencies;
    protected nativeObservation: QRtcPeerConnection.NativeBinding | undefined;
    protected nativeObservationBatch: QRtcPeerConnection.NativeObservationBatch | undefined;
    protected nativeOperationOrdinal = 0;
    protected nativeUnavailableReason: RtcSignalingDiagnostics.ErrorUnavailableReason = 'no-native-object';

    private readonly listeners = new RtcNativeTransportListeners(
        (binding, trigger) => this.observeNativeState(binding, trigger),
        (binding, event, source) => this.observeNativeError(binding, event, source)
    );
    beginNativeObservationBatch(): QRtcPeerConnection.NativeObservationBatch {
        const batch: QRtcPeerConnection.NativeObservationBatch = {
            observations: [],
            parent: this.nativeObservationBatch,
            binding: undefined,
            kind: 'synchronous',
            closed: false
        };
        this.nativeObservationBatch = batch;
        return batch;
    }

    endNativeObservationBatch(batch: QRtcPeerConnection.NativeObservationBatch): void {
        if (batch.closed) {
            return;
        }
        batch.closed = true;
        if (this.nativeObservationBatch === batch) {
            this.nativeObservationBatch = batch.parent;
        }
        for (const capture of batch.observations.splice(0)) {
            this.publishNativeObservation(capture.row, batch.parent, capture.binding);
        }
    }

    protected createNativeOperationBatch(): QRtcPeerConnection.NativeObservationBatch {
        return {
            observations: [],
            parent: this.nativeObservationBatch,
            binding: this.nativeObservation,
            kind: 'operation',
            closed: false
        };
    }

    protected captureNativeInvocation<T>(batch: QRtcPeerConnection.NativeObservationBatch, invoke: () => T): T {
        const previous = this.nativeObservationBatch;
        this.nativeObservationBatch = batch;
        try {
            return invoke();
        }
        finally {
            this.nativeObservationBatch = previous;
        }
    }

    getNativeObservationScope(): RtcNativeObservationScope | undefined {
        const capability = this.dependencies.signalingDiagnostics?.nativeObservation;
        return capability?.status === 'available' ? capability.scope : undefined;
    }

    getNativeIdentity(): RtcSignalingDiagnostics.NativeIdentity {
        return this.nativeObservation?.identity ??
            Object.freeze({
                peerConnectionId: toRtcUnavailable(
                    this.getNativeUnavailableReason()
                ),
                channelId: toRtcUnavailable('not-applicable')
            });
    }

    private getNativeUnavailableReason(): RtcSignalingDiagnostics.ErrorUnavailableReason {
        const capability = this.dependencies.signalingDiagnostics?.nativeObservation;
        if (!capability) {
            return 'disabled';
        }
        if (capability.status === 'unavailable') {
            return capability.reason;
        }
        return capability.scope.getActive() ? this.nativeUnavailableReason : 'scope-disposed';
    }

    readNativeSnapshot(): RtcSignalingDiagnostics.NativeSnapshot {
        return this.captureNativeSnapshot(this.nativeObservation);
    }

    readNativeChannelSnapshot(input: RtcNativeChannelSnapshotInput): RtcSignalingDiagnostics.NativeSnapshot {
        return captureChannelSnapshot(input);
    }
    disposeNativeObservations(): void {
        const binding = this.nativeObservation;
        if (binding) {
            this.listeners.detach(binding);
        }
        const batch = this.nativeObservationBatch;
        if (batch) {
            batch.closed = true;
            batch.observations.length = 0;
            this.nativeObservationBatch = batch.parent;
        }
    }

    createChannelObservationBinding(): QRtcPeerConnection.ChannelObservationBinding | undefined {
        return this.listeners.createChannelObservationBinding(this.nativeObservation, this.getNativeObservationScope());
    }

    retainChannelNativeError(
        binding: QRtcPeerConnection.ChannelObservationBinding,
        error: RtcSignalingDiagnostics.NativeError
    ): void {
        if (binding.parent.retired) {
            return;
        }
        binding.parent.errorWindowAttached = true;

        retainNativeError(binding.parent, error);
    }
    recordChannelObservation(
        binding: QRtcPeerConnection.ChannelObservationBinding,
        observation: RtcSignalingDiagnostics.NativeObservation
    ): void {
        this.publishNativeObservation(observation, this.nativeObservationBatch, binding.parent);
    }

    protected startNativeObservation(pc: RTCPeerConnection): void {
        const scope = this.getNativeObservationScope();
        if (!scope) {
            return;
        }
        const admission = scope.allocate('pc');
        if (!admission.admitted) {
            this.nativeUnavailableReason = scope.getActive() ? 'admission-limit' : 'scope-disposed';
            return;
        }
        const binding = createRtcNativeBinding(pc, admission);
        this.nativeObservation = binding;

        this.listeners.attach(binding);
        if (!binding.retired && scope.consumeOrdinary()) {
            const native = this.captureNativeSnapshot(binding);
            if (!binding.retired) {
                this.publishNativeObservation(
                    {
                        ...this.nativeSignalIdentity(),
                        kind: 'native-lifetime',
                        action: 'created',
                        native
                    },
                    this.nativeObservationBatch,
                    binding
                );
            }
        }
    }

    protected observeNativeState(
        binding: QRtcPeerConnection.NativeBinding,
        trigger: RtcSignalingDiagnostics.NativeTrigger,
        nativeBatch: QRtcPeerConnection.NativeObservationBatch | undefined = this.nativeObservationBatch
    ): void {
        const scope = this.getNativeObservationScope();
        if (binding.retired || binding.capturing || !scope?.getActive()) {
            return;
        }
        if (!scope.getOrdinaryAvailable()) {
            scope.consumeOrdinary();
            return;
        }
        this.listeners.bindNativeTransports(binding);
        const native = this.captureNativeSnapshot(binding);
        const state = JSON.stringify(native.state);
        if (binding.retired || state === binding.lastState) {
            return;
        }
        binding.lastState = state;
        if (scope.consumeOrdinary()) {
            this.publishNativeObservation(
                { ...this.nativeSignalIdentity(), kind: 'native-state', trigger, native },
                nativeBatch,
                binding
            );
        }
    }

    private observeNativeError(
        binding: QRtcPeerConnection.NativeBinding,
        event: Event,
        source: RtcSignalingDiagnostics.NativeError['source']
    ): void {
        const error = captureNativeError(binding, this.getNativeObservationScope(), {
            source,
            read: () => readRtcNativeEventError(event)
        });
        if (error) {
            this.retainNativeError(binding, error);
        }
    }

    protected nativeBindingFor(pc: RTCPeerConnection | undefined): QRtcPeerConnection.NativeBinding | undefined {
        return this.nativeObservation?.pc === pc ? this.nativeObservation : undefined;
    }

    protected observeDescriptionRejection(
        binding: QRtcPeerConnection.NativeBinding,
        read: () => RtcSignalingDiagnostics.NativeErrorFacts,
        nativeBatch: QRtcPeerConnection.NativeObservationBatch
    ): void {
        const error = captureNativeError(binding, this.getNativeObservationScope(), {
            source: 'description-rejection',
            read
        });
        if (error) {
            this.retainNativeError(binding, error, nativeBatch);
        }
    }

    private retainNativeError(
        binding: QRtcPeerConnection.NativeBinding,
        error: RtcSignalingDiagnostics.NativeError,
        nativeBatch: QRtcPeerConnection.NativeObservationBatch | undefined = this.nativeObservationBatch
    ): void {
        const first = retainNativeError(binding, error);
        if (first && this.getNativeObservationScope()?.consumeOrdinary()) {
            const native = this.captureNativeSnapshot(binding);
            if (!binding.retired) {
                this.publishNativeObservation(
                    {
                        ...this.nativeSignalIdentity(),
                        kind: 'native-first-error',
                        first,
                        error,
                        native
                    },
                    nativeBatch,
                    binding
                );
            }
        }
    }

    private captureNativeSnapshot(
        binding: QRtcPeerConnection.NativeBinding | undefined
    ): RtcSignalingDiagnostics.NativeSnapshot {
        return capturePeerSnapshot(this.getNativeObservationScope(), {
            identity: binding?.identity ?? this.getNativeIdentity(),
            unavailableReason: this.getNativeUnavailableReason()
        }, binding);
    }
    protected captureNativeRetirement(
        binding: QRtcPeerConnection.NativeBinding | undefined,
        retirement: RtcSignalingDiagnostics.Retirement
    ): RtcSignalingDiagnostics.NativeObservation | undefined {
        if (!binding || binding.retired) {
            return undefined;
        }
        const captured = this.captureNativeSnapshot(binding);
        if (binding.retired) {
            return undefined;
        }
        binding.retired = true;
        const native = toRtcRetiredNativeSnapshot(captured);
        this.listeners.detach(binding);
        return this.getNativeObservationScope()?.consumeTerminal(binding.admission, 'final')
            ? Object.freeze({
                ...this.nativeSignalIdentity(),
                kind: 'native-lifetime',
                action: 'retiring',
                retirement,
                native
            })
            : undefined;
    }

    private nativeSignalIdentity(): RtcSignalingDiagnostics.SignalIdentity {
        return {
            localSessionId: this.input.sessionId,
            peerSessionId: this.input.peerSessionId,
            signalType: undefined,
            offerId: undefined
        };
    }

    protected publishNativeObservation(
        observation: RtcSignalingDiagnostics.NativeObservation,
        batch: QRtcPeerConnection.NativeObservationBatch | undefined,
        binding: QRtcPeerConnection.NativeBinding
    ): void {
        const belongs = batch?.kind === 'synchronous' ||
            (binding === batch?.binding &&
                !(observation.kind === 'native-lifetime' && observation.action === 'retiring'));
        if (batch && !batch.closed && belongs) {
            batch.observations.push(Object.freeze({ binding, row: Object.freeze(observation) }));
        }
        else if (batch?.parent) {
            this.publishNativeObservation(observation, batch.parent, binding);
        }
        else {
            recordRtcNativeObservation(this.dependencies.signalingDiagnostics, Object.freeze(observation));
        }
    }

    protected observeCandidateApplication(
        operation: QRtcPeerConnection.CandidateOperation,
        observation: FlushRtcIceCandidateQueueObservation
    ): void {
        const scope = this.getNativeObservationScope();
        if (scope?.getActive() && observation.stage === 'rejected') {
            this.retainNativeError(
                operation.binding,
                Object.freeze({
                    ...observation.error,
                    source: 'candidate-rejection',
                    identity: operation.binding.identity,
                    nativeSequence: scope.nextSequence()
                }),
                operation.nativeBatch
            );
        }
        if (!scope?.consumeOrdinary()) {
            return;
        }
        const fragments = readRtcCandidateFragments(observation.candidate, {
            ice: operation.binding.ice,
            reason: operation.binding.transportReason
        });
        const candidate = toRtcCandidateApplication({
            operation,
            observation,
            fragments,
            currentPeerConnection: this.status.pc === operation.binding.pc,
            nativeSequence: scope.nextSequence(),
            capture: scope.getCaptureStatus()
        });
        this.publishNativeObservation(
            {
                ...this.nativeSignalIdentity(),
                signalType: 'IceCandidate',
                kind: 'native-candidate-application',
                candidate
            },
            operation.nativeBatch,
            operation.binding
        );
    }
}
