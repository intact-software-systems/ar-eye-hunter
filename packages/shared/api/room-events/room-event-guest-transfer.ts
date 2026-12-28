import type { GuestTransferCommand } from '../room-guests/guest-transfer-command.ts';
import { withoutEventAlerts } from './room-event-alerts.ts';
import { forgetExpiredOffers, playerOffer } from './room-event-courts.ts';
import type { RoomEvent } from './room-event.ts';

function transferableParty(event: RoomEvent, player: string): string | undefined {
    const offer = playerOffer(event, player);
    if (offer) return offer.deadline === null ? undefined : offer.partyId;
    return event.queue.find(party => party.players.includes(player))?.id ??
        event.expiredOffers?.find(entry => entry.principalId === player)?.offer.partyId;
}

function withTransfers(event: RoomEvent, transfers: readonly RoomEvent.GuestTransfer[]): RoomEvent {
    const { guestTransfers, ...rest } = event;
    return transfers.length ? { ...rest, guestTransfers: transfers } : rest;
}

/** Final party consent creates a new queue participation, even when its caller reuses a prior party name. */
export function retireQueueTransferCodes(event: RoomEvent, players: readonly string[]): RoomEvent {
    if (!event.guestTransfers) return event;
    const retained = event.guestTransfers.filter(code => !players.includes(code.principalId));
    return retained.length === event.guestTransfers.length ? event : withTransfers(event, retained);
}

/** A code follows its original party through allocation and expiry, until play, departure or requeue. */
export function retainCurrentGuestTransfers(event: RoomEvent, now: number): RoomEvent {
    if (!event.guestTransfers) return event;
    const retained = event.guestTransfers.filter(candidate => !event.closed && candidate.expiresAtEpochMs > now &&
        candidate.partyId === transferableParty(event, candidate.principalId));
    return retained.length === event.guestTransfers.length ? event : withTransfers(event, retained);
}

export function changeGuestEventTransfer({ event, principalId: player, nowEpochMs: now }: RoomEvent.ChangeInput, command: GuestTransferCommand): RoomEvent {
    const pending = event.guestTransfers ?? [];
    if (command.action === 'redeem-transfer') {
        const source = pending.find(candidate => candidate.digest === command.transferDigest && candidate.expiresAtEpochMs > now);
        if (!source || transferableParty(event, source.principalId) !== source.partyId) throw new TypeError('Event transfer is unavailable.');
        if (source.principalId === player || playerOffer(event, player) || event.queue.some(party => party.players.includes(player)) || event.proposals.some(p => p.accepted.includes(player))) {
            throw new TypeError('The receiving player already has a place.');
        }
        const receiving = forgetExpiredOffers(event, [player]);
        return movePlayer(withTransfers(receiving, pending.filter(candidate => candidate !== source && candidate.principalId !== player)), source.principalId, player);
    }
    const remaining = pending.filter(candidate => candidate.principalId !== player);
    if (command.action === 'cancel-transfer') return remaining.length === pending.length ? event : withTransfers(event, remaining);
    const partyId = transferableParty(event, player);
    if (!partyId || player === event.organizerId) throw new TypeError('A waiting guest or court offer is required.');
    if (pending.some(candidate => candidate.digest === command.transferDigest)) throw new TypeError('Transfer code unavailable.');
    return withTransfers(event, [...remaining, { principalId: player, partyId, digest: command.transferDigest,
        expiresAtEpochMs: now + Math.min(command.windowMs, event.closesAt - now) }]);
}

function movePlayer(event: RoomEvent, previous: string, next: string): RoomEvent {
    const replace = (id: string) => id === previous ? next : id;
    return { ...withoutEventAlerts(event, consent => consent.principalId === previous || consent.principalId === next),
        transferred: [...(event.transferred ?? []).filter(id => id !== next), previous],
        ...(event.guestClaims && { guestClaims: event.guestClaims.map(row => ({ ...row, principalId: replace(row.principalId) })) }),
        queue: event.queue.map(party => ({ ...party, players: party.players.map(replace) })),
        // A proposal naming both devices cannot preserve its distinct players and consent after the move.
        proposals: event.proposals.filter(party => !(party.players.includes(previous) && party.players.includes(next))).map(party => ({ ...party, players: party.players.map(replace), accepted: party.accepted.map(replace) })),
        courts: event.courts.map(court => ({ ...court, seats: court.seats.map(seat => ({ ...seat, principalId: replace(seat.principalId) })) })),
        ...(event.expiredOffers && { expiredOffers: event.expiredOffers.map(entry => ({ ...entry, principalId: replace(entry.principalId) })) }) };
}

/** An organizer's removal replaces the historical move and prevents a transfer back to this device. */
export function forgetGuestTransfer(event: RoomEvent, principalId: string): RoomEvent {
    if (!event.transferred?.includes(principalId)) return event;
    const { transferred, ...rest } = event;
    const remaining = transferred.filter(id => id !== principalId);
    return remaining.length ? { ...rest, transferred: remaining } : rest;
}

export function assertStoredGuestTransfers(event: RoomEvent): void {
    if (event.transferred && !event.transferred.length) throw new TypeError('Expected transferred players.');
    const codes = event.guestTransfers;
    if (!codes) return;
    const digestCount = new Set(codes.map(code => code.digest)).size;
    const principalCount = new Set(codes.map(code => code.principalId)).size;
    if (event.closed || !codes.length || digestCount !== codes.length || principalCount !== codes.length ||
        codes.some(code => code.expiresAtEpochMs > event.closesAt || code.partyId !== transferableParty(event, code.principalId))) {
        throw new TypeError('Inconsistent stored event transfers.');
    }
}
