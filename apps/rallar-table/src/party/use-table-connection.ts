import { useEffect, useEffectEvent, useRef, useState } from 'react';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

import type { FriendMatchProps } from '../online/online-match.tsx';
import type { TurnState } from '../table-match.ts';
import { reconnectTable, type TableRoom } from '../table-room.ts';
import { credentials } from './credentials.ts';
import type { PartyUpdate } from './party-game.ts';

export function useTableConnection<V extends TurnState<number>, A>({ table, onEnd }: FriendMatchProps) {
    const [state, setState] = useState<PartyUpdate<V>>();
    const [offline, setOffline] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [pending, setPending] = useState(false);
    const socket = useRef<WebSocket>(null);
    const end = useEffectEvent(() => onEnd('The table has closed.'));
    const disconnect = useEffectEvent(() => {
        socket.current?.close();
        setOffline(true);
    });
    const waiting = !state?.match && !offline && !table.invitation;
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
            end,
            disconnect,
            connect(ws) {
                socket.current = ws;
            },
            update(view: PartyUpdate<V>) {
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

    function send(kind: string, action?: A) {
        if (socket.current?.readyState !== WebSocket.OPEN || pending || !state?.match) {
            return;
        }
        setPending(true);
        const { id, revision } = state.match;
        socket.current.send(JSON.stringify({ kind, id, revision, action }));
    }
    return {
        state,
        offline,
        pending,
        send,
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

interface TableConnection<V extends TurnState<number>> {
    readonly table: TableRoom;
    readonly signal: AbortSignal;
    readonly reconnect: boolean;
    connect(socket: WebSocket): void;
    end(): void;
    disconnect(): void;
    update(view: PartyUpdate<V>): void;
}

async function openTable<V extends TurnState<number>>(
    { table, signal, reconnect, connect, end, disconnect, update }: TableConnection<V>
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
        ws.onopen = () => ws.send(JSON.stringify(credentials(table)));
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
