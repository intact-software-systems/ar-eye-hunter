import type { PeerId } from '../../api/api-config.ts';
import { toError } from '../../resilience/to-error.ts';
import { QRtcSignalingType, type QRtcSignalingMessage } from '../../webrtc/qrtc-signaling-contracts.ts';
import { recordRtcSignalingObservation, type RtcSignalingDiagnostics } from '../../webrtc/rtc-signaling-diagnostics.ts';
import {
    RTC_CONNECT_ATTEMPT_BUDGET_EXHAUSTED_REASON,
    type RtcPeerConnectionAttemptBudget
} from '../rtc-peer-connection-attempt-budget.ts';
import type { WebRtcConnectionService } from '../web-rtc-connection-service.ts';
import type { PeerEntry } from './rtc-service-observations.ts';

export interface PeerCreationAdmission {
    readonly allowed: boolean;
    readonly reason?: string;
    readonly retryInboundSignal?: true;
}

type InboundAdmissionAnswer =
    | Readonly<{ kind: 'answered'; admission: PeerCreationAdmission; }>
    | Readonly<{ kind: 'threw'; error: Error; }>;

interface AdmissionContext {
    readonly peers: WebRtcConnectionService.ClosableAdmissionPeers;
    readonly entries: ReadonlyMap<PeerId, PeerEntry>;
    readonly maxPeerConnections: () => number;
    readonly attemptBudget: RtcPeerConnectionAttemptBudget;
    readonly sessionId: string;
    readonly dependencies: WebRtcConnectionService.Dependencies;
}

export class RtcPeerAdmission {
    private readonly context: AdmissionContext;

    constructor(context: AdmissionContext) {
        this.context = context;
    }

    // Decides as a delivery would, reuse first, then the peer cap, then the admission, but records no route.
    isHeldSignalAdmittedNow(signal: QRtcSignalingMessage): boolean {
        if (this.context.entries.has(signal.fromId)) {
            return this.readKnownPeerAdmission(signal).allowed;
        }
        if (this.context.entries.size >= this.context.maxPeerConnections()) {
            return !this.context.attemptBudget.wouldRefuse(signal.fromId) && this.wouldAdmitAtCap(signal);
        }
        const answer = this.readInboundPeerCreationAdmission(signal, 'below-cap');
        return answer.kind === 'answered' && answer.admission.allowed;
    }

    observeSignalRoute(
        disposition: RtcSignalingDiagnostics.ServiceDisposition,
        message: QRtcSignalingMessage | undefined,
        result:
            | WebRtcConnectionService.PeerConnectionLeft['kind']
            | WebRtcConnectionService.PeerConnectionEnsureOutcome
            | undefined
    ): void {
        recordRtcSignalingObservation(this.context.dependencies.signalingDiagnostics, {
            kind: 'service-signal-route',
            disposition,
            localSessionId: this.context.sessionId,
            peerSessionId: message?.fromId,
            signalType: message?.signalType,
            offerId: message?.signalType === 'IceCandidate' ? undefined : message?.offerId,
            result
        });
    }

    /** An offer asks for an answer, so it can wait until one can be sent; every other signal is taken at once. */
    shouldKnownPeerReceive(message: QRtcSignalingMessage): PeerCreationAdmission {
        const admission = this.readKnownPeerAdmission(message);
        if (!admission.allowed) {
            this.observeSignalRoute(admission.retryInboundSignal ? 'policy-retry' : 'policy-deny', message, undefined);
        }
        return admission;
    }

    private readKnownPeerAdmission(signal: QRtcSignalingMessage): PeerCreationAdmission {
        return signal.signalType === QRtcSignalingType.Offer
            ? this.toPeerCreationAdmission(
                this.context.dependencies.peerAdmission.decideOfferToKnownPeer(toInboundAdmissionInput(signal))
            )
            : { allowed: true };
    }

