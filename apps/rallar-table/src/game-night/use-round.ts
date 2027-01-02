import {
    useContext,
    useEffect,
    useRef,
    useState,
    type RefObject
} from 'react';

import { startRejoinAfterSuspension } from '@shared-web/browser/connection/server-clock/rejoin-after-suspension.ts';
import type { GuestLobbyConnection } from '@shared-web/browser/rooms/connection/guest-lobby-connection.ts';
import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';

import type { Action } from '../battleship/battleship.ts';
import { NightDiagnostics } from '../diagnostics/night.ts';
import { credentials } from '../party/credentials.ts';
import type { NightGame, RoundView } from './round.ts';

export interface RoundSelection {
    readonly groupId: string;
    readonly occurrence: number;
    readonly watch: boolean;
}

export interface RoundConnection extends RoundSelection {
    readonly lobbyId: string;
    readonly game: NightGame;
    readonly event: RallarRoomEvent;
    readonly link: GuestLobbyConnection.State;
    setInterrupted?(interrupted: boolean): void;
}

type RoundStatus = 'joining' | 'online' | 'pending' | 'offline' | 'denied' | 'gone';

interface RoundDisplay {
    update(view: RoundView | undefined): void;
    setStatus(status: RoundStatus): void;
}

export function useRound({ game, lobbyId, groupId, occurrence, watch, event, link, setInterrupted }: RoundConnection) {
    const [view, update] = useState<RoundView>();
    const [status, setStatus] = useState<RoundStatus>('joining');
    const [presses, reconnect] = useState(0);
    const { returns } = link;
    const [firstReturns] = useState(returns);
    const attempt = presses + returns - firstReturns;
    useRoundObservations({ watch, occurrence, event, status, view, attempt });
    const socket = useRef<WebSocket | null>(null);
    useEffect(() => {
        // The table serves only a player who is present in its room, so each return of the page opens the round again.
        setStatus('joining');
        const round = { game, lobbyId, groupId, occurrence, watch, event, setInterrupted };
        return openRound(socket, round, { update, setStatus });
    }, [game, lobbyId, groupId, occurrence, watch, event, setInterrupted, attempt]);

    function send(action?: readonly string[] | Action | string | number) {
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
        // A refused player's board stays out of view until the table has answered.
        if (status === 'denied') {
            update(undefined);
        }
        reconnect((n) => n + 1);
    }
    // The table refuses an absent player's moves. The board stays in view until the page is back at the table.
    if (link.isReturning) {
        return { view, status: 'offline' as const, send, retry };
    }
    return { view: status === 'denied' ? undefined : view, status, send, retry };
}

/** Opens the round, again while an opening gets no answer, and returns what ends it. */
function openRound(
    socket: RefObject<WebSocket | null>,
    round: Omit<RoundConnection, 'link'>,
    display: RoundDisplay
): () => void {
    const opening = startRejoinAfterSuspension({
        // The room's connection has its own way back, and its return opens the round anew.
        ws: { onLifecycle: () => () => {} },
        suspended: () => {},
        rejoin: () => {
            closeRound(socket);
            const ws = new WebSocket('/table-round');
            socket.current = ws;
            return connectRound(ws, round, display);
        },
        failed: () => display.setStatus('offline')
    });
    opening.resume();
    return () => {
        opening.stop();
        closeRound(socket);
    };
}

function closeRound(socket: RefObject<WebSocket | null>) {
    const ws = socket.current;
    socket.current = null;
    if (ws) {
        ws.onopen = ws.onmessage = ws.onclose = null;
        ws.close();
    }
}

/** Resolves with the table's answer, a refusal included, and rejects when the opening got none. */
function connectRound(
    ws: WebSocket,
    { game, lobbyId, groupId, occurrence, watch, event, setInterrupted }: Omit<RoundConnection, 'link'>,
    { update, setStatus }: RoundDisplay
): Promise<void> {
    const opening = Promise.withResolvers<void>();
    let isOpened = false;
    ws.onopen = () => ws.send(JSON.stringify({ ...credentials(), game, lobbyId, groupId, occurrence, watch }));
    ws.onmessage = (message) => {
        const next: RoundView = JSON.parse(message.data);
        if (next.game !== game) {
            ws.close(4004);
            return;
        }
        isOpened = true;
        opening.resolve();
        update(next);
        setInterrupted?.(next.interrupted);
        setStatus('online');
    };
    ws.onclose = ({ code }) => {
        if (!isOpened && code !== 4001 && code !== 4004) {
            opening.reject(new Error('The table did not answer.'));
            return;
        }
        opening.resolve();
        if (code === 4004) {
            update(undefined);
        }
        setStatus(code === 4004 ? 'gone' : code === 4001 ? 'denied' : 'offline');
        void event.refresh();
    };
    return opening.promise;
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
