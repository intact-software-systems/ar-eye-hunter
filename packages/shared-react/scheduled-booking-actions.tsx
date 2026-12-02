import { SessionAttendancePanel } from './session-attendance-panel.tsx';
import { StandbyInvitation } from './standby-invitation.tsx';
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
    const mayConfirm = session.standbyOpen && (available || participation === 'waiting') &&
        (session.admissionDenial === null || session.admissionDenial === 'group-full');
    return <>
        <SessionAttendancePanel session={session} busy={busy} start={() => decide('start-session')} />
        {timing.phase === 'upcoming' && <StandbyInvitation enabled={Boolean(session.schedule.liveStandby)} />}
        {(participation === 'offer-expired' || expiredLaunch) && <p>Your earlier seat offer expired.</p>}
        {mayConfirm && <>
            {session.previousStandbyRoom && <p>Confirming releases your standby place in {session.previousStandbyRoom.groupId}.</p>}
            <button type="button" disabled={busy} onClick={() => decide('confirm-standby')}>{
                session.previousStandbyRoom ? 'Switch standby' : participation === 'waiting' ? 'Confirm standby' :
                    participation === 'offer-expired' || expiredLaunch ? 'Rejoin standby' : 'Join standby'
            }</button>
        </>}
        {live && !session.standbyOpen && <p>Standby is closed.</p>}
        {participation === 'standby-waiting' && <p>You are on standby.</p>}
        {participation === 'standby-offered' && session.offer && <>
            <p>Your standby offer expires at {new Date(session.offer.expiresAtEpochMs).toLocaleString()}.</p>
            {session.previousSeatRoom && <p>Accepting releases your seat in {session.previousSeatRoom.groupId}.</p>}
            <button type="button" disabled={busy || !session.standbyOpen} onClick={() => decide('accept-standby')}>Accept seat</button>
        </>}
        {participation === 'standby-accepted' && session.entryByEpochMs !== undefined &&
            <p>Your standby seat is held for entry until {new Date(session.entryByEpochMs).toLocaleString()}.</p>}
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