    shouldCreatePeerFromInboundSignal(
        peerId: PeerId,
        message: QRtcSignalingMessage
    ): PeerCreationAdmission {
        if (message.signalType === QRtcSignalingType.Answer) {
            this.observeSignalRoute('missing-peer-answer', message, undefined);
            return { allowed: false, reason: 'missing-peer-answer' };
        }
        if (this.context.entries.size >= this.context.maxPeerConnections()) {
            return this.shouldCreatePeerAtPeerCap(message);
        }
        const answer = this.readInboundPeerCreationAdmission(message, 'below-cap');
        switch (answer.kind) {
            case 'threw':
                this.observeSignalRoute('policy-threw', message, undefined);
                console.error(`Inbound RTC peer admission failed for ${peerId}`, answer.error);
                return { allowed: false, reason: 'policy-error' };
            case 'answered': {
                const { admission } = answer;
                this.observeSignalRoute(
                    admission.retryInboundSignal ? 'policy-retry' : admission.allowed ? 'policy-allow' : 'policy-deny',
                    message,
                    undefined
                );
                return admission;
            }
        }
    }

    private wouldAdmitAtCap(signal: QRtcSignalingMessage): boolean {
        try {
            return this.context.dependencies.peerAdmission.wouldAdmitInboundAtCap(
                toInboundAdmissionInput(signal),
                this.context.peers
            );
        }
        catch (caught) {
            console.error(`Inbound RTC peer admission at the cap failed for ${signal.fromId}`, toError(caught));
            return false;
        }
    }

    // A refusal the attempt budget will give is decided before the admission may close a peer to make room. The
    // answering side keeps such a signal, as it does below the cap (D1321).
    private shouldCreatePeerAtPeerCap(message: QRtcSignalingMessage): PeerCreationAdmission {
        const isRefusedByBudget = this.context.attemptBudget.wouldRefuse(message.fromId);
        if (isRefusedByBudget && this.context.sessionId < message.fromId) {
            this.observeSignalRoute('policy-retry', message, undefined);
            return { allowed: false, reason: RTC_CONNECT_ATTEMPT_BUDGET_EXHAUSTED_REASON, retryInboundSignal: true };
        }
        const answer = isRefusedByBudget
            ? undefined
            : this.readInboundPeerCreationAdmission(message, 'at-cap');
        if (answer?.kind === 'threw') {
            console.error(`Inbound RTC peer admission at the cap failed for ${message.fromId}`, answer.error);
        }
        const admission = answer?.kind === 'answered' ? answer.admission : undefined;
        if (admission?.retryInboundSignal) {
            this.observeSignalRoute('policy-retry', message, undefined);
            return admission;
        }
        if (admission?.allowed && this.context.entries.size < this.context.maxPeerConnections()) {
            this.observeSignalRoute('policy-allow', message, undefined);
            return admission;
        }
        this.observeSignalRoute('peer-cap', message, undefined);
        return { allowed: false, reason: 'max-peer-connections' };
    }

    /** The admission's own answer for `signal` below or at the cap; each caller records its own route. */
    private readInboundPeerCreationAdmission(
        signal: QRtcSignalingMessage,
        cap: 'below-cap' | 'at-cap'
    ): InboundAdmissionAnswer {
        const { peerAdmission } = this.context.dependencies;
        try {
            const input = toInboundAdmissionInput(signal);
            const decision = cap === 'at-cap'
                ? peerAdmission.decideInboundAtCap(input, this.context.peers)
                : peerAdmission.decideInbound(input, this.context.peers);
            return { kind: 'answered', admission: this.toPeerCreationAdmission(decision) };
        }
        catch (caught) {
            return { kind: 'threw', error: toError(caught) };
        }
    }

    shouldCreatePeerFromOutboundDial(
        peerId: PeerId
    ): PeerCreationAdmission {
        try {
            return this.toPeerCreationAdmission(
                this.context.dependencies.peerAdmission.decideOutbound({ peerId })
            );
        }
        catch (caught) {
            const error = toError(caught);
            console.error(
                `Outbound RTC dial admission failed for ${peerId}`,
                error
            );
            return {
                allowed: false,
                reason: 'policy-error'
            };
        }
    }

    private toPeerCreationAdmission(
        decision: WebRtcConnectionService.InboundPeerCreationDecision
    ): PeerCreationAdmission {
        if (decision === true || decision === 'allow') {
            return { allowed: true };
        }

        if (decision === false || decision === 'deny') {
            return { allowed: false };
        }

        if (decision.decision === 'retry') {
            return { allowed: false, reason: decision.reason, retryInboundSignal: true };
        }

        return { allowed: decision.decision === 'allow', reason: decision.reason };
    }
}
function toInboundAdmissionInput(
    signal: QRtcSignalingMessage
): WebRtcConnectionService.InboundAdmissionInput {
    return { peerId: signal.fromId, signalType: signal.signalType, message: signal };
}
