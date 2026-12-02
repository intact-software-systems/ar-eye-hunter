import { useGuestBookingPreview } from './use-guest-booking-preview.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import { GuestSessionBooking } from '@shared-web/browser/rooms/sessions/guest-session-booking.ts';
import { useEffect, useRef, useState } from 'react';

export interface GuestSessionBookingProps { readonly room: GroupRef; readonly entry: RallarRoomEntry; }

/** Owns the pending decision for the scoped browser visit, including claim and transfer recovery. */
export function useGuestBookingActions({ room, entry }: GuestSessionBookingProps) {
    const [booking] = useState(() => new GuestSessionBooking(room));
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [code, setCode] = useState('');
    const [enteredCode, setEnteredCode] = useState('');
    const mutation = useRef<AbortController | null>(null);
    const { preview, readError, refresh } = useGuestBookingPreview(booking);
    useEffect(() => () => mutation.current?.abort(), []);
    const transferable = preview?.participation === 'reserved' || preview?.participation === 'offered' || preview?.participation === 'waiting';
    useEffect(() => { if (!transferable) setCode(''); }, [transferable]);

    async function decide(action: 'reserve' | 'wait' | 'accept-offer' | 'reconfirm' | 'withdraw' | 'claim' | 'issue' | 'cancel' | 'redeem') {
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
            case 'accept-offer':
                if (preview.offer) await booking.acceptOffer(revision, preview.offer.revision, controller.signal);
                break;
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
    return { busy, booking, preview, decide, transferable, code, enteredCode, setEnteredCode, error: error || readError, refresh };
}
