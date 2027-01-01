import {eveningAward,type CourtReceipt} from './court-receipt.ts';
import {retainCourtLaunches,type CourtLaunch} from './court-destination.ts';
import {
    acceptParty,
    proposeParty,
    projectPlayerQueue,
    withoutPlayers
} from './room-event-parties.ts';
import { decodeEventRecoveryPolicy, type EventOrganizerRecovery } from './event-organizer-recovery.ts';
import {
    changeGuestEventTransfer,
    forgetGuestTransfer,
    retainCurrentGuestTransfers
} from './room-event-guest-transfer.ts';
import type { MatchSide } from '../matchmaking/match-side.ts';
import { projectCourtReadiness, type CourtDestinationPolicy } from '../room-guests/court-destination-policy.ts';
import type { GuestTransferCommand } from '../room-guests/guest-transfer-command.ts';
import {
    enableEventAlerts,
    withoutEventAlerts,
    type EventAlertConsent,
    type EventPushSubscription
} from './room-event-alerts.ts';
import {
    changeEventHandover,
    clearEventHandover,
    visibleEventHandover
} from './room-event-handover.ts';
import {
    changeCourt,
    closeEvent,
    forgetExpiredOffers,
    offerCourts,
    projectPlayerOffers,
    removeCourtPlayer,
    settleOffers
} from './room-event-courts.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '../../persistence/PersistenceProvider.ts';
import type { GroupRef } from '../group-types.ts';
import { createEventCourts } from './court-setup.ts';
import { requireEpoch, requirePositiveInteger } from '../exact-object-decoding.ts';

export interface RoomEvent {
    readonly guestHosted?: true;
    readonly lobby: GroupRef;
    readonly organizerId: string;
    readonly organizerRecovery?: EventOrganizerRecovery;
    readonly organizerWakeAt?: number;
    readonly handover?: RoomEvent.Handover;
    readonly createdAt: number;
    readonly emptyReturnWindowMs: number;
    readonly revision: number;
    readonly closesAt: number;
    readonly claimWindowMs: number;
    readonly closed: boolean;
    readonly expiredOffers?: readonly { readonly principalId: string; readonly offer: RoomEvent.ExpiredOffer }[];
    readonly courts: readonly RoomEvent.Court[];
    readonly queue: readonly RoomEvent.Party[];
    readonly proposals: readonly RoomEvent.Proposal[];
    readonly alerts?: readonly EventAlertConsent[];
    /** Private event authority. No source identity or credential is part of a player or organizer view. */
    readonly opposingInvitationId?: string;
    readonly matchedActivity?: string;
    readonly receipts?: readonly CourtReceipt[];
    readonly destinations?: readonly CourtLaunch[];
    readonly activities?: readonly string[];
    readonly guestClaims?: readonly RoomEvent.GuestClaim[];
    readonly guestTransfers?: readonly RoomEvent.GuestTransfer[];
    readonly transferred?: readonly string[];
    readonly removed: readonly string[];
}

