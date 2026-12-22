import { useEffect, useEffectEvent, useRef, useState } from 'react';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

import { catalogue } from '../catalogue.ts';
import type { GroupTableProps } from './group-table.tsx';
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
import type { TurnState } from '../table-match.ts';
import { reconnectTable, type TableRoom } from '../table-room.ts';
import { credentials } from './credentials.ts';
import type { PartyUpdate } from './party-game.ts';

export function useTableConnection({ table, onEnd }: GroupTableProps) {
    const [state, setState] = useState<GroupUpdate>();
    const admitted = useRef(false);
    const game = catalogue.find((g) => g.id === state?.game) ?? table.game;
    const classic = !('counts' in game);
    const [offline, setOffline] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [pending, setPending] = useState(false);
    const socket = useRef<WebSocket>(null);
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
                setState(view);
                setPending(false);
                setOffline(false);
            }
        });
        return () => {
            abort.abort();
            socket.current?.close();
        };
    }, [table, attempt]);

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
        state,
        offline,
        pending,
        send,
        submit,
        game,
        reconnect: () => setAttempt((n) => n + 1),
        leave: () => {
            if (socket.current?.readyState === WebSocket.OPEN) {
                socket.current.send(JSON.stringify('leave'));
            }
        }
    };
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
