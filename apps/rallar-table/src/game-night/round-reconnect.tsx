import type { GuestLobbyConnection } from '@shared-web/browser/rooms/connection/guest-lobby-connection.ts';

import type { useRound } from './use-round.ts';

type RoundStatus = ReturnType<typeof useRound>['status'];

interface RoundReconnectProps {
    readonly status: RoundStatus;
    readonly link: GuestLobbyConnection.State;
    readonly label: string;
    reconnect(): void;
    reopenLobby(): void;
}

const connectionLabels = {
    offline: 'Connection lost',
    gone: 'Round unavailable. Reopen the lobby to check your table.',
    denied: 'Could not verify access.',
    joining: 'Connecting…',
    pending: 'Sending…'
};

export function labelRoundConnection(
    status: Exclude<RoundStatus, 'online'>,
    { isReturning, connection }: GuestLobbyConnection.State
) {
    if (isReturning) {
        return 'Reconnecting…';
    }
    // The table refuses every absent player, which says nothing of the player's access.
    return connectionLabels[status === 'denied' && connection.kind !== 'steady' ? 'offline' : status];
}

/** Without a connection to the room the table refuses the player, so a press would have no effect then. */
export function RoundReconnect({ status, link, label, reconnect, reopenLobby }: RoundReconnectProps) {
    if (link.isReturning || link.connection.kind !== 'steady') {
        return null;
    }
    if (status === 'gone') {
        return <button onClick={reopenLobby}>Reopen lobby</button>;
    }
    return status === 'offline' || status === 'denied' ? <button onClick={reconnect}>{label}</button> : null;
}
