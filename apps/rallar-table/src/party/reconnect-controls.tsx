import type { useTableConnection } from './use-table-connection.ts';

/** Shown once the page has stopped trying to return by itself. */
export const reconnectFailed = 'Reconnect failed. Try again.';

interface ReconnectControlsProps {
    readonly connection: Pick<ReturnType<typeof useTableConnection>, 'offline' | 'failed' | 'reconnect'>;
}

export function ReconnectControls({ connection }: ReconnectControlsProps) {
    if (!connection.offline) {
        return null;
    }
    return (
        <>
            {connection.failed && <p role="alert">{reconnectFailed}</p>}
            <button onClick={connection.reconnect}>Reconnect</button>
        </>
    );
}
