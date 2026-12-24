import { useEffect, useRef, useState } from 'react';

import type { RallarAuthChangeReason, RallarAuthFacade } from '@shared-web/browser/session/rallar-auth-facade.ts';

interface GuestSeatEndedNoticeProps {
    readonly auth: Pick<RallarAuthFacade, 'onChange'>;
    /** What the guest was in, such as "arena". */
    readonly roomNoun: string;
}

const SEAT_END_REASONS: readonly RallarAuthChangeReason[] = ['expired', 'unauthorized'];

/** Tells a guest whose session ended that the seat has ended. The server gives no cause, so the notice claims none. */
export function GuestSeatEndedNotice({ auth, roomNoun }: GuestSeatEndedNoticeProps) {
    const [ended, setEnded] = useState(false);
    useEffect(() => {
        let isGuest = false;
        return auth.onChange(({ session, reason }) => {
            setEnded(isGuest && session === undefined && SEAT_END_REASONS.includes(reason));
            isGuest = session?.guestRoom !== undefined;
        });
    }, [auth]);
    return ended ? <GuestSeatEndedDialog roomNoun={roomNoun} onClose={() => setEnded(false)} /> : null;
}

interface GuestSeatEndedDialogProps {
    readonly roomNoun: string;
    readonly onClose: () => void;
}

function GuestSeatEndedDialog({ roomNoun, onClose }: GuestSeatEndedDialogProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        dialog.current?.showModal();
    }, []);
    return (
        <dialog
            ref={dialog}
            className="tab-disconnection"
            role="alertdialog"
            aria-labelledby="guest-seat-ended-title"
            aria-describedby="guest-seat-ended-detail"
            onClose={onClose}
        >
            <h2 id="guest-seat-ended-title">Your seat has ended</h2>
            <p id="guest-seat-ended-detail">
                {`Your seat in this ${roomNoun} has ended. Open a new invitation or sign in to play again.`}
            </p>
            <button type="button" onClick={onClose}>Close</button>
        </dialog>
    );
}
