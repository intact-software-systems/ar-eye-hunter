import type { GroupSessionPreview } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GroupSessionReservations } from './reservations/group-session-reservations.ts';

interface PrivateSessionParticipationInput {
    readonly principalId: string;
    readonly reservations: GroupSessionReservations;
    readonly transferred: boolean;
    readonly admitted: boolean;
    readonly reserved: boolean;
    readonly expired: boolean;
    readonly nowEpochMs: number;
}

/** An offer or reconfirmation deadline belongs only to the principal who can act on it. */
export function privateSessionParticipation(
    { principalId, reservations, transferred, admitted, reserved, expired, nowEpochMs }:
        PrivateSessionParticipationInput
): Pick<GroupSessionPreview, 'participation' | 'offer' | 'reconfirmByEpochMs'> {
    if (admitted) {
        return { participation: 'admitted' };
    }
    if (reserved && !expired) {
        return { participation: 'reserved' };
    }
    if (transferred) {
        return { participation: 'transferred' };
    }
    const waiter = reservations.waitlist?.find((row) => row.principalId === principalId);
    if (!waiter) {
        return { participation: 'none' };
    }
    switch (waiter.state) {
        case 'offered':
            return expired || waiter.expiresAtEpochMs <= nowEpochMs
                ? { participation: 'offer-expired' }
                : {
                    participation: 'offered',
                    offer: { revision: waiter.revision, expiresAtEpochMs: waiter.expiresAtEpochMs }
                };
        case 'expired':
            return { participation: 'offer-expired' };
        case 'waiting':
            return {
                participation: !expired && (waiter.eligibleUntilEpochMs ?? Infinity) > nowEpochMs ? 'waiting' : 'none'
            };
        case 'reconfirm-holder':
        case 'reconfirm-waiter':
            return expired || waiter.expiresAtEpochMs <= nowEpochMs
                ? { participation: 'none' }
                : { participation: 'needs-confirmation', reconfirmByEpochMs: waiter.expiresAtEpochMs };
    }
}
