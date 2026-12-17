import type { FlushRtcIceCandidateQueueObservation } from './flush-rtc-ice-candidate-queue.ts';
import type { QRtcDataChannel } from './qrtc-data-channel.ts';
import type { QRtcPeerConnection } from './qrtc-peer-connection.ts';
import type { QRtcSignal, QRtcSignalingType } from './qrtc-signaling-contracts.ts';
import { toRtcCandidateApplication } from './rtc-native-observation-rows.ts';
import type { RtcNativeObservationScope } from './rtc-native-observation-scope.ts';
import {
    readRtcCandidateFragments,
    readRtcNativeErrorFacts,
    readRtcNativeEventError,
    readRtcNativeState,
    readRtcTransportAttachmentGap,
    readRtcTransportChain,
    readRtcTypedErrorUnavailableReason,
    toRtcErrorReadout,
    toRtcNativeErrorIsTyped,
    toRtcUnavailable
} from './rtc-native-observation-values.ts';
import {
    recordRtcNativeObservation,
    recordRtcSignalingObservation,
    type RtcSignalingDiagnostics
} from './rtc-signaling-diagnostics.ts';

export interface RtcNativeListener {
    readonly target: EventTarget;
    readonly event: string;
    readonly listener: EventListener;
}

export interface RtcNativeSnapshotInput {
    readonly binding: QRtcPeerConnection.NativeBinding | undefined;
    readonly unavailableReason: RtcSignalingDiagnostics.ErrorUnavailableReason;
    readonly identity: RtcSignalingDiagnostics.NativeIdentity;
    readonly capture: RtcSignalingDiagnostics.CaptureStatus;
    readonly nativeSequence: number;
    readonly readFailed: boolean;
}

export function attachRtcNativeListener(listener: RtcNativeListener): boolean {
    try {
        listener.target.addEventListener(listener.event, listener.listener);
        return true;
    }
    catch {
        return false;
    }
}

export function detachRtcNativeListeners(listeners: readonly RtcNativeListener[]): void {
    for (const listener of listeners) {
        try {
            listener.target.removeEventListener(listener.event, listener.listener);
        }
        catch { /* A failed observer detach cannot replace native cleanup. */ }
    }
}

export function createRtcNativeBinding(
    pc: RTCPeerConnection,
    admission: RtcNativeObservationScope.Admission
): QRtcPeerConnection.NativeBinding {
    return {
        pc,
        admission,
        identity: Object.freeze({ peerConnectionId: admission.id, channelId: toRtcUnavailable('not-applicable') }),
        detach: [],
        transportDetach: [],
        sctp: undefined,
        dtls: undefined,
        ice: undefined,
        transportOrdinal: 0,
        attachmentGap: false,
        listenerCoverage: 'attached',
        transportReason: 'absent',
        firstError: undefined,
        firstTypedError: undefined,
        typedReadUnavailableReason: undefined,
        lastState: '',
        retired: false,
        capturing: false,
        errorCapturing: false,
        errorWindowAttached: false
    };
}

export function readRtcNativeSnapshot(input: RtcNativeSnapshotInput): RtcSignalingDiagnostics.NativeSnapshot {
    const binding = input.binding;
    const coverage: RtcSignalingDiagnostics.ErrorCoverage = binding?.errorWindowAttached
        ? Object.freeze({
            kind: 'listener-window',
            window: binding.retired ? 'ended-at-retirement' : 'active',
            attachment: binding.listenerCoverage === 'attached' ? 'attached' : 'partial',
            attachmentGap: binding.attachmentGap
        })
        : Object.freeze({
            kind: 'unavailable',
            reason: binding ? 'read-failed' : input.unavailableReason
        });
    const firstError = binding?.errorCapturing && !binding.firstError
        ? Object.freeze({ status: 'unavailable', reason: 'read-failed', coverage })
        : toRtcErrorReadout(binding?.firstError, coverage);
    const typedReason = binding?.errorCapturing ? 'read-failed' : binding?.typedReadUnavailableReason;
    const firstTypedError = !binding?.firstTypedError && typedReason
        ? Object.freeze({ status: 'unavailable', reason: typedReason, coverage })
        : toRtcErrorReadout(binding?.firstTypedError, coverage);
    return Object.freeze({
        identity: input.identity,
        nativeSequence: input.nativeSequence,
        capture: input.capture,
        state: input.readFailed ? toRtcUnavailableNativeState('read-failed') : !binding
            ? toRtcUnavailableNativeState(input.unavailableReason)
            : readRtcNativeState({
                pc: binding?.pc,
                channel: undefined,
                sctp: binding?.sctp,
                dtls: binding?.dtls,
                ice: binding?.ice,
                transportObjectOrdinal: binding?.transportOrdinal
                    ? { status: 'observed', value: binding.transportOrdinal }
                    : toRtcUnavailable('absent'),
                transportUnavailableReason: binding?.transportReason,
                listenerCoverage: binding?.listenerCoverage ?? 'unavailable',
                attachmentGap: binding?.attachmentGap ?? false
            }),
        firstError,
        firstTypedError
    });
}

