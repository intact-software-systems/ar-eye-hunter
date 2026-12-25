import type { OverlayInfo, PeerId } from '../../api/api-config.ts';
import type { GroupLifecycleState } from '../../api/group-lifecycle/group-lifecycle-policy.ts';
import { resolveDialLayoutRoles } from '../../api/group-lifecycle/resolve-dial-layout-roles.ts';
import { isPlannedLayoutAheadOfAccepted } from '../../repository/is-accepted-room-layout-overlay.ts';

export interface SelectGroupDialPeerIdsInput {
    readonly lifecycleState: GroupLifecycleState;
    readonly localSessionId: PeerId;
    readonly planned: OverlayInfo | undefined;
    readonly accepted: OverlayInfo | undefined;
    /** Peers whose member the room removed or banned, which a layout planned before that still names. */
    readonly revokedPeerIds: ReadonlySet<PeerId>;
}

/**
 * The browser's complete missing-peer selection policy. Only authoritative
 * server layouts can create RTC peers; a local bootstrap overlay remains RTT
 * evidence and never substitutes for a missing lifecycle-selected layout. A
 * stage that dials the planned layout alone dials it whatever the accepted slot
 * holds; beside the accepted layout it dials only a planned layout ahead of it.
 */
export function selectGroupDialPeerIds(
    input: SelectGroupDialPeerIdsInput
): readonly PeerId[] {
    const acceptedPeerIds = selectGroupAcceptedLayoutPeerIds(input);

    switch (resolveDialLayoutRoles(input.lifecycleState)) {
        case 'none':
            return [];
        case 'planned':
            return resolveServerLayoutPeerIds(input.planned, input);
        case 'accepted':
            return acceptedPeerIds;
        case 'accepted-and-planned':
            return [...new Set([...acceptedPeerIds, ...resolveAheadPlannedLayoutPeerIds(input)])];
    }
}

/** The peers a room dials for its accepted layout: none in a stage that does not dial it. */
export function selectGroupAcceptedLayoutPeerIds(
    input: SelectGroupDialPeerIdsInput
): readonly PeerId[] {
    switch (resolveDialLayoutRoles(input.lifecycleState)) {
        case 'none':
        case 'planned':
            return [];
        case 'accepted':
        case 'accepted-and-planned':
            return resolveServerLayoutPeerIds(input.accepted, input);
    }
}

/**
 * The peers a room dials only because its published planned layout names them,
 * ahead of that layout's promotion. Of the stages that dial both layouts only
 * `active` dials early: `reconnecting` wants both layouts' peers as fully as the
 * accepted ones.
 */
function selectGroupEarlyDialPeerIds(
    input: SelectGroupDialPeerIdsInput
): readonly PeerId[] {
    if (input.lifecycleState !== 'active' || resolveDialLayoutRoles(input.lifecycleState) !== 'accepted-and-planned') {
        return [];
    }
    const acceptedPeerIds = new Set(resolveServerLayoutPeerIds(input.accepted, input));
    return resolveAheadPlannedLayoutPeerIds(input).filter((peerId) => !acceptedPeerIds.has(peerId));
}

function resolveAheadPlannedLayoutPeerIds(input: SelectGroupDialPeerIdsInput): readonly PeerId[] {
    return input.planned !== undefined && isPlannedLayoutAheadOfAccepted(input.planned, input.accepted)
        ? resolveServerLayoutPeerIds(input.planned, input)
        : [];
}

/** The early-dial peers of every room that no room wants for any other reason. */
export function selectEarlyOnlyDialPeerIds(
    inputs: readonly SelectGroupDialPeerIdsInput[]
): ReadonlySet<PeerId> {
    const earlyPeerIds = new Set(inputs.flatMap(selectGroupEarlyDialPeerIds));
    const otherwiseDialledPeerIds = new Set(
        inputs.flatMap((input) => {
            const groupEarlyPeerIds = new Set(selectGroupEarlyDialPeerIds(input));
            return selectGroupDialPeerIds(input).filter((peerId) => !groupEarlyPeerIds.has(peerId));
        })
    );
    return new Set([...earlyPeerIds].filter((peerId) => !otherwiseDialledPeerIds.has(peerId)));
}

function resolveServerLayoutPeerIds(
    overlay: OverlayInfo | undefined,
    { localSessionId, revokedPeerIds }: Pick<SelectGroupDialPeerIdsInput, 'localSessionId' | 'revokedPeerIds'>
): readonly PeerId[] {
    if (overlay?.provenance !== 'server' || overlay.state !== 'active') {
        return [];
    }

    return overlay.nextHopSessionIds.filter(
        (peerId) => peerId !== localSessionId && !revokedPeerIds.has(peerId)
    );
}

export interface CapRetainedPeer {
    readonly peerId: PeerId;
    /** The peer was wanted only for an early dial when it stopped being desired. */
    readonly earlyDial: boolean;
    readonly retainedOrder: number;
}

export interface RetentionsEndedByDesireInput {
    readonly desiredPeerIds: ReadonlySet<PeerId>;
    readonly earlyDialPeerIds: ReadonlySet<PeerId>;
    readonly retainedPeerConnections: ReadonlyMap<
        PeerId,
        CapRetainedPeer & { readonly expiresAtEpochMs: number | null; }
    >;
    readonly nowEpochMs: number;
}

/**
 * The retentions that end because their peer is desired again. A replaced accepted layout's edge that a planned layout
 * names again keeps its retention, and so its rank, until its grace ends; it then stays connected as an early peer.
 */
export function selectRetentionsEndedByDesire(input: RetentionsEndedByDesireInput): readonly PeerId[] {
    return Array.from(input.desiredPeerIds).filter((peerId) => {
        const retained = input.retainedPeerConnections.get(peerId);
        const replacedEdgeInGrace = retained !== undefined && !retained.earlyDial &&
            (retained.expiresAtEpochMs ?? 0) > input.nowEpochMs;
        return !(replacedEdgeInGrace && input.earlyDialPeerIds.has(peerId));
    });
}