export namespace RoomEvent {
    export interface GuestClaim { readonly claim: string; readonly principalId: string; readonly matchSide?: MatchSide; }
    export interface GuestTransfer { readonly principalId: string; readonly digest: string; readonly expiresAtEpochMs: number; readonly partyId: string; }
    export interface Party { readonly activity?: string; readonly id: string; readonly players: readonly string[]; }
    export interface Proposal extends Party { readonly proposalRevision: number; readonly accepted: readonly string[]; }
    export interface CourtSetup { readonly activity?: string; readonly groupId: string; readonly capacity: number; }
    export interface Court extends CourtSetup { readonly occurrence: number; readonly seats: readonly Seat[]; }
    export interface Seat { readonly principalId: string; readonly partyId: string; readonly offerRevision: number; readonly deadline: number | null; }
    export interface Offer { readonly groupId: string; readonly occurrence: number; readonly partyId: string; readonly offerRevision: number; readonly deadline: number | null; }
    export interface ExpiredOffer extends Offer { readonly deadline: number; }
    export interface OrganizerView {
        readonly organizerId: string;
        readonly lobby: GroupRef;
        readonly revision: number;
        readonly closesAt: number;
        readonly closed: boolean;
        readonly courts: readonly Court[];
        readonly queue: readonly Party[];
        readonly players: readonly { readonly principalId: string; readonly displayName: string }[];
    }
    export interface Handover { readonly offerId: string; readonly recipientId: string; readonly offeredBy: string; readonly expiresAt: number; }
    export interface Projection {
        readonly nowEpochMs: number;
        readonly courtDestinations: readonly CourtDestinationPolicy[];
    }
    export interface View {
        readonly eveningPoints?: number;
        readonly eveningStanding?: { readonly rank: number; readonly tied: boolean; readonly participants: number; };
        /** One-based order of parties waiting for the same activity, not a promised seat order. */
        readonly queuePosition?: number;
        /** The activity chosen by both sources, independent of the event's display title. */
        readonly matchedActivity?: string;
        readonly isOrganizer: boolean;
        readonly handover: Handover | null;
        readonly recoveryClaim?: string;
        readonly principalId: string;
        readonly lobby: GroupRef;
        readonly revision: number;
        readonly closesAt: number;
        readonly closed: boolean;
        readonly courts: readonly (CourtSetup & {
            readonly occurrence: number;
            readonly accepted?: true;
            /** Claims still missing before the court can open. Only on a live court whose policy sets a minimum. */
            readonly playersNeeded?: number;
            readonly availableSeats: number;
        })[];
        readonly queue: Party | null;
        readonly proposals: readonly Proposal[];
        readonly offer: Offer | null;
        readonly lastExpiredOffer: ExpiredOffer | null;
    }
    export interface ChangeInput {
        readonly event: RoomEvent;
        readonly principalId: string;
        readonly command: Command;
        readonly nowEpochMs: number;
        readonly handoverWindowMs?: number;
    }
    export type Command = GuestTransferCommand
        | { readonly action: 'create'; readonly organizerRecovery?: Partial<EventOrganizerRecovery.Policy>; readonly courts: readonly CourtSetup[]; readonly closesAt: number; readonly claimWindowMs?: number; readonly emptyReturnWindowMs?: number }
        | { readonly action: 'enable-court-alerts'; readonly subscription: EventPushSubscription }
        | { readonly action: 'disable-court-alerts'; readonly endpoint: string }
        | { readonly action: 'set-organizer-successors'; readonly replacementId: string | null; readonly deputyId: string | null }
        | { readonly action: 'claim-organizer'; readonly lossId: string }
        | { readonly action: 'offer-handover'; readonly recipientId: string }
        | { readonly action: 'cancel-handover' | 'accept-handover'; readonly offerId: string }
        | { readonly action: 'propose'; readonly activity?: string; readonly partyId: string; readonly players: readonly string[] }
        | { readonly action: 'accept'; readonly partyId: string; readonly proposalRevision: number }
        | { readonly action: 'leave-queue' | 'close' | 'settle' }
        | { readonly action: 'claim' | 'decline-offer'; readonly groupId: string; readonly occurrence: number; readonly partyId: string; readonly offerRevision: number }
        | { readonly action: 'release'; readonly abandon?:boolean; readonly activity?: string; readonly groupId: string; readonly occurrence: number; readonly requeue: boolean }
        | { readonly action: 'remove'; readonly targetId: string; readonly rotateVerifier?: string };
}

export function createRoomEvent(input: {
    guestHosted?: true; lobby: GroupRef; organizerId: string; nowEpochMs: number; command: Extract<RoomEvent.Command, { action: 'create' }>;
}): RoomEvent {
    const { command, lobby, organizerId, nowEpochMs } = input;
    requireEpoch(command.closesAt, 'Event closing time');
    if (command.closesAt <= nowEpochMs || command.closesAt >= NEVER_EXPIRE_AT_TIMESTAMP || !command.courts.length) { throw new TypeError('An event needs open time and a court.'); }
    const claimWindowMs = command.claimWindowMs ?? 120_000;
    requirePositiveInteger(claimWindowMs, 'Court claim window');
    const emptyReturnWindowMs = command.emptyReturnWindowMs ?? 900_000;
    requirePositiveInteger(emptyReturnWindowMs, 'Event return window');
    if (emptyReturnWindowMs > 86_400_000) { throw new TypeError('The event return window cannot exceed 24 hours.'); }
    return { lobby, organizerId, ...(input.guestHosted && { guestHosted: input.guestHosted }), ...(command.organizerRecovery && { organizerWakeAt: nowEpochMs, organizerRecovery: { ...decodeEventRecoveryPolicy(command.organizerRecovery), policyRevision: 1, loss: null } }), createdAt: nowEpochMs, emptyReturnWindowMs, closesAt: command.closesAt, revision: 1, claimWindowMs, closed: false,
        ...createEventCourts(lobby.groupId, command.courts), queue: [], proposals: [], removed: [] };
}

export function projectRoomEvent(
    event: RoomEvent,
    principalId: string,
    projection?: number | RoomEvent.Projection
): RoomEvent.View {
    const { nowEpochMs, courtDestinations } = typeof projection === 'object'
        ? projection
        : { nowEpochMs: projection, courtDestinations: [] };
    if (event.transferred?.includes(principalId)) { throw new TypeError('Event participation has transferred.'); }
    if (event.removed.includes(principalId)) { throw new TypeError('Event access has ended.'); }
    const courts = event.courts.map((court) => {
        const { groupId, capacity, activity, occurrence, seats } = court;
        const accepted = event.receipts?.some(({ destination }) =>
            destination.courtId === groupId && destination.occurrence === occurrence
        );
        return {
            groupId,
            capacity,
            ...(activity && { activity }),
            occurrence,
            ...projectCourtReadiness(court, courtDestinations, event.closed),
            ...(accepted && { accepted: true as const }),
            availableSeats: event.closed ? 0 : capacity - seats.length
        };
    });
    const handover = visibleEventHandover(event, principalId, nowEpochMs);
    return { ...eveningAward(event,principalId),principalId, isOrganizer: !event.closed && principalId === event.organizerId, handover, ...projectPlayerOffers(event, principalId, nowEpochMs), lobby: event.lobby, closesAt: event.closesAt, revision: event.revision, closed: event.closed, courts,
        ...(event.matchedActivity && { matchedActivity: event.matchedActivity }),
        ...projectPlayerQueue(event, principalId),
        proposals: event.proposals.filter(party => party.players.includes(principalId)) };
}

