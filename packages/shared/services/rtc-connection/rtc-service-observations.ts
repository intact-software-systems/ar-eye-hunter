import type { PeerId } from '../../api/api-config.ts';
import type { AsyncCommandTimeoutEvent } from '../../cache/AsyncCommand.ts';
import type { QRtcPeerConnection } from '../../webrtc/qrtc-peer-connection.ts';
import type { RtcNativeObservationScope } from '../../webrtc/rtc-native-observation-scope.ts';
import { toRtcObserved } from '../../webrtc/rtc-native-observation-values.ts';
import {
    disposeRtcNativeObservationScope,
    recordRtcNativeObservation,
    type RtcSignalingDiagnostics
} from '../../webrtc/rtc-signaling-diagnostics.ts';
import {
    toRtcServiceSetupObservation,
    toRtcServiceTerminationObservation,
    toRtcServiceTimeoutObservation,
    type RtcServiceTimeoutRow
} from '../rtc-service-observation-values.ts';
import type { WebRtcConnectionService } from '../web-rtc-connection-service.ts';

export interface PeerEntry {
    readonly nativeAdmission: RtcNativeObservationScope.Admission | undefined;
    timeoutObserved: boolean;
    terminationObserved: boolean;
    readonly peer: WebRtcConnectionService.Peer;
    /** Replaced exactly once, when the setup first reports established. */
    setup: WebRtcConnectionService.PeerSetup;
}

export class RtcServiceObservations {
    private readonly dependencies: WebRtcConnectionService.Dependencies;
    private readonly sessionId: string;
    private nativeObservationDepth = 0;
    private pendingNativeObservations: RtcSignalingDiagnostics.NativeObservation[] = [];
    private pendingNativePeers = new Map<QRtcPeerConnection, QRtcPeerConnection.NativeObservationBatch>();

    constructor(sessionId: string, dependencies: WebRtcConnectionService.Dependencies) {
        this.sessionId = sessionId;
        this.dependencies = dependencies;
    }

    initialized(): void {
        const scope = this.getNativeScope();
        if (scope?.consumeStatus('initialized')) {
            recordRtcNativeObservation(this.dependencies.signalingDiagnostics, {
                ...this.nativeSignalIdentity(undefined),
                kind: 'native-observation-status',
                stage: 'initialized',
                availability: toRtcObserved('enabled'),
                capture: scope.getCaptureStatus()
            });
        }
    }

    beginBatch(): void {
        this.nativeObservationDepth++;
    }

    enqueue(capture: RtcSignalingDiagnostics.NativeObservation): void {
        this.pendingNativeObservations.push(capture);
    }
    getNativeScope(): RtcNativeObservationScope | undefined {
        const capability = this.dependencies.signalingDiagnostics?.nativeObservation;
        return capability?.status === 'available' ? capability.scope : undefined;
    }

    deferPeerObservations(peer: QRtcPeerConnection): void {
        if (!this.getNativeScope() || this.pendingNativePeers.has(peer)) {
            return;
        }
        this.pendingNativePeers.set(peer, peer.beginNativeObservationBatch());
    }

    endNativeObservationBatch(): void {
        this.nativeObservationDepth = Math.max(0, this.nativeObservationDepth - 1);
        if (this.nativeObservationDepth !== 0) {
            return;
        }
        const pending = this.pendingNativeObservations;
        const peers = this.pendingNativePeers;
        this.pendingNativeObservations = [];
        this.pendingNativePeers = new Map();
        for (const [peer, batch] of peers) {
            peer.endNativeObservationBatch(batch);
        }
        for (const observation of pending) {
            recordRtcNativeObservation(this.dependencies.signalingDiagnostics, observation);
        }
    }

    publishServiceObservation(observation: RtcSignalingDiagnostics.NativeObservation): void {
        if (this.nativeObservationDepth > 0) {
            this.pendingNativeObservations.push(Object.freeze(observation));
        }
        else {
            recordRtcNativeObservation(this.dependencies.signalingDiagnostics, Object.freeze(observation));
        }
    }

