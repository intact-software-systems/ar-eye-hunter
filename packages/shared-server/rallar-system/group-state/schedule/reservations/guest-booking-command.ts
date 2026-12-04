import type { GroupSessionChange } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { EventPushSubscription } from '@shared/api/room-events/room-event-alerts.ts';
import { isGuestTransferCommand, type GuestTransferCommand } from '@shared/api/room-guests/guest-transfer-command.ts';
import { computeSha256CanonicalJson } from '../../../protocol/compute-sha256-canonical-json.ts';
import type { GroupMutationCommand } from '../../mutation/group-mutation-contracts.ts';
import type { GroupGuestAdmission } from '../../mutation/membership/group-guest-admission.ts';

export type GuestBookingCommand =
    & Pick<GroupSessionChange, 'previousSeatRoom' | 'previousStandbyRoom'>
    & {
        readonly roomRef: GroupRef;
        readonly principalId: string;
        readonly expectedScheduleRevision: number;
        readonly requestId: string;
    }
    & (
        | GuestTransferCommand
        | { readonly action: 'reserve' | 'withdraw' | 'wait' | 'reconfirm' | 'confirm-standby' | 'start-session' | 'disable-seat-alerts'; }
        | { readonly action: 'enable-seat-alerts'; readonly subscription: EventPushSubscription; }
        | { readonly action: 'accept-offer' | 'accept-standby'; readonly offerRevision: number; }
        | { readonly action: 'claim'; readonly guestTransport: GroupGuestAdmission.Transport; }
    );

export function toGuestBookingCommand(booking: GuestBookingCommand): GroupMutationCommand {
    const requestId = computeSha256CanonicalJson({
        room: booking.roomRef,
        principalId: booking.principalId,
        requestId: booking.requestId
    });
    const identity = { aggregateRef: booking.roomRef, requestId, commandId: 'guest-booking:' + requestId };
    const actor = { actorPrincipalId: null, actorSessionId: null, reason: null };
    if (booking.action === 'claim') {
        return {
            ...identity,
            operation: 'joinGroup',
            targetPrincipalId: booking.principalId,
            input: {
                ...actor,
                participation: 'player',
                inviteToken: null,
                joinCode: null,
                guestTransport: booking.guestTransport,
                guestBookingRevision: booking.expectedScheduleRevision
            }
        };
    }
    const decision = booking.action === 'issue-transfer'
        ? { action: booking.action, transferDigest: booking.transferDigest, windowMs: booking.windowMs }
        : booking.action === 'redeem-transfer'
        ? { action: booking.action, transferDigest: booking.transferDigest }
        : booking.action === 'enable-seat-alerts'
        ? { action: booking.action, subscription: booking.subscription }
        : booking.action === 'accept-offer' || booking.action === 'accept-standby'
        ? { action: booking.action, offerRevision: booking.offerRevision }
        : { action: booking.action };
    return {
        ...identity,
        operation: 'changeGroupSession',
        input: {
            ...actor,
            ...decision,
            ...(booking.previousSeatRoom && { previousSeatRoom: booking.previousSeatRoom }),
            ...(booking.previousStandbyRoom && { previousStandbyRoom: booking.previousStandbyRoom }),
            startsAtEpochMs: null,
            expectedScheduleRevision: booking.expectedScheduleRevision,
            actorPrincipalId: booking.principalId
        }
    };
}

export function assertGuestBookingCommand(command: GroupMutationCommand): void {
    if (
        command.operation !== 'changeGroupSession' || command.input.actorSessionId !== null ||
        !/^guest-[a-f0-9]{64}$/.test(command.input.actorPrincipalId ?? '') ||
        (!isGuestTransferCommand(command.input.action) &&
            !['enable-seat-alerts', 'disable-seat-alerts', 'reserve', 'withdraw', 'reconfirm', 'wait', 'accept-offer', 'confirm-standby', 'accept-standby', 'start-session']
                .includes(command.input.action))
    ) {
        throw new TypeError('A guest booking requires a scoped identity and reservation decision.');
    }
}