export function toRtcUnavailableNativeState(
    reason: RtcSignalingDiagnostics.ReadoutUnavailableReason
): RtcSignalingDiagnostics.NativeState {
    const unavailable = toRtcUnavailable(reason);
    return Object.freeze({
        connectionState: unavailable,
        iceConnectionState: unavailable,
        iceGatheringState: unavailable,
        signalingState: unavailable,
        iceTransportState: unavailable,
        dtlsState: unavailable,
        sctpState: unavailable,
        channelState: unavailable,
        transportObjectOrdinal: unavailable,
        transportBinding: 'unavailable',
        listenerCoverage: 'unavailable',
        attachmentGap: reason === 'read-failed'
    });
}

export function toRtcRetiredNativeSnapshot(
    native: RtcSignalingDiagnostics.NativeSnapshot
): RtcSignalingDiagnostics.NativeSnapshot {
    return Object.freeze({
        ...native,
        firstError: toRtcEndedErrorReadout(native.firstError),
        firstTypedError: toRtcEndedErrorReadout(native.firstTypedError)
    });
}

function toRtcEndedErrorReadout(error: RtcSignalingDiagnostics.ErrorReadout): RtcSignalingDiagnostics.ErrorReadout {
    return error.coverage.kind === 'listener-window'
        ? Object.freeze({ ...error, coverage: Object.freeze({ ...error.coverage, window: 'ended-at-retirement' }) })
        : error;
}

export interface RtcNativeChannelSnapshotInput {
    readonly observation: QRtcDataChannel.NativeObservation;
    readonly capture: RtcSignalingDiagnostics.CaptureStatus;
    readonly nativeSequence: number;
    readonly readFailed: boolean;
}

export function readRtcNativeChannelSnapshot(
    input: RtcNativeChannelSnapshotInput
): RtcSignalingDiagnostics.NativeSnapshot {
    const observation = input.observation;
    const parent = observation.binding.parent;
    const coverage: RtcSignalingDiagnostics.ErrorCoverage = Object.freeze({
        kind: 'listener-window',
        window: observation.retired ? 'ended-at-retirement' : 'active',
        attachment: 'attached',
        attachmentGap: false
    });
    const firstError = observation.errorCapturing && !observation.firstError
        ? Object.freeze({ status: 'unavailable' as const, reason: 'read-failed' as const, coverage })
        : toRtcErrorReadout(observation.firstError, coverage);
    const typedReason = observation.errorCapturing ? 'read-failed' : observation.typedReadUnavailableReason;
    const firstTypedError = !observation.firstTypedError && typedReason
        ? Object.freeze({ status: 'unavailable' as const, reason: typedReason, coverage })
        : !observation.firstTypedError && typeof RTCError === 'undefined'
        ? Object.freeze({ status: 'unavailable' as const, reason: 'unsupported' as const, coverage })
        : toRtcErrorReadout(observation.firstTypedError, coverage);
    const state = input.readFailed
        ? toRtcUnavailableNativeState('read-failed')
        : readRtcNativeState({
            pc: parent.pc,
            channel: observation.channel,
            sctp: parent.sctp,
            dtls: parent.dtls,
            ice: parent.ice,
            transportUnavailableReason: parent.transportReason,
            transportObjectOrdinal: parent.transportOrdinal
                ? { status: 'observed', value: parent.transportOrdinal }
                : toRtcUnavailable('absent'),
            listenerCoverage: 'attached',
            attachmentGap: parent.attachmentGap
        });
    return Object.freeze({
        identity: observation.binding.identity,
        state,
        firstError,
        firstTypedError,
        nativeSequence: input.nativeSequence,
        capture: input.capture
    });
}

