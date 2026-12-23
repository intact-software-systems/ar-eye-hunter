import { useEffect, useRef } from 'react';

interface TabDisconnectionNoticeProps {
    /** Another tab took the connection; otherwise this tab could not return by itself. */
    readonly takenOver: boolean;
    readonly gameName: string;
    /** What the player was in, such as "arena". */
    readonly roomNoun: string;
    readonly error: string | undefined;
    readonly onReconnect: () => void;
}

/** Covers the page until its player reconnects it: a modal, so nothing behind it can be used or read meanwhile. */
export function TabDisconnectionNotice(
    { takenOver, gameName, roomNoun, error, onReconnect }: TabDisconnectionNoticeProps
) {
    const dialog = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        dialog.current?.showModal();
    }, []);
    return (
        <dialog
            ref={dialog}
            className="tab-disconnection"
            role="alertdialog"
            aria-labelledby="tab-disconnection-title"
            aria-describedby="tab-disconnection-detail"
            // The Escape key closes a modal; the tab is still disconnected, so the notice returns.
            onClose={() => dialog.current?.showModal()}
        >
            <h2 id="tab-disconnection-title">
                {takenOver ? `${gameName} is open in another tab` : 'This tab was disconnected'}
            </h2>
            <div id="tab-disconnection-detail">
                <p>
                    {takenOver
                        ? `The other tab took over the connection, so this tab left its ${roomNoun}. ` +
                            'Reconnecting here disconnects the other tab.'
                        : `It could not return to its ${roomNoun} by itself.`}
                </p>
                {error && <p>{error}</p>}
            </div>
            <button type="button" onClick={onReconnect}>Reconnect this tab</button>
        </dialog>
    );
}
