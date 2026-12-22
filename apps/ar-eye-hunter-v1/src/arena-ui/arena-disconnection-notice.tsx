import { useEffect, useRef } from 'react';

import type { ArenaDisconnection } from '../game/arena-runtime/arena-connection-contracts.ts';

interface ArenaDisconnectionNoticeProps {
    readonly disconnection: ArenaDisconnection;
    readonly error: string | undefined;
    readonly onReconnect: () => void;
}

const DISCONNECTION_TEXT: Readonly<Record<ArenaDisconnection, { readonly title: string; readonly detail: string; }>> = {
    replaced: {
        title: 'AR Eye Hunter is open in another tab',
        detail: 'The other tab took over the connection, so this tab left its arena. ' +
            'Reconnecting here disconnects the other tab.'
    },
    'rejoin-failed': {
        title: 'This tab was disconnected',
        detail: 'It could not return to its arena by itself.'
    }
};

/** Covers the page until its player reconnects it: a modal, so nothing behind it can be used or read meanwhile. */
export function ArenaDisconnectionNotice({ disconnection, error, onReconnect }: ArenaDisconnectionNoticeProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        dialog.current?.showModal();
    }, []);
    const { title, detail } = DISCONNECTION_TEXT[disconnection];
    return (
        <dialog
            ref={dialog}
            className="arena-disconnection"
            role="alertdialog"
            aria-labelledby="arena-disconnection-title"
            aria-describedby="arena-disconnection-detail"
            // The Escape key closes a modal; the tab is still disconnected, so the notice returns.
            onClose={() => dialog.current?.showModal()}
        >
            <h2 id="arena-disconnection-title">{title}</h2>
            <div id="arena-disconnection-detail">
                <p>{detail}</p>
                {error && <p>{error}</p>}
            </div>
            <button type="button" onClick={onReconnect}>Reconnect this tab</button>
        </dialog>
    );
}