const GENERATION_REFUSAL_BY_SIGNAL_TYPE = {
    Offer: 'offer-superseded',
    Answer: 'answer-superseded',
    IceCandidate: 'ice-superseded'
} as const satisfies Record<QRtcSignalingType, RtcSignalingDiagnostics.GenerationRefusal>;

export abstract class RtcNativePeerObservation {
    abstract readonly input: QRtcPeerConnection.InputDto;
    abstract status: QRtcPeerConnection.Status;
    protected abstract readonly dependencies: QRtcPeerConnection.Dependencies;
    protected nativeObservation: QRtcPeerConnection.NativeBinding | undefined;
    protected nativeObservationBatch: QRtcPeerConnection.NativeObservationBatch | undefined;
    protected nativeOperationOrdinal = 0;
    protected nativeUnavailableReason: RtcSignalingDiagnostics.ErrorUnavailableReason = 'no-native-object';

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

    disposeNativeObservations(): void {
        const binding = this.nativeObservation;
        if (binding) {
            this.detachNativeObservation(binding);
        }
        const batch = this.nativeObservationBatch;
        if (batch) {
            batch.closed = true;
            batch.observations.length = 0;
            this.nativeObservationBatch = batch.parent;
        }
    }

    createChannelObservationBinding(): QRtcPeerConnection.ChannelObservationBinding | undefined {
        const parent = this.nativeObservation;
        const scope = this.getNativeObservationScope();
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

    retainChannelNativeError(
        binding: QRtcPeerConnection.ChannelObservationBinding,
        error: RtcSignalingDiagnostics.NativeError
    ): void {
        if (binding.parent.retired) {
            return;
        }
        binding.parent.errorWindowAttached = true;
        binding.parent.firstError ??= error;
        binding.parent.typedReadUnavailableReason = readRtcTypedErrorUnavailableReason(
            error,
            binding.parent.typedReadUnavailableReason
        );
        if (toRtcNativeErrorIsTyped(error)) {
            binding.parent.firstTypedError ??= error;
        }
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

    private bindNativeTransports(binding: QRtcPeerConnection.NativeBinding): void {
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
        this.bindNativeTransports(binding);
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
        const scope = this.getNativeObservationScope();
        if (binding.retired || !scope?.getActive() || (binding.firstError && binding.firstTypedError)) {
            return;
        }
        const previousErrorCapture = binding.errorCapturing;
        binding.errorCapturing = true;
        let facts: RtcSignalingDiagnostics.NativeErrorFacts;
        try {
            facts = readRtcNativeEventError(event);
        }
        finally {
            binding.errorCapturing = previousErrorCapture;
        }
        const error = Object.freeze({
            ...facts,
            source,
            identity: binding.identity,
            nativeSequence: scope.nextSequence()
        });
        this.retainNativeError(binding, error);
    }

    protected nativeBindingFor(pc: RTCPeerConnection | undefined): QRtcPeerConnection.NativeBinding | undefined {
        return this.nativeObservation?.pc === pc ? this.nativeObservation : undefined;
    }

    protected observeDescriptionRejection(
        binding: QRtcPeerConnection.NativeBinding,
        caught: unknown,
        nativeBatch: QRtcPeerConnection.NativeObservationBatch
    ): void {
        const scope = this.getNativeObservationScope();
        if (binding.retired || !scope?.getActive() || (binding.firstError && binding.firstTypedError)) {
            return;
        }
        const facts = this.readNativeErrorFacts(binding, caught);
        this.retainNativeError(
            binding,
            Object.freeze({
                ...facts,
                source: 'description-rejection',
                identity: binding.identity,
                nativeSequence: scope.nextSequence()
            }),
            nativeBatch
        );
    }

    protected readNativeErrorFacts(
        binding: QRtcPeerConnection.NativeBinding,
        caught: unknown
    ): RtcSignalingDiagnostics.NativeErrorFacts {
        const previousErrorCapture = binding.errorCapturing;
        binding.errorCapturing = true;
        try {
            return readRtcNativeErrorFacts(caught);
        }
        finally {
            binding.errorCapturing = previousErrorCapture;
        }
    }

    private retainNativeError(
        binding: QRtcPeerConnection.NativeBinding,
        error: RtcSignalingDiagnostics.NativeError,
        nativeBatch: QRtcPeerConnection.NativeObservationBatch | undefined = this.nativeObservationBatch
    ): void {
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
        if ((first || typed) && this.getNativeObservationScope()?.consumeOrdinary()) {
            const native = this.captureNativeSnapshot(binding);
            if (!binding.retired) {
                this.publishNativeObservation(
                    {
                        ...this.nativeSignalIdentity(),
                        kind: 'native-first-error',
                        first: first && typed ? 'both' : first ? 'observed' : 'typed',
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
        const scope = this.getNativeObservationScope();
        const input = {
            binding,
            unavailableReason: this.getNativeUnavailableReason(),
            identity: binding?.identity ?? this.getNativeIdentity(),
            nativeSequence: scope?.nextSequence() ?? 0,
            capture: scope?.getCaptureStatus() ??
                Object.freeze({
                    scopeId: toRtcUnavailable(this.getNativeUnavailableReason()),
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
        this.detachNativeObservation(binding);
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

    private detachNativeObservation(binding: QRtcPeerConnection.NativeBinding): void {
        binding.retired = true;
        detachRtcNativeListeners([...binding.detach.splice(0), ...binding.transportDetach.splice(0)]);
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

    protected observeNativeSignal(
        disposition: Exclude<RtcSignalingDiagnostics.NativeDisposition, RtcSignalingDiagnostics.GenerationRefusal>,
        capture: QRtcPeerConnection.SignalCapture,
        signal: QRtcSignal
    ): void {
        const pc = capture.pc;
        recordRtcSignalingObservation(this.dependencies.signalingDiagnostics, {
            kind: 'native-signal-decision',
            disposition,
            localSessionId: this.input.sessionId,
            peerSessionId: this.input.peerSessionId,
            signalType: signal.signalType,
            offerId: signal.signalType === 'IceCandidate' ? undefined : signal.offerId,
            nativeIdentity: capture.nativeIdentity,
            capturedPeerConnection: pc !== undefined,
            currentPeerConnection: pc === undefined ? undefined : this.status.pc === pc,
            offerMatches: undefined,
            signalingState: undefined
        });
    }

    protected observeCallerRelease(
        disposition: RtcSignalingDiagnostics.CallerRelease,
        capture: QRtcPeerConnection.SignalCapture,
        signal: QRtcSignal
    ): void {
        const pc = capture.pc;
        recordRtcSignalingObservation(this.dependencies.signalingDiagnostics, {
            kind: 'signal-caller-release',
            disposition,
            localSessionId: this.input.sessionId,
            peerSessionId: this.input.peerSessionId,
            signalType: signal.signalType,
            offerId: signal.signalType === 'IceCandidate' ? undefined : signal.offerId,
            nativeIdentity: capture.nativeIdentity,
            capturedPeerConnection: pc !== undefined,
            currentPeerConnection: pc === undefined ? undefined : this.status.pc === pc
        });
    }

    protected observeGenerationRefusal(
        capture: QRtcPeerConnection.NativeSignalCapture,
        signal: QRtcSignal,
        appliedRemoteGeneration: number
    ): void {
        recordRtcSignalingObservation(this.dependencies.signalingDiagnostics, {
            kind: 'native-signal-decision',
            disposition: GENERATION_REFUSAL_BY_SIGNAL_TYPE[signal.signalType],
            localSessionId: this.input.sessionId,
            peerSessionId: this.input.peerSessionId,
            signalType: signal.signalType,
            offerId: signal.signalType === 'IceCandidate' ? undefined : signal.offerId,
            nativeIdentity: capture.nativeIdentity,
            capturedPeerConnection: true,
            currentPeerConnection: true,
            offerMatches: undefined,
            signalingState: capture.pc.signalingState,
            connectionGeneration: signal.connectionGeneration,
            appliedRemoteGeneration
        });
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
