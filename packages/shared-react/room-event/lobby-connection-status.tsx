import type { GuestLobbyConnection } from '@shared-web/browser/rooms/connection/guest-lobby-connection.ts';

import { StillTryingStatus } from '../disconnection/still-trying-status.tsx';

interface LobbyConnectionStatusProps {
    readonly connection: GuestLobbyConnection;
    readonly link: GuestLobbyConnection.State;
}

/** What a guest reads about the lobby's connection; the button is there only where the page does not go on by itself. */
export function LobbyConnectionStatus({ connection, link }: LobbyConnectionStatusProps) {
    const { kind } = link.connection;
    if (kind === 'steady') {
        return null;
    }
    if (kind !== 'lost' && kind !== 'replaced') {
        return <StillTryingStatus />;
    }
    return (
        <>
            <p role="alert">
                {kind === 'replaced'
                    ? 'Game Night is open in another tab, which took over the connection.'
                    : 'No connection to the room. This page has stopped trying by itself.'}
            </p>
            <button onClick={() => connection.reconnect()}>Reconnect</button>
        </>
    );
}
