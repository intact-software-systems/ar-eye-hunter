import {
    acceptParty,
    proposeParty,
    withoutPlayers
} from './room-event-parties.ts';
import { decodeEventRecoveryPolicy, type EventOrganizerRecovery } from './event-organizer-recovery.ts';
import {
    changeGuestEventTransfer,
    forgetGuestTransfer,
    retainCurrentGuestTransfers
} from './room-event-guest-transfer.ts';
import type { MatchSide } from '../matchmaking/match-side.ts';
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
    assertCourtCapacity,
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
import { assertValidRallarRouteId } from '../rallar-validation.ts';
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
    export interface View {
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
        readonly courts: readonly (CourtSetup & { readonly occurrence: number; readonly availableSeats: number })[];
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
        | { readonly action: 'release'; readonly activity?: string; readonly groupId: string; readonly occurrence: number; readonly requeue: boolean }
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
    const ids = new Set([lobby.groupId]);
    const courts = command.courts.map(({ groupId, capacity, activity }) => {
        assertValidRallarRouteId(groupId);
        assertCourtCapacity(capacity);
        if (ids.has(groupId)) { throw new TypeError('An event needs distinct lobby and court identities.'); }
        ids.add(groupId);
        return { groupId, capacity, occurrence: 1, seats: [], ...(activity !== undefined && { activity: assertValidRallarRouteId(activity) }) };
    });
    const activities = [...new Set(courts.flatMap(court => court.activity ? [court.activity] : []))];
    if (activities.length && courts.some(court => !court.activity)) throw new TypeError('Choose an activity for each court.');
    return { lobby, organizerId, ...(activities.length && { activities }), ...(input.guestHosted && { guestHosted: input.guestHosted }), ...(command.organizerRecovery && { organizerWakeAt: nowEpochMs, organizerRecovery: { ...decodeEventRecoveryPolicy(command.organizerRecovery), policyRevision: 1, loss: null } }), createdAt: nowEpochMs, emptyReturnWindowMs, closesAt: command.closesAt, revision: 1, claimWindowMs, closed: false,
        courts, queue: [], proposals: [], removed: [] };
}

export function projectRoomEvent(event: RoomEvent, principalId: string, nowEpochMs?: number): RoomEvent.View {
    if (event.transferred?.includes(principalId)) { throw new TypeError('Event participation has transferred.'); }
    if (event.removed.includes(principalId)) { throw new TypeError('Event access has ended.'); }
    const courts = event.courts.map(({ groupId, capacity, activity, occurrence, seats }) =>
        ({ groupId, capacity, ...(activity && { activity }), occurrence, availableSeats: event.closed ? 0 : capacity - seats.length }));
    const handover = visibleEventHandover(event, principalId, nowEpochMs);
    return { principalId, isOrganizer: !event.closed && principalId === event.organizerId, handover, ...projectPlayerOffers(event, principalId, nowEpochMs), lobby: event.lobby, closesAt: event.closesAt, revision: event.revision, closed: event.closed, courts,
        ...(event.matchedActivity && { matchedActivity: event.matchedActivity }),
        queue: event.queue.find(party => party.players.includes(principalId)) ?? null,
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
        case 'remove': {
            if (command.targetId === event.organizerId) { throw new TypeError('The organizer cannot be removed.'); }
            const remaining = event.handover?.recipientId === command.targetId ? clearEventHandover(event) : event;
            return { ...withoutEventAlerts(forgetExpiredOffers(forgetGuestTransfer(remaining, command.targetId), [command.targetId]), consent => consent.principalId === command.targetId), removed: [...new Set([...event.removed, command.targetId])],
                queue: withoutPlayers(event.queue, [command.targetId]), proposals: event.proposals.filter(p => !p.players.includes(command.targetId)),
                courts: event.courts.map(court => removeCourtPlayer(court, command.targetId)) };
        }
        case 'settle': return event;
    }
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
    return { ...retainCurrentGuestTransfers(next, nowEpochMs),
        ...(next.organizerRecovery && (next.closed || next.organizerId !== event.organizerId) &&
            { organizerRecovery: { ...next.organizerRecovery, loss: null } }), revision: Math.max(commandRevision, next.revision) };
}
