import { useEffect, useRef, useState } from 'react';

import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';

import { credentials } from '../party/credentials.ts';
import type { RoundView } from './round.ts';

export interface RoundSelection {
    readonly groupId: string;
    readonly occurrence: number;
    readonly watch: boolean;
}

export interface RoundConnection extends RoundSelection {
    readonly lobbyId: string;
    readonly event: RallarRoomEvent;
}

type RoundStatus = 'joining' | 'online' | 'pending' | 'offline' | 'gone' | 'storage';

interface RoundDisplay {
    update(view: RoundView | undefined): void;
    setStatus(status: RoundStatus): void;
}

export function useRound({ lobbyId, groupId, occurrence, watch, event }: RoundConnection) {
    const [view, update] = useState<RoundView>();
    const [status, setStatus] = useState<RoundStatus>('joining');
    const [attempt, reconnect] = useState(0);
    const socket = useRef<WebSocket | null>(null);
    useEffect(() => {
        const ws = new WebSocket('/table-round');
        socket.current = ws;
        connectRound(ws, { lobbyId, groupId, occurrence, watch, event }, { update, setStatus });
        return () => {
            socket.current = null;
            ws.onopen = ws.onmessage = ws.onclose = null;
            ws.close();
        };
    }, [lobbyId, groupId, occurrence, watch, event, attempt]);

    function send(action?: readonly string[]) {
        const ws = socket.current;
        const match = view?.match;
        if (!match || ws?.readyState !== WebSocket.OPEN || status !== 'online') {
            return;
        }
        setStatus('pending');
        ws.send(
            JSON.stringify({ kind: action ? 'turn' : 'interrupt', id: match.id, revision: match.revision, action })
        );
    }
    function retry() {
        setStatus('joining');
        reconnect((n) => n + 1);
    }
    return { view, status, send, retry };
}

function connectRound(
    ws: WebSocket,
    { lobbyId, groupId, occurrence, watch, event }: RoundConnection,
    { update, setStatus }: RoundDisplay
) {
    const player = credentials();
    const key = JSON.stringify(['table-round', lobbyId, groupId, player?.principalId]);
    let started = false;
    ws.onopen = () => {
        try {
            started = !watch && localStorage.getItem(key) === String(occurrence);
        }
        catch {
            ws.close(4010);
            return;
        }
        ws.send(JSON.stringify({ ...player, lobbyId, groupId, occurrence, watch, reconnect: started }));
    };
    ws.onmessage = (message) => {
        const next: RoundView = JSON.parse(message.data);
        if (!watch && !started && (next.match || next.interrupted)) {
            try {
                localStorage.setItem(key, String(occurrence));
                started = true;
            }
            catch {
                ws.close(4010);
                return;
            }
        }
        update(next);
        setStatus('online');
    };
    ws.onclose = ({ code }) => {
        const ended = code === 4004 || code === 4001;
        if (ended) {
            update(undefined);
        }
        setStatus(ended ? 'gone' : code === 4010 ? 'storage' : 'offline');
        void event.refresh();
    };
}
