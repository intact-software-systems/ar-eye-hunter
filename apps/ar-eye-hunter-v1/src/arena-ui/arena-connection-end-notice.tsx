import { useEffect, useRef } from 'react';

import type { ArenaConnectionEnd } from '../game/arena-runtime/arena-connection-contracts.ts';

interface ArenaConnectionEndNoticeProps {
    readonly end: ArenaConnectionEnd;
    readonly error: string | undefined;
    readonly onReconnect: () => void;
}

const END_TEXT: Readonly<Record<ArenaConnectionEnd, { readonly title: string; readonly detail: string; }>> = {
    replaced: {
        title: 'AR Eye Hunter is open in another tab',
        detail: 'The other tab took over the connection, so this tab left its arena. ' +
            'Reconnecting here disconnects the other tab.'
    },
    lost: {
        title: 'This tab was disconnected',
        detail: 'A tab leaves its arena when it goes to the background or is offline for too long. ' +
            'If AR Eye Hunter is open in another tab, reconnecting here disconnects that tab.'
    }
};

/** Covers the page until its player reconnects it: a modal, so nothing behind it can be used or read meanwhile. */
export function ArenaConnectionEndNotice({ end, error, onReconnect }: ArenaConnectionEndNoticeProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        dialog.current?.showModal();
    }, []);
    const { title, detail } = END_TEXT[end];
    return (
        <dialog
            ref={dialog}
            className="connection-end"
            role="alertdialog"
            aria-labelledby="connection-end-title"
            aria-describedby="connection-end-detail"
            // The Escape key closes a modal; the tab is still disconnected, so the notice returns.
            onClose={() => dialog.current?.showModal()}
        >
            <h2 id="connection-end-title">{title}</h2>
            <div id="connection-end-detail">
                <p>{detail}</p>
                {error && <p>Could not reconnect: {error}</p>}
            </div>
            <button type="button" onClick={onReconnect}>Reconnect this tab</button>
        </dialog>
    );
}
