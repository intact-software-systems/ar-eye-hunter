import type { PeerId } from '../api/api-config.ts';
import {
    computeInFlightDialAdmission,
    type InFlightDialAdmission
} from '../api/group-lifecycle/compute-in-flight-dial-admission.ts';
import { isPeerSetupStarted, type WebRtcConnectionService } from './web-rtc-connection-service.ts';
import type {
    RetainedPeerConnection,
    WebRtcPeerOwnership
} from './webrtc-group-manager-contracts.ts';
import { computeInFlightSetupCounts, type OutboundDialPlan } from './webrtc-outbound-dial-plan.ts';

export interface OutboundDialingInput {
    readonly rtcQBox: WebRtcConnectionService;
    readonly dialPlan: OutboundDialPlan;
    readonly ownership: WebRtcPeerOwnership;
}

export interface UnansweredRetainedDialsInput {
    readonly desiredPeerIds: ReadonlySet<PeerId>;
    readonly retainedPeerConnections: ReadonlyMap<PeerId, RetainedPeerConnection>;
    readonly rtcQBox: WebRtcConnectionService;
}

export interface AbsentPeerDialsInput {
    readonly desiredPeerIds: ReadonlySet<PeerId>;
    readonly dialAllowedPeerIds: Pick<ReadonlySet<PeerId>, 'has'>;
    readonly rtcQBox: WebRtcConnectionService;
}

export interface OutboundDialsStarted {
    readonly attemptCount: number;
    readonly failureCount: number;
    /** The desired peers that no dial was started for, because one of this page's own limits was reached. */
    readonly waitingPeerIds: ReadonlySet<PeerId>;
    /** Desired peers that waited for a connection-budget slot, early peers with no free slot among them. */
    readonly deferredCount: number;
    /** Desired peers that waited for an owner's in-flight slot (product decision 18). */
    readonly pacedCount: number;
}

type DialSlot = 'existing-connection' | 'new-connection';

/**
 * One reconcile pass's dials. Spends the connection budget and the in-flight
 * bound as dials start, on what each ensure actually did: a paced peer holds
 * no slot, and a dial that started nothing frees its slot for the next
 * candidate at once.
 */
export class WebRtcOutboundDialing {
    private readonly rtcQBox: WebRtcConnectionService;
    private readonly dialPlan: OutboundDialPlan;
    private readonly ownership: WebRtcPeerOwnership;
    private readonly inFlightSetupCounts: Map<string, number>;
    private newDialBudget: number;
    private readonly started = {
        attemptCount: 0,
        failureCount: 0,
        waitingPeerIds: new Set<PeerId>(),
        deferredCount: 0,
        pacedCount: 0
    };

    constructor(input: OutboundDialingInput) {
        this.rtcQBox = input.rtcQBox;
        this.dialPlan = input.dialPlan;
        this.ownership = input.ownership;
        this.inFlightSetupCounts = computeInFlightSetupCounts(
            input.rtcQBox.inFlightPeerIds(),
            input.ownership.groupKeysByPeerId
        );
        this.newDialBudget = input.dialPlan.newDialBudget;
    }

    start(): OutboundDialsStarted {
        for (const peerId of this.dialPlan.livePeerIds) {
            this.ensureDesiredPeer(peerId);
        }
        for (const peerId of this.dialPlan.deadKnownPeerIds) {
            this.startDial(peerId, 'existing-connection');
        }
        for (const peerId of this.dialPlan.candidatePeerIds) {
            this.startDial(peerId, 'new-connection');
        }
        for (const peerId of this.dialPlan.deferredPeerIds) {
            this.started.deferredCount += 1;
            this.started.waitingPeerIds.add(peerId);
        }
        return { ...this.started };
    }

    private startDial(peerId: PeerId, slot: DialSlot): void {
        if (slot === 'new-connection' && this.newDialBudget === 0) {
            this.started.deferredCount += 1;
            this.started.waitingPeerIds.add(peerId);
            return;
        }
        if (this.resolveDialAdmission(peerId) === 'wait') {
            this.started.pacedCount += 1;
            this.started.waitingPeerIds.add(peerId);
            return;
        }
        if (this.ensureDesiredPeer(peerId) !== 'setup-started') {
            return;
        }
        if (slot === 'new-connection') {
            this.newDialBudget -= 1;
        }
        for (const groupKey of getOwnerGroupKeys(this.ownership, peerId)) {
            this.inFlightSetupCounts.set(groupKey, (this.inFlightSetupCounts.get(groupKey) ?? 0) + 1);
        }
    }

