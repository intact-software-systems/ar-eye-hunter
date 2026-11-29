import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupSessionPreview } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { BrowserActivity } from '@shared-web/browser/browser-activity.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import { GuestSessionBooking } from '@shared-web/browser/rooms/sessions/guest-session-booking.ts';
import { useEffect, useRef, useState } from 'react';

/** Render with a key scoped to the saved destination. Guests review a time before granting any game access. */
export function GuestSessionBookingPanel({ room, entry }: { readonly room: GroupRef; readonly entry: RallarRoomEntry }) {
    const [booking] = useState(() => new GuestSessionBooking(room));
    const [preview, setPreview] = useState<GroupSessionPreview | null>(null);
    const [readError, setReadError] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [code, setCode] = useState('');
    const [enteredCode, setEnteredCode] = useState('');
    const mutation = useRef<AbortController | null>(null);
    const refresh = useRef<() => void>(() => {});

    useEffect(() => {
        const lifetime = new AbortController();
        const activity = new BrowserActivity();
        let stopWatch: (() => void) | undefined;
        let reading = false;
        let pending = false;
        async function read(): Promise<void> {
            if (reading) { pending = true; return; }
            reading = true;
            do {
                pending = false;
                try {
                    const view = await booking.preview(lifetime.signal);
                    if (!lifetime.signal.aborted) {
                        setPreview(view);
                        if (view && !stopWatch) stopWatch = booking.watch(refresh.current);
                        if (!view) {
                            stopWatch?.();
                            stopWatch = undefined;
                        }
                        if (view?.participation !== 'reserved') setCode('');
                        setReadError(null);
                    }
                } catch (failure) {
                    if (!lifetime.signal.aborted) setReadError(toError(failure).message);
                }
            } while (pending && !lifetime.signal.aborted);
            reading = false;
        }
        refresh.current = () => void read();
        const stopActivity = activity.onChange(() => { if (activity.isActive()) void read(); });
        void read();
        return () => {
            lifetime.abort();
            mutation.current?.abort();
            refresh.current = () => {};
            stopWatch?.();
            stopActivity();
        };
    }, [booking]);

    async function decide(action: 'reserve' | 'withdraw' | 'claim' | 'issue' | 'cancel' | 'redeem') {
        if (!preview || mutation.current) return;
        const controller = new AbortController();
        mutation.current = controller;
        setBusy(true);
        setError(null);
        const revision = preview.schedule.revision;
        try {
            switch (action) {
            case 'claim': {
                const access = await booking.claim(revision, controller.signal);
                controller.signal.throwIfAborted();
                await rallar.auth.activateGuest({ room, access, username: 'Guest' });
                // Activating a guest can unmount this panel. Entry still owns the selected destination.
                const destination = entry.getState().destination;
                if (destination && isSameGroupRef(destination.roomRef, room)) entry.enterScheduledLobby();
                break;
            }
            case 'issue': {
                const issued = await booking.issueTransfer(revision, controller.signal);
                if (!controller.signal.aborted) setCode(issued);
                break;
            }
            case 'cancel':
                await booking.cancelTransfer(revision, controller.signal);
                if (!controller.signal.aborted) setCode('');
                break;
            case 'redeem':
                await booking.redeemTransfer(enteredCode, revision, controller.signal);
                if (!controller.signal.aborted) setEnteredCode('');
                break;
            default:
                await booking.change(action, revision, controller.signal);
            }
        } catch (failure) {
            if (!controller.signal.aborted) setError(toError(failure).message);
        } finally {
            mutation.current = null;
            if (!controller.signal.aborted) {
                setBusy(false);
                refresh.current();
            }
        }
    }
    if (!preview && !error && !readError) return null;
    return <section className="panel stack" aria-label="Guest reservation">
        {preview && <>
            <h4>{preview.displayName}</h4>
            <p>Starts {new Date(preview.schedule.startsAtEpochMs).toLocaleString()}</p>
            {preview.participation === 'reserved' || preview.participation === 'admitted' ? <>
                <p>Your lobby seat is reserved.</p>
                <button type="button" disabled={busy || !preview.canEnter} onClick={() => void decide('claim')}>Claim my lobby seat</button>
                {preview.participation === 'reserved' && <>
                    <button type="button" disabled={busy} onClick={() => void decide('withdraw')}>Withdraw guest reservation</button>
                    <button type="button" disabled={busy} onClick={() => void decide('issue')}>{code ? 'Get a new code' : 'Get transfer code'}</button>
                    {code && <output aria-label="Your transfer code">{code}</output>}
                    <button type="button" disabled={busy} onClick={() => void decide('cancel')}>Cancel transfer code</button>
                </>}
            </> : <>
                {preview.participation === 'transferred' && <p>Your place moved to another browser.</p>}
                {preview.participation === 'needs-confirmation' && <p>The organizer changed the schedule. Review the new time to reserve again.</p>}
                <p>{preview.timing.phase === 'cancelled' ? 'The organizer cancelled this session.'
                    : preview.timing.phase === 'reservations-expired' ? 'The reservation deadline has passed.'
                    : 'Return in this browser to claim your seat.'}</p>
                <button type="button" disabled={busy || !preview.canReserve} onClick={() => void decide('reserve')}>Reserve as a guest</button>
                <label>Enter transfer code<input value={enteredCode} autoCapitalize="characters" autoComplete="off"
                    onChange={event => setEnteredCode(event.currentTarget.value)} /></label>
                <button type="button" disabled={busy || !enteredCode.trim()} onClick={() => void decide('redeem')}>Transfer my place</button>
            </>}
        </>}
        {(error || readError) && <p role="alert">{error || readError}</p>}
        <button type="button" disabled={busy} onClick={() => refresh.current()}>Refresh availability</button>
    </section>;
}
