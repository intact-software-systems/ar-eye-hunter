import {
    useEffect,
    useEffectEvent,
    useMemo,
    useRef,
    useState
} from 'react';

import {
    startRejoinAfterSuspension,
    type RejoinAfterSuspension
} from '@shared-web/browser/connection/server-clock/rejoin-after-suspension.ts';
import { rallar } from '@shared-web/browser/rallar.ts';

import { FriendDiagnostics } from '../diagnostics/friend.ts';
import { gameNightNavigation } from '../game-night/game-night-navigation.ts';
import {
    toResultLabel,
    type Match,
    type TurnState
} from '../table-match.ts';
import { reconnectTable, type TableRoom } from '../table-room.ts';
import {
    confirmSeries,
    type ConfirmedView,
    type GroupUpdate
} from './confirm-series.ts';
import { credentials } from './credentials.ts';
import type { GroupTableProps } from './group-table.tsx';
import { toEndingStatus } from './table-ending.ts';
import { useClosedRoom } from './use-closed-room.ts';

interface ShownMatch {
    readonly match?: Match<TurnState<number>>;
    readonly seat: number;
}

interface HostedMatch extends ShownMatch {
    readonly series: string;
}

export function useTableConnection({ table, onEnd }: GroupTableProps) {
    const [state, setState] = useState<ConfirmedView>();
    const game = state?.title ?? table.game;
    const directed = (state?.authority ?? table.authority) === 'host';
    const [offline, setOffline] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [failed, setFailed] = useState(false);
    const [pending, setPending] = useState(false);
    const socket = useRef<WebSocket>(null);
    const seriesKey = state?.series ?? '';
    const diagnostics = useFriendDiagnostics({ table, directed, offline, attempt, state, seriesKey });
    // A player-hosted match reaches its players through Rallar. The table server sends every other match itself.
    const hosted = useRef<HostedMatch>(undefined);
    function end(status: string) {
        const shown = hosted.current?.series === seriesKey ? hosted.current : state;
        onEnd({ title: game.name, result: toResult(shown), status });
    }
    const closed = useEffectEvent((reason: string) => end(toEndingStatus(reason, table.count)));
    const wayBack = useFriendSocket({
        table,
        socket,
        closed,
        disconnected: () => setOffline(true),
        returning: () => setFailed(false),
        failed: () => setFailed(true),
        update(view) {
            setState(view);
            setPending(false);
            setOffline(false);
        }
    });
    const reconnect = () => {
        setAttempt((n) => n + 1);
        wayBack.current?.resume();
    };
    function lose() {
        closeSocket(socket.current);
        setOffline(true);
        reconnect();
    }
    const waiting = !directed && !state?.match && !offline && !table.creator;
    useClosedRoom({ table, waiting, closed: () => closed(''), lose });
    return {
        state,
        offline,
        failed,
        pending,
        diagnostics,
        seriesKey,
        game,
        reconnect,
        end,
        showHosted(shown: ShownMatch) {
            hosted.current = { ...shown, series: seriesKey };
        },
        ...createTableCommands({ socket, pending, state, setPending })
    };
}

function toResult(shown: ShownMatch | undefined) {
    const result = shown?.match?.result;
    return result && toResultLabel(result, shown.seat) + ' · ' + result.reason;
}

interface FriendConnectionStatus {
    readonly table: TableRoom;
    readonly directed: boolean;
    readonly seriesKey: string;
    readonly offline: boolean;
    readonly attempt: number;
    readonly state: GroupUpdate | undefined;
}

function useFriendDiagnostics({ table, directed, offline, attempt, state, seriesKey }: FriendConnectionStatus) {
    const diagnostics = useMemo(() =>
        import.meta.env.VITE_TABLE_DIAGNOSTICS === 'true'
            ? new FriendDiagnostics(table.creator, directed, () => performance.now())
            : undefined, [table, directed, seriesKey]);
    useEffect(() => diagnostics?.attach(rallar.auth), [diagnostics]);
    useEffect(() => {
        diagnostics?.observeSocket(offline, attempt, !!state);
    }, [diagnostics, offline, attempt, state]);
    useEffect(() => {
        if (state && !directed) {
            diagnostics?.accepted(state.match?.revision);
        }
    }, [diagnostics, state, directed]);
    return diagnostics;
}

interface TableCommandDependencies {
    readonly socket: React.RefObject<WebSocket | null>;
    readonly pending: boolean;
    readonly state: GroupUpdate | undefined;
    setPending(pending: boolean): void;
}

interface TableCommands {
    send<A>(kind: 'turn' | 'resign' | 'rematch', action?: A): void;
    submit(command: object): void;
    leave(): void;
}

