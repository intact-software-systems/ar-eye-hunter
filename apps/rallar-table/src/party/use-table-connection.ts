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

import { catalogue } from '../catalogue.ts';
import { FriendDiagnostics } from '../diagnostics/friend.ts';
import { gameNightNavigation } from '../game-night/game-night-navigation.ts';
import {
    toResultLabel,
    type Match,
    type TurnState
} from '../table-match.ts';
import { reconnectTable, type TableRoom } from '../table-room.ts';
import { credentials } from './credentials.ts';
import type { GroupTableProps } from './group-table.tsx';
import type { PartyUpdate } from './party-game.ts';
import { toEndingStatus } from './table-ending.ts';
import { useClosedRoom } from './use-closed-room.ts';

interface ShownMatch {
    readonly match?: Match<TurnState<number>>;
    readonly seat: number;
}

interface HostedMatch extends ShownMatch {
    readonly series: string;
}

interface HostedView extends ShownMatch {
    readonly waiting: boolean;
}

interface GroupUpdate extends PartyUpdate<TurnState<number>> {
    readonly game: string;
    readonly series: string;
    readonly proposal?: {
        readonly id: string;
        readonly game: string;
        readonly version: number;
        readonly matchId: string;
        readonly revision: number;
        readonly agreed: boolean;
        readonly votes: number;
    };
}

export function useTableConnection({ table, onEnd, onStarted }: GroupTableProps) {
    const [state, setState] = useState<GroupUpdate>();
    const game = toGame(state, table);
    const classic = !('counts' in game);
    const [offline, setOffline] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [failed, setFailed] = useState(false);
    const [pending, setPending] = useState(false);
    const socket = useRef<WebSocket>(null);
    const seriesKey = state?.series ?? '';
    const diagnostics = useFriendDiagnostics({ table, classic, offline, attempt, state, seriesKey });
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
            tellStart({ match: view.match, waiting: 'counts' in toGame(view, table) }, onStarted);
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
    const waiting = !classic && !state?.match && !offline && !table.creator;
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
        showHosted(shown: HostedView) {
            hosted.current = { ...shown, series: seriesKey };
            tellStart(shown, onStarted);
        },
        ...createTableCommands({ socket, pending, state, setPending })
    };
}

/** Silent while the page knows neither of a match nor that the table waits for its players. */
function tellStart({ match, waiting }: Pick<HostedView, 'match' | 'waiting'>, onStarted: GroupTableProps['onStarted']) {
    if (match || waiting) {
        onStarted(!!match);
    }
}

function toGame(view: GroupUpdate | undefined, table: TableRoom) {
    return catalogue.find(({ id }) => id === view?.game) ?? table.game;
}

function toResult(shown: ShownMatch | undefined) {
    const result = shown?.match?.result;
    return result && toResultLabel(result, shown.seat) + ' · ' + result.reason;
}

interface FriendConnectionStatus {
    readonly table: TableRoom;
    readonly classic: boolean;
    readonly seriesKey: string;
    readonly offline: boolean;
    readonly attempt: number;
    readonly state: GroupUpdate | undefined;
}

function useFriendDiagnostics({ table, classic, offline, attempt, state, seriesKey }: FriendConnectionStatus) {
    const diagnostics = useMemo(() =>
        import.meta.env.VITE_TABLE_DIAGNOSTICS === 'true'
            ? new FriendDiagnostics(table.creator, classic, () => performance.now())
            : undefined, [table, classic, seriesKey]);
    useEffect(() => diagnostics?.attach(rallar.auth), [diagnostics]);
    useEffect(() => {
        diagnostics?.observeSocket(offline, attempt, !!state);
    }, [diagnostics, offline, attempt, state]);
    useEffect(() => {
        if (state && !classic) {
            diagnostics?.accepted(state.match?.revision);
        }
    }, [diagnostics, state, classic]);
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

interface FriendSocket extends Pick<TableConnection, 'table' | 'closed' | 'update'> {
    readonly socket: React.RefObject<WebSocket | null>;
    disconnected(): void;
    /** A way back starts. */
    returning(): void;
    failed(): void;
}

/** Keeps the page at its table. The way back ends when the table has closed or the server refuses the player. */
function useFriendSocket({ table, socket, closed, disconnected, returning, failed, update }: FriendSocket) {
    const admitted = useRef(false);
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
                admitted: admitted.current || !!table.resuming,
                closed,
                lost: disconnect,
                connect: (ws) => replaceSocket(socket, ws),
                update(view: GroupUpdate) {
                    if (!admitted.current && table.resuming && table.resuming.series !== view.series) {
                        closed('');
                        return;
                    }
                    rememberTable(table, view.series);
                    admitted.current = true;
                    receive(view);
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
    ws.onopen = () => ws.send(JSON.stringify({ ...credentials(table), reconnect: admitted }));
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
