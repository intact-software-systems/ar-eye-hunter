import type { ScheduledBookingActionsProps } from '../scheduled-booking-actions.tsx';

interface StandbyActionsProps extends Pick<ScheduledBookingActionsProps, 'session' | 'busy' | 'decide'> {
    readonly available: boolean;
    readonly expiredLaunch: boolean;
}

export function StandbyActions({ session, busy, decide, available, expiredLaunch }: StandbyActionsProps) {
    const { participation } = session;
    const mayConfirm = session.standbyOpen && (available || participation === 'waiting') &&
        (session.admissionDenial === null || session.admissionDenial === 'group-full');
    return (
        <>
            {mayConfirm && (
                <>
                    {session.previousStandbyRoom && (
                        <p>Confirming releases your standby place in {session.previousStandbyRoom.groupId}.</p>
                    )}
                    <button type="button" disabled={busy} onClick={() => decide('confirm-standby')}>
                        {session.previousStandbyRoom ? 'Switch standby' : participation === 'waiting'
                            ? 'Confirm standby'
                            : participation === 'offer-expired' || expiredLaunch
                            ? 'Rejoin standby'
                            : 'Join standby'}
                    </button>
                </>
            )}
            {session.standbyOpen === false && <p>Standby is closed.</p>}
            {participation === 'standby-waiting' && <p>You are on standby.</p>}
            {participation === 'standby-offered' && session.offer && (
                <>
                    <p>Your standby offer expires at {new Date(session.offer.expiresAtEpochMs).toLocaleString()}.</p>
                    {session.previousSeatRoom && (
                        <p>Accepting releases your seat in {session.previousSeatRoom.groupId}.</p>
                    )}
                    <button
                        type="button"
                        disabled={busy || !session.standbyOpen}
                        onClick={() => decide('accept-standby')}
                    >
                        Accept seat
                    </button>
                </>
            )}
            {participation === 'standby-accepted' && session.entryByEpochMs !== undefined &&
                <p>Your standby seat is held for entry until {new Date(session.entryByEpochMs).toLocaleString()}.</p>}
        </>
    );
}
