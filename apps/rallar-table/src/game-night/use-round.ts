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

export function useRound({ lobbyId, groupId, occurrence, watch, event }: RoundConnection) {
    const [view, update] = useState<RoundView>();
    const [status, setStatus] = useState<'joining' | 'online' | 'pending' | 'offline' | 'gone'>('joining');
    const [attempt, reconnect] = useState(0);
    const socket = useRef<WebSocket | null>(null);
    const started = useRef(false);
    useEffect(() => {
        const ws = new WebSocket('/table-round');
        socket.current = ws;
        ws.onopen = () =>
            ws.send(
                JSON.stringify({ ...credentials(), lobbyId, groupId, occurrence, watch, reconnect: started.current })
            );
        ws.onmessage = (message) => {
            if (socket.current !== ws) {
                return;
            }
            const next: RoundView = JSON.parse(message.data);
            if (next.match) {
                started.current = true;
            }
            update(next);
            setStatus('online');
        };
        ws.onclose = (close) => {
            if (socket.current !== ws) {
                return;
            }
            const ended = close.code === 4004 || close.code === 4001;
            if (ended) {
                update(undefined);
            }
            setStatus(ended ? 'gone' : 'offline');
            void event.refresh();
        };
        return () => {
            socket.current = null;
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
