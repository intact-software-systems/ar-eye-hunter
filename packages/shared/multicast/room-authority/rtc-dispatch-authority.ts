import { readALTargetGroupRef, type ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALQosInputProvider } from '../../al-contracts/al-policy.ts';
import {
    AL_SUBMISSION_NOT_READY_RETRY_MS,
    type ALOutboundMessageRuntime,
    type ALOutboundSettledSendResult
} from '../../alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundTransportMessage } from '../../alm/outbound/al-outbound-transport-message.ts';
import {
    computeRtcOutboundCarrierAvailability,
    toRtcHeldMessageAuthority
} from '../compute-rtc-outbound-carrier-availability.ts';
import type { RtcOutboundObservation } from '../read-rtc-outbound-observation.ts';
import { computeRtcRoomSnapshotAdmission, type RtcRoomSnapshotAdmission } from './rtc-room-snapshot-admission.ts';

export namespace RtcDispatchAuthority {
    export interface Dependencies {
        readonly selfPeerId: string;
        /** The page's principal, whose own member row says whether it has left the room it sends to. */
        readonly selfPrincipalId: string;
        readonly qosProvider: ALQosInputProvider;
        readonly readOutboundObservation: (message: ALMessage) => RtcOutboundObservation;
    }

    export interface PreparedCopy {
        readonly message: ALMessage;
        /** The peer a relayed copy came from; null for this session's own send. */
        readonly ingressPeerId: string | null;
        readonly recipientPeerId: string | undefined;
    }
}

/** Whether a message already admitted may still leave now, judged again by the room and layout of the moment. */
export class RtcDispatchAuthority {
    private readonly dependencies: RtcDispatchAuthority.Dependencies;

    constructor(dependencies: RtcDispatchAuthority.Dependencies) {
        this.dependencies = dependencies;
    }

    /** Why this prepared copy is not submitted now; undefined when it may leave. */
    readSendRefusal(copy: RtcDispatchAuthority.PreparedCopy): ALOutboundSettledSendResult | undefined {
        // The hop a relayed copy came over was judged at its arrival: a parent that left since ends no copy it gave.
        const admission = this.readCopyAdmission(copy, 'already-judged');
        // An admitted origin keeps its captured edge until its own deadline. Current topology
        // still denies native submission; a later attempt must pass this same authority check.
        if (
            admission.kind === 'pending' ||
            (admission.kind === 'unauthorized' && admission.cause === 'edge-unavailable' &&
                copy.ingressPeerId === null &&
                copy.message.id.senderId === this.dependencies.selfPeerId)
        ) {
            return {
                status: 'not-ready',
                submissionAttempted: false,
                reason: admission.reason,
                retryAfterMs: AL_SUBMISSION_NOT_READY_RETRY_MS
            };
        }
        if (admission.kind === 'unauthorized') {
            return { status: 'no-targets', submissionAttempted: false, reason: admission.reason };
        }
        return undefined;
    }

    readPendingAdmission(
        message: ALMessage,
        preparedMessages: readonly ALOutboundTransportMessage[]
    ): ALOutboundMessageRuntime.PendingAdmissionAuthority {
        const heldWithoutCopies = preparedMessages.length === 0;
        const admissions = heldWithoutCopies
            ? [this.readCopyAdmission({ message, ingressPeerId: null, recipientPeerId: undefined }, 'judged')]
            : preparedMessages.map((prepared) =>
                this.readCopyAdmission({
                    message,
                    ingressPeerId: prepared.ingressPeerId,
                    recipientPeerId: prepared.forwarding?.nextHopPeerIds?.[0]
                }, 'judged')
            );
        return toRtcHeldMessageAuthority({ message, heldWithoutCopies, admissions });
    }

    private readCopyAdmission(
        { message, ingressPeerId, recipientPeerId }: RtcDispatchAuthority.PreparedCopy,
        ingressHopVerdict: 'judged' | 'already-judged'
    ): RtcRoomSnapshotAdmission {
        const { selfPeerId, selfPrincipalId, qosProvider } = this.dependencies;
        const observed = this.dependencies.readOutboundObservation(message);
        const availability = computeRtcOutboundCarrierAvailability({
            message,
            observation: observed,
            selfPeerId,
            selfPrincipalId,
            carrierGap: 'hold',
            qosProvider
        });
        if (availability.kind === 'unavailable') {
            return { kind: 'pending', reason: availability.reason };
        }
        if (availability.kind !== 'available') {
            return availability;
        }
        const { overlay, layoutChanges } = availability.context ?? observed;
        const observation = {
            message,
            snapshot: readALTargetGroupRef(message) ? observed.room : undefined,
            overlay,
            layoutChanges,
            selfPeerId,
            ingressHopVerdict,
            nowMs: observed.nowMs
        };
        if (ingressPeerId !== null) {
            const ingress = computeRtcRoomSnapshotAdmission({
                ...observation,
                fromPeerId: ingressPeerId,
                recipientPeerId: undefined
            });
            if (ingress.kind === 'pending' || ingress.kind === 'unauthorized') {
                return ingress;
            }
        }
        return computeRtcRoomSnapshotAdmission({ ...observation, fromPeerId: undefined, recipientPeerId });
    }
}
