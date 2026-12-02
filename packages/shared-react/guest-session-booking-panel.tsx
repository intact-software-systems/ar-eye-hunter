import { ScheduledBookingActions } from './scheduled-booking-actions.tsx';
import { useGuestBookingActions, type GuestSessionBookingProps } from './use-guest-booking-actions.ts';

/** Render with a key scoped to the saved destination. */
export function GuestSessionBookingPanel(props: GuestSessionBookingProps) {
    const { busy, booking, preview, decide, transferable, code, enteredCode, setEnteredCode, error, refresh } = useGuestBookingActions(props);
    if (!preview && !error) return null;
    return <section className="panel stack" aria-label="Guest reservation">
        {preview && <>
            <h4>{preview.displayName}</h4>
            <p>Starts {new Date(preview.schedule.startsAtEpochMs).toLocaleString()}</p>
            {preview.participation === 'reserved' || preview.participation === 'admitted' ? <>
                <p>Your lobby seat is reserved.</p>
                <button type="button" disabled={busy || !preview.canEnter} onClick={() => void decide('claim')}>Claim my lobby seat</button>
            </> : <>
                {preview.participation === 'transferred' && <p>Your place moved to another browser.</p>}
                {preview.participation === 'needs-confirmation' && <p>The organizer changed the schedule. Review the new time to reserve again.</p>}
                <p>{preview.timing.phase === 'cancelled' ? 'The organizer cancelled this session.'
                    : preview.timing.phase === 'reservations-expired' ? 'The reservation deadline has passed.'
                    : 'Return in this browser to claim your seat.'}</p>
            </>}
            <ScheduledBookingActions setAlerts={subscription => booking.setAlerts(preview.schedule.revision, subscription)} session={preview} busy={busy} guest decide={action => void decide(action)} />
            {transferable ? <>
                    <button type="button" disabled={busy} onClick={() => void decide('issue')}>{code ? 'Get a new code' : 'Get transfer code'}</button>
                    {code && <output aria-label="Your transfer code">{code}</output>}
                    <button type="button" disabled={busy} onClick={() => void decide('cancel')}>Cancel transfer code</button>
            </> : preview.participation !== 'admitted' && <>
                <label>Enter transfer code<input value={enteredCode} autoCapitalize="characters" autoComplete="off"
                    onChange={event => setEnteredCode(event.currentTarget.value)} /></label>
                <button type="button" disabled={busy || !enteredCode.trim()} onClick={() => void decide('redeem')}>Transfer my place</button>
            </>}
        </>}
        {error && <p role="alert">{error}</p>}
        <button type="button" disabled={busy} onClick={() => refresh.current()}>Refresh availability</button>
    </section>;
}
