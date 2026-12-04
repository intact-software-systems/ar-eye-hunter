import { StandbyActions } from './live-standby/standby-actions.tsx';
import { SessionAttendancePanel } from './live-standby/session-attendance-panel.tsx';
import { StandbyInvitation } from './live-standby/standby-invitation.tsx';
import { lazy, Suspense } from 'react';
import type { EventPushSubscription } from '@shared/api/room-events/room-event-alerts.ts';
import { openedSeatOffer } from '@shared-web/browser/rooms/sessions/seat-alert-notification.ts';
import type { GroupSessionPreview } from '@shared/api/group-sessions/group-session-schedule.ts';

const SeatAlerts = lazy(async () => ({ default: (await import('./scheduled-seat-alert-controls.tsx')).ScheduledSeatAlertControls }));

export interface ScheduledBookingActionsProps {
    readonly session: GroupSessionPreview;
    readonly busy: boolean;
    readonly guest?: boolean;
    readonly setAlerts: (subscription: EventPushSubscription | null) => Promise<void>;
    readonly decide: (action: 'reserve' | 'wait' | 'accept-offer' | 'withdraw' | 'reconfirm' | 'confirm-standby' | 'accept-standby' | 'start-session') => void;
}

/** The same booking and waitlist choices appear before and after sign-in. */
export function ScheduledBookingActions({ session, busy, guest, decide, setAlerts }: ScheduledBookingActionsProps) {
    const { participation, timing } = session;
    const open = timing.phase !== 'cancelled' && timing.phase !== 'reservations-expired';
    const available = participation === 'none' || participation === 'transferred' || participation === 'offer-expired';
    const canWait = open && session.admissionDenial === 'group-full';
    const opened = openedSeatOffer(new URL(location.href), session.roomRef);
    const expiredLaunch = opened !== null && opened !== session.offer?.revision &&
        participation !== 'reserved' && participation !== 'admitted' && participation !== 'standby-accepted';
    const live = session.standbyOpen !== undefined;
    return <>
        <SessionAttendancePanel session={session} busy={busy} start={() => decide('start-session')} />
        {timing.phase === 'upcoming' && <StandbyInvitation enabled={Boolean(session.schedule.liveStandby)} />}
        {(participation === 'offer-expired' || expiredLaunch) && <p>Your earlier seat offer expired.</p>}
        {live && <StandbyActions session={session} busy={busy} decide={decide} available={available} expiredLaunch={expiredLaunch} />}
        {available && !live && <>
            <button type="button" disabled={busy || !session.canReserve} onClick={() => decide('reserve')}>{guest ? 'Reserve as a guest' : 'Reserve a seat'}</button>
            {canWait && <button type="button" disabled={busy} onClick={() => decide('wait')}>Join waitlist</button>}
        </>}
        {(participation === 'waiting' || participation === 'offered' || participation === 'standby-waiting' || participation === 'standby-offered') && <Suspense fallback={null}>
            <SeatAlerts key={session.schedule.revision} disabled={busy} decide={setAlerts} />
        </Suspense>}
        {participation === 'waiting' && !live && <p>You are on the waitlist.</p>}
        {participation === 'offered' && session.offer && <>
            <p>Your seat is held until {new Date(session.offer.expiresAtEpochMs).toLocaleString()}.</p>
            <button type="button" disabled={busy || !open} onClick={() => decide('accept-offer')}>Accept seat offer</button>
        </>}
        {participation === 'needs-confirmation' && <>
            {session.reconfirmByEpochMs !== undefined && <p>Reconfirm by {new Date(session.reconfirmByEpochMs).toLocaleString()}.</p>}
            <button type="button" disabled={busy || !open} onClick={() => decide('reconfirm')}>Confirm new time</button>
        </>}
        {participation === 'standby-waiting' || participation === 'standby-offered' || participation === 'standby-accepted' ?
            <button type="button" disabled={busy} onClick={() => decide('withdraw')}>{
                participation === 'standby-waiting' ? 'Leave standby' : participation === 'standby-offered' ? 'Decline offer' : 'Release seat'
            }</button> : (participation === 'reserved' || participation === 'needs-confirmation' || participation === 'offered' || participation === 'waiting') &&
            <button type="button" disabled={busy} onClick={() => decide('withdraw')}>{participation === 'offered' ? 'Decline seat offer' :
                participation === 'waiting' ? 'Leave waitlist' : guest ? 'Withdraw guest reservation' : 'Cancel reservation'}</button>}
    </>;
}