function createTableCommands({ socket, pending, state, setPending }: TableCommandDependencies): TableCommands {
    function send<A>(kind: 'turn' | 'resign' | 'rematch', action?: A) {
        if (!state?.match) {
            return;
        }
        const { id, revision } = state.match;
        submit({ kind, id, revision, action });
    }
    function submit(command: object) {
        if (socket.current?.readyState !== WebSocket.OPEN || pending || !state) {
            return;
        }
        setPending(true);
        socket.current.send(JSON.stringify({ ...command, series: state.series }));
    }
    return {
        send,
        submit,
        leave: () => {
            if (socket.current?.readyState === WebSocket.OPEN) {
                socket.current.send(JSON.stringify('leave'));
            }
        }
    };
}

interface FriendSocket extends Pick<TableConnection, 'table' | 'closed'> {
    update(view: ConfirmedView): void;
    readonly socket: React.RefObject<WebSocket | null>;
    disconnected(): void;
    /** A way back starts. */
    returning(): void;
    failed(): void;
}

/** Keeps the page at its table. The way back ends when the table has closed or the server refuses the player. */
function useFriendSocket({ table, socket, closed, disconnected, returning, failed, update }: FriendSocket) {
    const admitted = useRef<ConfirmedView>(undefined);
    const wayBack = useRef<RejoinAfterSuspension>(null);
    const receive = useEffectEvent(update);
    const showDisconnected = useEffectEvent(disconnected);
    const showReturning = useEffectEvent(returning);
    const showFailed = useEffectEvent(failed);
    useEffect(() => {
        const lifetime = new AbortController();
        const connect = (signal: AbortSignal) =>
            openTable({
                table,
                signal,
                admitted: !!admitted.current || !!table.resuming,
                closed,
                lost: disconnect,
                connect: (ws) => replaceSocket(socket, ws),
                update(view: GroupUpdate) {
                    const confirmed = confirmSeries(table, admitted.current, view);
                    if (!confirmed) {
                        closeSocket(socket.current);
                        closed('');
                        return;
                    }
                    rememberTable(table, view.series);
                    admitted.current = confirmed;
                    receive(confirmed);
                }
            });
        const rejoin = startRejoinAfterSuspension({
            ws: rallar.ws,
            suspended: showReturning,
            rejoin: async (signal) => {
                await reconnectTable(table.room, signal);
                if (socket.current?.readyState !== WebSocket.OPEN) {
                    await connect(signal);
                }
            },
            failed: showFailed
        });
        wayBack.current = rejoin;
        function disconnect() {
            closeSocket(socket.current);
            showDisconnected();
            rejoin.resume();
        }
        window.addEventListener('offline', disconnect, { signal: lifetime.signal });
        void connect(lifetime.signal).catch(() => {
            if (!lifetime.signal.aborted) {
                disconnect();
            }
        });
        return () => {
            lifetime.abort();
            rejoin.stop();
            closeSocket(socket.current);
        };
    }, [table]);
    return wayBack;
}

function rememberTable({ room, temporary }: TableRoom, series: string) {
    const principalId = rallar.session()?.clientId;
    if (principalId) {
        gameNightNavigation.rememberFriendTable({
            groupId: room.roomRef.groupId,
            principalId,
            series,
            ...(temporary && { privateSeat: 'playing' })
        });
    }
}

/** Closes without `lost`: the page ends this connection itself. */
function closeSocket(ws: WebSocket | null) {
    if (ws) {
        ws.onmessage = ws.onclose = null;
        ws.close();
    }
}

/** The server ends the older of two connections of a page, and that end would close the table here. */
function replaceSocket(socket: React.RefObject<WebSocket | null>, ws: WebSocket) {
    closeSocket(socket.current);
    socket.current = ws;
}

interface TableConnection {
    readonly admitted: boolean;
    readonly table: TableRoom;
    readonly signal: AbortSignal;
    connect(socket: WebSocket): void;
    /** The table has closed or the server refuses the player; the server can give the reason. */
    closed(reason: string): void;
    /** An open connection closed. */
    lost(): void;
    update(view: GroupUpdate): void;
}

/** Resolves with the table's first view and rejects when there is none. */
function openTable({ table, signal, connect, closed, lost, update, admitted }: TableConnection): Promise<void> {
    signal.throwIfAborted();
    const url = new URL('/table-play', location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(url);
    const opening = Promise.withResolvers<void>();
    let opened = false;
    connect(ws);
    signal.addEventListener('abort', () => {
        ws.close();
        opening.reject(signal.reason);
    }, { once: true });
    ws.onopen = () => ws.send(JSON.stringify({ ...credentials(table), reconnect: admitted, serverClassics: true }));
    ws.onmessage = (event) => {
        if (signal.aborted) {
            return;
        }
        opened = true;
        opening.resolve();
        update(JSON.parse(event.data));
    };
    ws.onclose = (event) => {
        if (signal.aborted) {
            return;
        }
        if (event.code === 4004 || event.code === 4003) {
            opening.resolve();
            closed(event.reason);
        }
        else if (opened) {
            lost();
        }
        else {
            opening.reject(new Error('The table did not answer.'));
        }
    };
    return opening.promise;
}
