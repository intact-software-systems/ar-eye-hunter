import {
    useEffect,
    useEffectEvent,
    useMemo,
    useRef,
    useState
} from 'react';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

import { catalogue } from '../catalogue.ts';
import { FriendDiagnostics } from '../diagnostics/friend.ts';
import type { TurnState } from '../table-match.ts';
import { reconnectTable, type TableRoom } from '../table-room.ts';
import { credentials } from './credentials.ts';
import type { GroupTableProps } from './group-table.tsx';
import type { PartyUpdate } from './party-game.ts';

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

export function useTableConnection({ table, onEnd }: GroupTableProps) {
    const [state, setState] = useState<GroupUpdate>();
    const game = catalogue.find((g) => g.id === state?.game) ?? table.game;
    const classic = !('counts' in game);
    const [offline, setOffline] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [pending, setPending] = useState(false);
    const socket = useRef<WebSocket>(null);
    const seriesKey = state?.series ?? '';
    const diagnostics = useFriendDiagnostics({ table, classic, offline, attempt, state, seriesKey });
    const end = useEffectEvent(() =>
        onEnd({
            title: game.name,
            status: classic && !table.creator
                ? 'The host is gone. Leave and create a new game.'
                : 'The table has closed.'
        })
    );
    const disconnect = useEffectEvent(() => {
        socket.current?.close();
        setOffline(true);
    });
    const waiting = !classic && !state?.match && !offline && !table.creator;
    useEffect(() => {
        if (waiting) {
            return watchWaitingRoom(table.room, end, disconnect);
        }
    }, [waiting, table]);
    useFriendSocket({
        table,
        attempt,
        socket,
        end,
        disconnect,
        update(view) {
            setState(view);
            setPending(false);
            setOffline(false);
        }
    });
    return {
        state,
        offline,
        pending,
        diagnostics,
        seriesKey,
        game,
        reconnect: () => setAttempt((n) => n + 1),
        ...createTableCommands({ socket, pending, state, setPending })
    };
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

interface FriendSocket extends Pick<TableConnection, 'table' | 'end' | 'disconnect' | 'update'> {
    readonly socket: React.RefObject<WebSocket | null>;
    readonly attempt: number;
}

function useFriendSocket({ table, attempt, socket, end, disconnect, update }: FriendSocket) {
    const admitted = useRef(false);
    const receive = useEffectEvent(update);
    useEffect(() => {
        const abort = new AbortController();
        const { signal } = abort;
        window.addEventListener('offline', disconnect, { signal });
        void openTable({
            table,
            signal,
            reconnect: attempt > 0,
            admitted: admitted.current,
            end,
            disconnect,
            connect(ws) {
                socket.current = ws;
            },
            update(view: GroupUpdate) {
                admitted.current = true;
                receive(view);
            }
        });
        return () => {
            abort.abort();
            socket.current?.close();
        };
    }, [table, attempt]);
}

// The creator can archive the Rallar room before ever connecting to the referee.
function watchWaitingRoom(room: TableRoom['room'], end: () => void, disconnect: () => void) {
    const abort = new AbortController();
    const { signal } = abort;
    const stop = startRepeating({
        timers: createDefaultTimers(),
        firstRun: 'after-interval',
        intervalMs: 4000,
        async run() {
            try {
                await room.refresh({ signal });
                if (!signal.aborted && room.snapshot()?.group.status !== 'active') {
                    end();
                }
            }
            catch (error) {
                if (signal.aborted) {
                    return;
                }
                if (error instanceof ApiHttpError && [403, 404, 410].includes(error.status)) {
                    end();
                }
                else {
                    disconnect();
                }
            }
        }
    });
    return () => {
        stop();
        abort.abort();
    };
}

interface TableConnection {
    readonly admitted: boolean;
    readonly table: TableRoom;
    readonly signal: AbortSignal;
    readonly reconnect: boolean;
    connect(socket: WebSocket): void;
    end(): void;
    disconnect(): void;
    update(view: GroupUpdate): void;
}

async function openTable(
    { table, signal, reconnect, connect, end, disconnect, update, admitted }: TableConnection
) {
    try {
        if (reconnect) {
            await reconnectTable(table.room, signal);
        }
        if (signal.aborted) {
            return;
        }
        const url = new URL('/table-play', location.href);
        url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(url);
        connect(ws);
        ws.onopen = () => ws.send(JSON.stringify({ ...credentials(table), reconnect: admitted }));
        ws.onmessage = (event) => {
            if (!signal.aborted) {
                update(JSON.parse(event.data));
            }
        };
        ws.onclose = (event) => {
            if (signal.aborted) {
                return;
            }
            if (event.code === 4004 || event.code === 4003) {
                end();
            }
            else {
                disconnect();
            }
        };
    }
    catch {
        if (!signal.aborted) {
            disconnect();
        }
    }
}