function applyCommand(input: RoomEvent.ChangeInput): RoomEvent {
    const { event, command, principalId: player } = input;
    switch (command.action) {
        case 'issue-transfer': case 'cancel-transfer': case 'redeem-transfer':
            return changeGuestEventTransfer(input, command);
        case 'offer-handover': case 'accept-handover': case 'cancel-handover':
            return changeEventHandover({ ...input, command });
        case 'set-organizer-successors': {
            const recovery = event.organizerRecovery;
            if (!recovery || player !== event.organizerId) { throw new TypeError('Only the current organizer may designate successors.'); }
            if (recovery.replacementId === command.replacementId && recovery.deputyId === command.deputyId) { return event; }
            return { ...event, organizerWakeAt: input.nowEpochMs, organizerRecovery: { ...recovery, replacementId: command.replacementId,
                deputyId: command.deputyId, policyRevision: event.revision + 1, loss: null } };
        }
        case 'claim-organizer': {
            if (!event.organizerRecovery?.loss || event.organizerRecovery.loss.lossId !== command.lossId) { throw new TypeError('Organizer recovery has changed.'); }
            return { ...clearEventHandover(event), organizerId: player };
        }
        case 'create': throw new TypeError('Event already exists.');
        case 'enable-court-alerts': return enableEventAlerts(event, player, command.subscription);
        case 'disable-court-alerts': return withoutEventAlerts(event, consent => consent.principalId === player && consent.subscription.endpoint === command.endpoint);
        case 'propose': return proposeParty(event, command, player);
        case 'accept': {
            const proposal = event.proposals.find(p => p.id === command.partyId && p.proposalRevision === command.proposalRevision);
            if (!proposal) { throw new TypeError('No matching party invitation.'); }
            return acceptParty(event, proposal, player);
        }
        case 'leave-queue': return { ...event, queue: withoutPlayers(event.queue, [player]),
            proposals: event.proposals.filter(p => !p.players.includes(player)) };
        case 'claim': case 'decline-offer': case 'release': return changeCourt(event, command, player);
        case 'close': return closeEvent(event);
        case 'remove': return removeEventPlayer(event, command.targetId);
        case 'settle': return event;
    }
}

function removeEventPlayer(event: RoomEvent, targetId: string): RoomEvent {
    if (targetId === event.organizerId) {
        throw new TypeError('The organizer cannot be removed.');
    }
    // A redeemed seat belongs to the destination match roster for the entire occurrence.
    if (event.destinations?.some(({ grants }) =>
        grants.some((grant) => grant.principalId === targetId && grant.sessionId !== null)
    )) {
        throw new TypeError('Release the court before removing a player from its match.');
    }

    const remaining = event.handover?.recipientId === targetId ? clearEventHandover(event) : event;
    const withoutOffers = forgetExpiredOffers(forgetGuestTransfer(remaining, targetId), [targetId]);
    return {
        ...withoutEventAlerts(withoutOffers, (consent) => consent.principalId === targetId),
        removed: [...new Set([...event.removed, targetId])],
        queue: withoutPlayers(event.queue, [targetId]),
        proposals: event.proposals.filter((party) => !party.players.includes(targetId)),
        courts: event.courts.map((court) => removeCourtPlayer(court, targetId))
    };
}

/** The service fences membership, organizer permission and the court director in the same write. */
export function changeRoomEvent(input: RoomEvent.ChangeInput): RoomEvent {
    const { event, command, principalId, nowEpochMs } = input;
    const settled = settleOffers(event.handover && nowEpochMs >= event.handover.expiresAt ? clearEventHandover(event) : event, nowEpochMs);
    if (command.action !== 'settle' && (settled.closed || event.removed.includes(principalId) ||
        (event.transferred?.includes(principalId) && command.action !== 'redeem-transfer'))) { throw new TypeError('Event access has ended.'); }
    if ((command.action === 'close' || command.action === 'remove') && principalId !== event.organizerId) { throw new TypeError('Organizer permission required.'); }
    const next = command.action === 'settle' ? settled : offerCourts(applyCommand({ ...input, event: settled }), nowEpochMs);
    if (next === event) { return event; }
    // Expiry can issue several ordered offers before a command stamps its own revision (for example alert consent).
    const commandRevision = command.action === 'settle' ? event.revision + 1 : settled.revision + 1;
    return { ...retainCourtLaunches(retainCurrentGuestTransfers(next, nowEpochMs)),
        ...(next.organizerRecovery && (next.closed || next.organizerId !== event.organizerId) &&
            { organizerRecovery: { ...next.organizerRecovery, loss: null } }), revision: Math.max(commandRevision, next.revision) };
}
