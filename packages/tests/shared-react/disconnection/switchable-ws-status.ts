import type { RallarWsFacade, RallarWsStatus, RallarWsStatusListener } from '@shared-web/browser/rallar-realtime-facade.ts';

/** What `rallar.ws` states about its socket, by the situation the page is in. */
export const WS_STATUS = {
    open: createWsStatus({ connectState: 'connected', readyState: 'open', isOpen: true, reconnectEnabled: true }),
    dropped: createWsStatus({ connectState: 'connected', readyState: 'closed', reconnectEnabled: true, reconnecting: true }),
    retrying: createWsStatus({
        connectState: 'connected',
        readyState: 'connecting',
        reconnectEnabled: true,
        reconnecting: true,
        reconnectAttempts: 3
    }),
    /** The server closed the socket for good, as on a logout or a takeover; the connection ends right after. */
    closedForGood: createWsStatus({ connectState: 'connected', readyState: 'closed' }),
    connecting: createWsStatus({ connectState: 'connecting' }),
    notConnected: createWsStatus({ connectState: 'idle' })
} as const;

/** A `rallar.ws` whose status the test changes; a subscriber hears the current one first, as from the real facade. */
export class SwitchableWsStatus {
    readonly onStatus: RallarWsFacade['onStatus'] = (listener) => {
        this.listeners.add(listener);
        void listener(this.status);
        return () => this.listeners.delete(listener);
    };
    private status: RallarWsStatus;
    private readonly listeners = new Set<RallarWsStatusListener>();

    constructor(status: RallarWsStatus) {
        this.status = status;
    }

    publish(status: RallarWsStatus): void {
        this.status = status;
        for (const listener of this.listeners) {
            void listener(status);
        }
    }

    get listenerCount(): number {
        return this.listeners.size;
    }
}

function createWsStatus(status: Partial<RallarWsStatus> & Pick<RallarWsStatus, 'connectState'>): RallarWsStatus {
    return {
        readyState: 'missing',
        isOpen: false,
        reconnecting: false,
        reconnectEnabled: false,
        reconnectAttempts: 0,
        maxReconnectAttempts: 55,
        reconnectExhausted: false,
        ...status
    };
}