    private resolveDialAdmission(peerId: PeerId): InFlightDialAdmission {
        const owningGroupBudgets = getOwnerGroupKeys(this.ownership, peerId).map((groupKey) => ({
            inFlightSetupCount: this.inFlightSetupCounts.get(groupKey) ?? 0,
            maxConcurrentEdgeSetups: getGroupSetupBound(this.ownership, groupKey)
        }));
        return computeInFlightDialAdmission({ owningGroupBudgets });
    }

    private ensureDesiredPeer(
        peerId: PeerId
    ): WebRtcConnectionService.PeerConnectionEnsureOutcome | undefined {
        const connected = this.rtcQBox.ensurePeerConnectionStarted(peerId);
        if (isPeerSetupStarted(connected)) {
            this.started.attemptCount += 1;
        }
        if (connected.left) {
            this.started.failureCount += 1;
            if (connected.left.kind !== 'self' && connected.left.kind !== 'dial-denied') {
                console.error(
                    `Failed to connect peer ${peerId}. Owners=${
                        JSON.stringify(this.ownership.groupsByPeerId.get(peerId) ?? [])
                    }. Cause=${connected.left.kind}`,
                    connected.left.error
                );
            }
            return undefined;
        }
        return connected.right?.outcome;
    }
}

function getOwnerGroupKeys(ownership: WebRtcPeerOwnership, peerId: PeerId): readonly string[] {
    const groupKeys = ownership.groupKeysByPeerId.get(peerId);
    if (!groupKeys) {
        throw new Error(`Desired peer ${peerId} has no owning group`);
    }
    return groupKeys;
}

function getGroupSetupBound(ownership: WebRtcPeerOwnership, groupKey: string): number {
    const bound = ownership.maxConcurrentEdgeSetupsByGroupKey.get(groupKey);
    if (bound === undefined) {
        throw new Error(`Owning group ${groupKey} has no in-flight bound`);
    }
    return bound;
}

/**
 * Drops a desired peer's dial that is still in flight under an `overlay-transition` retention, on the offering side,
 * with its own offer unanswered, so the peer is dialled again. The rule keys on the retention reason, not on whether
 * the remote side went away. A late answer to the dropped offer is discarded by its offer id, and the dropped offer
 * and its candidates, should they reach the answering side after the redial's, are refused by their lower connection
 * generation. The attempt budget is kept, so the redial counts as an attempt.
 */
export function disconnectUnansweredRetainedDials(input: UnansweredRetainedDialsInput): void {
    for (const peerId of resolveUnansweredRetainedDialPeerIds(input)) {
        input.rtcQBox.disconnectPeer(peerId, { resetAttemptBudget: false });
    }
}

/**
 * Drops the offering side's dial to a desired peer that is still in flight once the peer leaves group presence.
 * Signaling is live-only, so the departed session's next connection never answers it; the peer is dialled again when
 * its presence returns. The answering side keeps its setup: no signal tells the offerer it was dropped, and the
 * offerer's next offer reaches the kept setup. Signals may arrive out of order, so that setup can see the dropped dial's
 * offer after the redial's; it refuses it because each new dial carries a higher connection generation than the ones
 * before. The rule does not wait for the local offer, which may not be sent yet. Established edges are kept.
 */
export function disconnectAbsentPeerDials(input: AbsentPeerDialsInput): void {
    for (const peerId of input.rtcQBox.inFlightPeerIds()) {
        if (
            input.desiredPeerIds.has(peerId) &&
            !input.dialAllowedPeerIds.has(peerId) &&
            isOfferingSide(input.rtcQBox.readPeer(peerId))
        ) {
            input.rtcQBox.disconnectPeer(peerId, { resetAttemptBudget: false });
        }
    }
}

function resolveUnansweredRetainedDialPeerIds(
    input: UnansweredRetainedDialsInput
): readonly PeerId[] {
    const inFlightPeerIds = new Set(input.rtcQBox.inFlightPeerIds());
    return Array.from(input.desiredPeerIds).filter((peerId) =>
        input.retainedPeerConnections.get(peerId)?.reason === 'overlay-transition' &&
        inFlightPeerIds.has(peerId) &&
        hasUnansweredOffer(input.rtcQBox.readPeer(peerId))
    );
}

function hasUnansweredOffer(peer: WebRtcConnectionService.Peer | undefined): boolean {
    return isOfferingSide(peer) && peer?.connection.status.pc?.signalingState === 'have-local-offer';
}

function isOfferingSide(peer: WebRtcConnectionService.Peer | undefined): boolean {
    return peer !== undefined && !peer.connection.input.isPolite;
}
