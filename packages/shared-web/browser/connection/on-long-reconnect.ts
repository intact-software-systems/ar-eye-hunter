import type { RallarWsFacade, RallarWsStatus } from '../rallar-realtime-facade.ts';

/** A shorter outage shows nothing: most drops are over before a player would read about them. */
export const LONG_OUTAGE_MS = 7_000;

/**
 * Tells when a connected page's socket has been closed for 7 s while the platform reconnects it, and when that is over.
 * It counts from the close, whatever tries fail meanwhile. A page that is not connected, or that the platform stopped
 * reconnecting, does not count.
 */
export function onLongReconnect(
    ws: Pick<RallarWsFacade, 'onStatus'>,
    listener: (isLong: boolean) => void
): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isLong = false;
    const end = (): void => {
        clearTimeout(timer);
        timer = undefined;
        if (isLong) {
            isLong = false;
            listener(false);
        }
    };
    const unsubscribe = ws.onStatus((status) => {
        if (!isReconnecting(status)) {
            end();
            return;
        }
        timer ??= setTimeout(() => {
            isLong = true;
            listener(true);
        }, LONG_OUTAGE_MS);
    });
    return () => {
        unsubscribe();
        clearTimeout(timer);
    };
}

function isReconnecting({ isOpen, reconnectEnabled }: RallarWsStatus): boolean {
    return !isOpen && reconnectEnabled;
}