    private captureServiceSnapshot(entry: PeerEntry): RtcSignalingDiagnostics.ServicePeerSnapshot | undefined {
        const scope = this.getNativeScope();
        if (!scope || !entry.nativeAdmission?.admitted) {
            return undefined;
        }
        const setup = Object.freeze({ ...entry.setup });
        const pc = entry.peer.connection.status.pc;
        const handles: WebRtcConnectionService.NativeChannelHandle[] = [];
        let channelCount = 0;
        for (const channel of entry.peer.channels.values()) {
            const dc = channel.status.dc;
            if (dc) {
                channelCount++;
                if (handles.length < 4) {
                    handles.push({ channel, dc });
                }
            }
        }
        const native = entry.peer.connection.readNativeSnapshot();
        const channels: RtcSignalingDiagnostics.CompactChannel[] = [];
        for (const handle of handles) {
            const captured = handle.channel.readNativeChannel(pc, handle.dc);
            if (captured) {
                channels.push(captured);
            }
        }
        return Object.freeze({
            peerId: entry.peer.peerId,
            setupId: entry.nativeAdmission.id,
            setup,
            native,
            channels: Object.freeze(channels),
            channelCount,
            channelsTruncated: channelCount > channels.length,
            capture: scope.getCaptureStatus()
        });
    }

    captureServiceSetup(
        entry: PeerEntry,
        stage: 'setup-started' | 'setup-established'
    ): RtcSignalingDiagnostics.NativeObservation | undefined {
        if (!entry.nativeAdmission?.admitted || !this.getNativeScope()?.consumeOrdinary()) {
            return undefined;
        }
        const snapshot = this.captureServiceSnapshot(entry);
        return snapshot
            ? toRtcServiceSetupObservation(this.nativeSignalIdentity(entry.peer.peerId), snapshot, stage)
            : undefined;
    }

    captureServiceTermination(
        entry: PeerEntry,
        issuer: RtcSignalingDiagnostics.TerminationIssuer
    ): RtcSignalingDiagnostics.NativeObservation | undefined {
        if (entry.terminationObserved || !entry.nativeAdmission?.admitted) {
            return undefined;
        }
        const snapshot = this.captureServiceSnapshot(entry);
        if (entry.terminationObserved || !this.getNativeScope()?.consumeTerminal(entry.nativeAdmission, 'final')) {
            return undefined;
        }
        entry.terminationObserved = true;
        return snapshot
            ? toRtcServiceTerminationObservation(this.nativeSignalIdentity(entry.peer.peerId), snapshot, issuer)
            : undefined;
    }

    captureServiceTimeout(
        entry: PeerEntry,
        event: WebRtcConnectionService.PeerEstablishmentTimeoutEvent,
        watch: AsyncCommandTimeoutEvent<PeerId>
    ): RtcServiceTimeoutRow | undefined {
        if (
            entry.timeoutObserved || !entry.nativeAdmission?.admitted ||
            !this.getNativeScope()?.consumeTerminal(entry.nativeAdmission, 'timeout')
        ) {
            return undefined;
        }
        entry.timeoutObserved = true;
        const snapshot = this.captureServiceSnapshot(entry);
        return snapshot
            ? toRtcServiceTimeoutObservation({
                identity: this.nativeSignalIdentity(entry.peer.peerId),
                snapshot,
                event,
                watch
            })
            : undefined;
    }

    private nativeSignalIdentity(peerId: string | undefined): RtcSignalingDiagnostics.SignalIdentity {
        return {
            localSessionId: this.sessionId,
            peerSessionId: peerId,
            signalType: undefined,
            offerId: undefined
        };
    }

    disposeNativeObservations(entries: Iterable<PeerEntry>): void {
        const scope = this.getNativeScope();
        if (!scope?.getActive()) {
            return;
        }
        for (const entry of entries) {
            for (const channel of entry.peer.channels.values()) {
                channel.disposeNativeObservations();
            }
            entry.peer.connection.disposeNativeObservations();
        }
        disposeRtcNativeObservationScope(this.dependencies.signalingDiagnostics, this.sessionId);
    }
}
