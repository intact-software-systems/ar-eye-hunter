import { assertGuestTransport } from '../../group-state/mutation/membership/group-guest-admission.ts';
import type { RoomChange, RoomChangeRead } from './compute-event-room-change.ts';
import type { EventRoomAccessEffects } from './event-room-access-effects.ts';

/** Court claims bind a separate session. Lobby handoff preserves the source's original lease. */
export function eventParticipantLease(
    input: EventRoomAccessEffects.Input,
    change: Extract<RoomChange, { principal: string; }>,
    data: RoomChangeRead
) {
    const { read, facts } = data;
    const destination = read.group?.value.eventRoom?.destination;
    const transport = change.kind === 'admit' ? input.guestTransport : undefined;
    if (change.kind === 'admit') {
        const redemption = input.command.action === 'redeem-transfer' && data.ref.groupId === input.lobbyRef.groupId;
        if (
            redemption && ((read.targetMember?.status === 'active' && !read.targetMember.guestLease) ||
                (read.targetMember?.status === 'banned' && !input.before?.transferred?.includes(change.principal)))
        ) {
            throw new TypeError('The receiving guest is already admitted or cannot join the event.');
        }
        if (
            (!redemption && !destination && input.command.action !== 'claim') ||
            change.principal !== input.actor?.principalId ||
            Boolean(transport) !== Boolean(input.actorGuestLease) ||
            (input.actorGuestLease && input.actorGuestLease.expiresAtEpochMs <= facts.attemptAtEpochMs)
        ) {
            throw new TypeError('Court claim requires the accepting player’s current event admission.');
        }
        if (transport) {
            assertGuestTransport(transport);
        }
    }
    const lease = transport && input.actorGuestLease && {
        admittedAtEpochMs: input.actorGuestLease.admittedAtEpochMs,
        expiresAtEpochMs: input.actorGuestLease.expiresAtEpochMs,
        ...(input.actorGuestLease.displayName && { displayName: input.actorGuestLease.displayName }),
        ...((input.command.action === 'claim' || destination) && { courtSessionId: transport.sessionId })
    };
    return { lease, transport };
}
