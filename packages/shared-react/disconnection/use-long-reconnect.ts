import { useEffect, useState } from 'react';

import { onLongReconnect } from '@shared-web/browser/connection/on-long-reconnect.ts';
import type { RallarWsFacade } from '@shared-web/browser/rallar-realtime-facade.ts';

/** Whether the page's socket has been closed so long, while the platform reconnects it, that its player is told. */
export function useLongReconnect(ws: Pick<RallarWsFacade, 'onStatus'>): boolean {
    const [isLong, setIsLong] = useState(false);
    useEffect(() => {
        const stop = onLongReconnect(ws, setIsLong);
        return () => {
            stop();
            setIsLong(false);
        };
    }, [ws]);
    return isLong;
}
