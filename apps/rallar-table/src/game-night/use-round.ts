import {
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
    type RefObject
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
    readonly seen: RefObject<RoundTicket | undefined>;
    readonly event?: RallarRoomEvent;
    readonly setInterrupted?: RoundConnection['setInterrupted'];
    update(view: RoundView | undefined): void;
    setStatus(status: RoundStatus): void;
}

export function useRound({ game, lobbyId, groupId, occurrence, watch, event, setInterrupted }: RoundConnection) {
    const ticket = useMemo(() => ({ game, lobbyId, groupId, occurrence, watch }), [
        game,
        lobbyId,
        groupId,
        occurrence,
        watch
    ]);
    const round = useRoundSocket(ticket, { event, setInterrupted });
    useRoundObservations({ watch, occurrence, event, status: round.status, view: round.view, attempt: round.attempt });
    return round;
}

type RoundTicket = Omit<RoundConnection, 'event' | 'setInterrupted'> | {
    readonly kind: 'destination';
    readonly game: NightGame;
    readonly groupId: string;
    readonly matchId: string;
};

export function useRoundSocket(
    ticket: RoundTicket,
    source: Pick<RoundConnection, 'event' | 'setInterrupted'> | { readonly hasOpening: boolean; }
) {
    const { event, setInterrupted } = 'event' in source ? source : { event: undefined, setInterrupted: undefined };
    const hasOpening = 'hasOpening' in source && source.hasOpening;
    const [view, update] = useState<RoundView>();
    const [status, setStatus] = useState<RoundStatus>('joining');
    const [attempt, reconnect] = useState(0);
    const socket = useRef<WebSocket | null>(null);
    const seen = useRef<RoundTicket>(undefined);
    // The other page can save the opening while this referee socket is down.
    useEffect(() => {
        if (hasOpening) {
            seen.current = ticket;
        }
    }, [hasOpening, ticket]);
    useEffect(() => {
        const ws = new WebSocket('/table-round');
        socket.current = ws;
        connectRound(ws, ticket, { seen, update, setStatus, event, setInterrupted });
        return () => {
            socket.current = null;
            ws.onopen = ws.onmessage = ws.onclose = null;
            ws.close();
        };
    }, [ticket, event, setInterrupted, attempt]);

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
    return { view, status, send, retry, attempt };
}

function connectRound(
    ws: WebSocket,
    ticket: RoundTicket,
    { seen, update, setStatus, event, setInterrupted }: RoundDisplay
) {
    ws.onopen = () => {
        const request = 'kind' in ticket ? { ...ticket, reconnect: seen.current === ticket } : ticket;
        ws.send(JSON.stringify({ ...credentials(), ...request }));
    };
    ws.onmessage = (message) => {
        const next: RoundView = JSON.parse(message.data);
        if (next.game !== ticket.game) {
            ws.close(4004);
            return;
        }
        if (next.match) {
            seen.current = ticket;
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
        void event?.refresh();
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
