import { assertOpposingQueueEntry } from './opposing-courts.ts';
import { forgetExpiredOffers, playerOffer } from './room-event-courts.ts';
import { retireQueueTransferCodes } from './room-event-guest-transfer.ts';
import type { RoomEvent } from './room-event.ts';

export function projectPlayerQueue(
    event: RoomEvent,
    principalId: string
): Pick<RoomEvent.View, 'queue' | 'queuePosition'> {
    const queue = event.queue.find((party) => party.players.includes(principalId)) ?? null;
    if (!queue?.activity) {
        return { queue };
    }
    const waiting = event.queue.filter((party) => party.activity === queue.activity);
    return { queue, queuePosition: waiting.indexOf(queue) + 1 };
}

export function withoutPlayers(queue: readonly RoomEvent.Party[], leaving: readonly string[]): RoomEvent.Party[] {
    return queue.map((party) => ({
        ...party,
        players: party.players.filter((player) => !leaving.includes(player))
    }))
        .filter((party) => party.players.length > 0);
}

export function acceptParty(event: RoomEvent, proposal: RoomEvent.Proposal, player: string): RoomEvent {
    if (!proposal.players.includes(player)) {
        throw new TypeError('Player was not invited into this party.');
    }
    if (proposal.accepted.includes(player)) {
        return event;
    }
    if (playerOffer(event, player)) {
        throw new TypeError('Resolve the current court assignment before joining a party.');
    }
    if (
        !event.courts.some((court) => court.activity === proposal.activity && court.capacity >= proposal.players.length)
    ) {
        throw new TypeError('The requested activity is no longer available.');
    }
    const accepted = [...proposal.accepted, player];
    if (accepted.length < proposal.players.length) {
        return { ...event, proposals: event.proposals.map((p) => p.id === proposal.id ? { ...p, accepted } : p) };
    }
    if (proposal.accepted.some((id) => playerOffer(event, id))) {
        throw new TypeError('A party member has an outstanding assignment.');
    }
    return {
        ...retireQueueTransferCodes(forgetExpiredOffers(event, proposal.players), proposal.players),
        queue: [...withoutPlayers(event.queue, proposal.players), {
            id: proposal.id,
            players: proposal.players,
            ...(proposal.activity && { activity: proposal.activity })
        }],
        proposals: event.proposals.filter((p) =>
            p.id !== proposal.id && !p.accepted.some((id) => proposal.players.includes(id))
        )
    };
}

export function proposeParty(
    event: RoomEvent,
    command: Extract<RoomEvent.Command, { action: 'propose'; }>,
    player: string
): RoomEvent {
    const { players, partyId } = command;
    if (event.opposingInvitationId) {
        assertOpposingQueueEntry(players);
    }
    if (
        !players.includes(player) || new Set(players).size !== players.length ||
        players.some((id) => event.removed.includes(id))
    ) {
        throw new TypeError('Invalid event party.');
    }
    if (
        event.proposals.some((p) => p.id === partyId) || event.queue.some((p) => p.id === partyId) ||
        event.courts.some((court) => court.seats.some((seat) => seat.partyId === partyId))
    ) {
        throw new TypeError('Party identity is already in use.');
    }
    const proposal = {
        ...(command.activity && { activity: command.activity }),
        id: partyId,
        players,
        accepted: [],
        proposalRevision: event.revision + 1
    };
    return acceptParty({ ...event, proposals: [...event.proposals, proposal] }, proposal, player);
}
