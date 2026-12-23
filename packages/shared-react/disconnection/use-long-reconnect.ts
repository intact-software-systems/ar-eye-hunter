import { useEffect, useState } from 'react';

import type { RallarWsFacade, RallarWsStatus } from '@shared-web/browser/rallar-realtime-facade.ts';

/** A shorter outage shows nothing: most drops are over before a player would read about them. */
const LONG_RECONNECT_MS = 7_000;

/**
 * Whether a connected page's socket has been closed for 7 s while the platform reconnects it. It counts from the close,
 * whatever tries fail meanwhile. A page that is not connected, or that the platform stopped reconnecting, does not count.
 */
export function useLongReconnect(ws: Pick<RallarWsFacade, 'onStatus'>): boolean {
    const [reconnecting, setReconnecting] = useState(false);
    const [long, setLong] = useState(false);
    useEffect(() => ws.onStatus((status) => setReconnecting(isReconnecting(status))), [ws]);
    useEffect(() => {
        if (!reconnecting) {
            return;
        }
        const timer = setTimeout(() => setLong(true), LONG_RECONNECT_MS);
        return () => {
            clearTimeout(timer);
            setLong(false);
        };
    }, [reconnecting]);
    return reconnecting && long;
}

function isReconnecting({ connectState, isOpen, reconnectEnabled }: RallarWsStatus): boolean {
    return connectState === 'connected' && !isOpen && reconnectEnabled;
}
