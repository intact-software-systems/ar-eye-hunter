import {
    useContext,
    useEffect,
    useRef,
    useState
} from 'react';

import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import type { NightGame } from '../../public-description.ts';
import { NightDiagnostics } from '../diagnostics/night.ts';
import { credentials } from '../party/credentials.ts';
import type { RoundView } from './round.ts';

export interface RoundSelection {
    readonly groupId: string;
    readonly occurrence: number;
    readonly watch: boolean;
}

export interface RoundConnection extends RoundSelection {
    readonly lobbyId: string;
    readonly game: NightGame;
    readonly event: RallarRoomEvent;
    setInterrupted?(interrupted: boolean): void;
}

type RoundStatus = 'joining' | 'online' | 'pending' | 'offline' | 'denied' | 'gone';

interface RoundDisplay {
    update(view: RoundView | undefined): void;
    setStatus(status: RoundStatus): void;
}

export function useRound({ game, lobbyId, groupId, occurrence, watch, event, setInterrupted }: RoundConnection) {
    const [view, update] = useState<RoundView>();
    const [status, setStatus] = useState<RoundStatus>('joining');
    const [attempt, reconnect] = useState(0);
    useRoundObservations({ watch, occurrence, event, status, view, attempt });
    const socket = useRef<WebSocket | null>(null);
    useEffect(() => {
        const ws = new WebSocket('/table-round');
        socket.current = ws;
        connectRound(ws, { game, lobbyId, groupId, occurrence, watch, event, setInterrupted }, { update, setStatus });
        return () => {
            socket.current = null;
            ws.onopen = ws.onmessage = ws.onclose = null;
            ws.close();
        };
    }, [game, lobbyId, groupId, occurrence, watch, event, setInterrupted, attempt]);

    function send(action?: ApiJsonValue) {
        const ws = socket.current;
        const match = view?.match;
        if (!match || ws?.readyState !== WebSocket.OPEN || status !== 'online') {
            return;
        }
        setStatus('pending');
        ws.send(
            JSON.stringify({
                kind: action === undefined ? 'interrupt' : 'turn',
                id: match.id,
                revision: match.revision,
                action
            })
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
    { game, lobbyId, groupId, occurrence, watch, event, setInterrupted }: RoundConnection,
    { update, setStatus }: RoundDisplay
) {
    ws.onopen = () => ws.send(JSON.stringify({ ...credentials(), game, lobbyId, groupId, occurrence, watch }));
    ws.onmessage = (message) => {
        const next: RoundView = JSON.parse(message.data);
        if (next.game !== game) {
            ws.close(4004);
            return;
        }
        update(next);
        setInterrupted?.(next.interrupted);
        setStatus('online');
    };
    ws.onclose = ({ code }) => {
        if (code === 4004 || code === 4001) {
            update(undefined);
            setStatus(code === 4004 ? 'gone' : 'denied');
        }
        else {
            setStatus('offline');
        }
        void event.refresh();
    };
}

interface RoundObservations {
    readonly occurrence: number;
    readonly watch: boolean;
    readonly event: RallarRoomEvent;
    readonly status: RoundStatus;
    readonly view: RoundView | undefined;
    readonly attempt: number;
}

function useRoundObservations({ watch, occurrence, event, status, view, attempt }: RoundObservations) {
    const night = useContext(NightDiagnostics);
    const sync = useRef<number>(undefined);
    const previous = useRef<RoundStatus>('joining');
    useEffect(() => {
        if (!night) {
            return;
        }
        if (status === 'online') {
            sync.current = performance.now();
            if (attempt && previous.current === 'joining') {
                night.record('Round reconnected');
            }
        }
        else if (status === 'joining' && attempt) {
            night.record('Round retry');
        }
        else if (status === 'offline' || status === 'gone' || status === 'denied') {
            night.record('Round disconnected');
        }
        previous.current = status;
        const summary = watch && event.getState().view?.offer?.deadline === null;
        return night.observeRound({
            role: !watch ? 'Player' : summary ? 'Summary spectator' : 'Spectator',
            occurrence,
            retries: attempt,
            status: status === 'pending' ? 'online' : status,
            revision: view?.match?.revision,
            sync: sync.current
        });
    }, [night, watch, event, occurrence, status, view, attempt]);
}
