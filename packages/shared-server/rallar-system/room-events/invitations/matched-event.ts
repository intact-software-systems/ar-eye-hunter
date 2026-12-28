import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { sameEventMatchFormat } from '@shared/api/matchmaking/event-match.ts';
import type { MatchmakingPolicy } from '@shared/api/matchmaking/matchmaking-policy.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import { validateComputedProjection } from '../../computed-data-validation.ts';
import { GroupMutationAuthorizationError } from '../../group-state/group-mutation-authority.ts';
import type { GroupMutationComputedWrite } from '../../group-state/mutation/group-mutation-contracts.ts';
import {
    computeMatchmakingSettlement,
    type MatchmakingSettlement,
    type MatchmakingSettlementRead
} from '../../matchmaking/compute-matchmaking-mutation.ts';
import { computeMatchmakingInvalidation, finishMatchmakingProposal } from '../../matchmaking/compute-matchmaking.ts';
import { currentTicket } from '../../matchmaking/event-match-authority.ts';
import type { MatchmakingProposal } from '../../matchmaking/matchmaking-pool.ts';
import type { MatchmakingRepository } from '../../matchmaking/matchmaking-repository.ts';
import type { RallarTimingSink } from '../../observability/timing.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import type { GuardedViewPublication } from '../../websocket/outbox/guarded-view-publication.ts';
import type { GuestEventCreation } from '../guest-event-creation.ts';
import type { EventInvitationService } from './event-invitation-service.ts';
import type { EventInvitationRecord } from './event-invitation-store.ts';
import { organizerRevision } from './invitation-authority.ts';
import { memberClaim } from './invitation-view.ts';
import { prepareInvitationPublication } from './publish-invitation.ts';
import type { GatheringAuthority } from './read-event-invitation.ts';

export interface EventMatchDependencies {
    readonly repository: MatchmakingRepository;
    readonly invitations: Pick<EventInvitationService, 'readAvailableGathering'>;
    readonly policiesByApplication: Readonly<Record<string, MatchmakingPolicy>>;
    readonly timing: RallarTimingSink | undefined;
}

export interface MatchedEvent {
    readonly pool: MatchmakingRepository.Read;
    readonly proposal: MatchmakingProposal;
    readonly sender: GatheringAuthority;
    readonly recipient: GatheringAuthority;
    readonly source: GroupRef;
    readonly other: GroupRef;
    readonly invitationId: string;
    readonly activity: string;
    readonly creation: GuestEventCreation;
}

function unavailable(): never {
    throw new GroupMutationAuthorizationError('The event match has changed or expired.');
}

/** The creator's lobby credential and the original manager credential are independent. */
export async function readMatchedEvent(
    deps: EventMatchDependencies | undefined,
    creation: GuestEventCreation,
    now: number
): Promise<MatchedEvent | null> {
    const { match, roomRef } = creation;
    if (!match) {
        return null;
    }
    const { applicationId, workspaceId } = roomRef;
    const formats = deps?.policiesByApplication[applicationId]?.eventFormats;
    if (!deps || !formats) {
        unavailable();
    }
    const { invitations, repository } = deps;
    const [pool, sender] = await Promise.all([
        repository.read({ applicationId, workspaceId }),
        invitations.readAvailableGathering(match, now)
    ]);
    if (!sender) {
        unavailable();
    }
    const current = await currentTicket({ invitations, pool: pool.pool, now, formats }, match, sender);
    if (!current || 'stale' in current || !current.proposal || !current.opponent || !current.other?.gathering) {
        unavailable();
    }
    const { search, proposal, opponent, gathering } = current;
    if (
        search.searchId !== match.searchId || proposal.expiresAtEpochMs !== match.expiresAtEpochMs ||
        proposal.leaderPrincipalId !== match.principalId || !sameEventMatchFormat(gathering, {
            activity: gathering.activity,
            capacity: creation.capacity,
            courtCapacities: creation.courts.map((court) => court.capacity)
        })
    ) {
        unavailable();
    }
    const invitationId = computeSha256CanonicalJson({
        match: proposal.roomRef,
        created: proposal.createdAtEpochMs,
        participants: proposal.participants.map((ticket) => ticket.searchId),
        lobby: roomRef
    });
    return {
        pool,
        proposal,
        creation,
        sender,
        recipient: opponent,
        activity: gathering.activity,
        source: match.source,
        other: { applicationId, workspaceId, groupId: current.other.gathering.groupId },
        invitationId
    };
}

export function bindMatchedEvent(event: RoomEvent, match: MatchedEvent | null): RoomEvent {
    if (!match) {
        return event;
    }
    const claim = memberClaim({ source: match.source, principalId: match.sender.leader }, event.lobby);
    return {
        ...event,
        opposingInvitationId: match.invitationId,
        matchedActivity: match.activity,
        guestClaims: [{ claim, principalId: event.organizerId, matchSide: 'a' }]
    };
}

interface EventHandoff extends MatchmakingSettlementRead {
    readonly match: MatchedEvent;
    readonly writes: readonly GroupMutationComputedWrite[];
}

interface EventHandoffComputed {
    readonly invitation: GuardedViewPublication;
    readonly settlement: MatchmakingSettlement;
    readonly validBeforeEpochMs: number;
}

function computeHandoff(input: EventHandoff): EventHandoffComputed {
    const { match, writes, pool, nowEpochMs } = input;
    const { sender, recipient, creation, proposal } = match;
    const { roomRef: lobby, principalId, requestId, guestTransport } = creation;
    const organizer = writes.flatMap((write) => write.members).find((member) =>
        isSameGroupRef(member, lobby) && member.principalId === principalId
    );
    if (!organizer?.guestLease?.temporaryManager) {
        throw new TypeError('Missing matched lobby organizer');
    }
    const after: EventInvitationRecord = {
        invitationId: match.invitationId,
        requestId,
        lobby,
        sender: match.source,
        recipient: match.other,
        senderRevision: sender.revision,
        recipientRevision: recipient.revision,
        eventRevision: organizerRevision(organizer),
        organizerSessionId: guestTransport.sessionId,
        status: 'pending',
        claims: [],
        expiresAtEpochMs: proposal.expiresAtEpochMs
    };
    const invitation = prepareInvitationPublication({
        before: null,
        after,
        slots: [sender.slot, recipient.slot],
        fences: [...sender.fences, ...recipient.fences],
        notices: []
    });
    const current = computeMatchmakingInvalidation({
        pool: pool.pool,
        partySearches: pool.partySearches,
        nowEpochMs,
        principalIds: []
    });
    const transition = finishMatchmakingProposal(current, { ...proposal, roomRef: lobby }, nowEpochMs);
    return {
        invitation,
        settlement: computeMatchmakingSettlement(input, transition),
        validBeforeEpochMs: Math.min(
            proposal.expiresAtEpochMs,
            organizer.guestLease.expiresAtEpochMs,
            sender.validBeforeEpochMs,
            recipient.validBeforeEpochMs
        )
    };
}

export function prepareEventHandoff(input: EventHandoff): EventHandoffComputed {
    const result = computeHandoff(input);
    const issue = validateComputedProjection(computeHandoff(input), result, 'Event handoff')[0];
    if (issue) {
        throw issue.cause;
    }
    return result;
}
