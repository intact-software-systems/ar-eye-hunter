import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import {
    decodeRoomViewingFrame,
    ROOM_VIEW_SILENCE_MS,
    ROOM_VIEWING_ENDED_CLOSE,
    ROOM_VIEWING_PAUSED_REPEAT_MS,
    toRoomViewingWatchPath,
    type RoomViewingFrame
} from '@shared/api/room-viewing/room-view.ts';
import { toExponentialBackoffMs } from '@shared/resilience/ComputeAsyncTask.ts';
import { createDefaultTimers, type Timers } from '@shared/resilience/timers.ts';

import { readApiBaseUrl } from '../../api-client-config.ts';

const RECONNECT_BASE_MS = 500;
const RECONNECT_MAX_MS = 30_000;

/** Longer than the longest pause of a healthy connection: after a view, the first `paused` can come as late as 20 s. */
const CONNECTION_SILENCE_MS = 2.5 * ROOM_VIEWING_PAUSED_REPEAT_MS;

export namespace RallarRoomViewer {
    /**
     * `live` has the players' newest view. While `paused` there is nothing to show now: not every player agrees, no
     * player is present, or no page sends. It can go on by itself.
     * `ended` is for good: the link is used up, or it never was one. `connecting` is everything else.
     */
    export type State =
        | { readonly status: 'live'; readonly view: ApiJsonObject; }
        | { readonly status: 'connecting' | 'paused' | 'ended'; readonly view: null; };

    export interface Dependencies {
        readonly timers: Timers;
        /** From 0 up to 1. Viewers who lost the same server come back at different times. */
        readonly random: () => number;
    }
}

/** Watches one room from outside, by the id that its players share: without an account, and without being seen. */
export class RallarRoomViewer {
    private readonly viewingId: string;
    private readonly onChange: (state: RallarRoomViewer.State) => void;
    private readonly dependencies: RallarRoomViewer.Dependencies;
    private state: RallarRoomViewer.State = { status: 'connecting', view: null };
    private connection: AbortController | null = null;
    private failures = 0;
    private cancelExpiry = (): void => {};
    private cancelSilence = (): void => {};
    private cancelReconnect = (): void => {};

    constructor(
        viewingId: string,
        onChange: (state: RallarRoomViewer.State) => void,
        dependencies: RallarRoomViewer.Dependencies
    ) {
        this.viewingId = viewingId;
        this.onChange = onChange;
        this.dependencies = dependencies;
    }

    start(): void {
        this.connect();
        this.onChange(this.state);
    }

    stop(): void {
        this.cancelExpiry();
        this.cancelSilence();
        this.cancelReconnect();
        this.connection?.abort();
        this.connection = null;
    }

    private connect(): void {
        const connection = new AbortController();
        const { signal } = connection;
        this.connection = connection;
        const socket = new WebSocket(toWatchUrl(this.viewingId));
        socket.addEventListener('message', ({ data }) => this.take(String(data)), { signal });
        socket.addEventListener('close', ({ code }) => this.closed(code), { signal });
        signal.addEventListener('abort', () => socket.close());
        this.awaitFrame();
    }

    private take(text: string): void {
        const frame = toFrame(text);
        if (frame === null) {
            return;
        }
        this.failures = 0;
        this.awaitFrame();
        if (frame.kind === 'view') {
            this.showFor(ROOM_VIEW_SILENCE_MS, { status: 'live', view: frame.view });
        }
        else {
            this.showFor(CONNECTION_SILENCE_MS, { status: 'paused', view: null });
        }
    }

    /** The picture stays for as long as it may be old anyway: most connections are back before that. */
    private closed(code: number): void {
        if (code === ROOM_VIEWING_ENDED_CLOSE.code) {
            this.stop();
            this.show({ status: 'ended', view: null });
            return;
        }
        this.cancelSilence();
        this.connection = null;
        this.reconnect();
    }

    private awaitFrame(): void {
        this.cancelSilence();
        this.cancelSilence = this.dependencies.timers.schedule(() => this.silent(), CONNECTION_SILENCE_MS);
    }

    private silent(): void {
        this.connection?.abort();
        this.connection = null;
        this.reconnect();
    }

    /** What is shown keeps its own time, also over a new connection. */
    private showFor(lifetimeMs: number, state: RallarRoomViewer.State): void {
        this.cancelExpiry();
        this.cancelExpiry = this.dependencies.timers.schedule(
            () => this.show({ status: 'connecting', view: null }),
            lifetimeMs
        );
        this.show(state);
    }

    private reconnect(): void {
        const delayMs = toExponentialBackoffMs(++this.failures, RECONNECT_MAX_MS, RECONNECT_BASE_MS);
        this.cancelReconnect = this.dependencies.timers.schedule(
            () => this.connect(),
            delayMs * (0.5 + this.dependencies.random() / 2)
        );
    }

    private show(state: RallarRoomViewer.State): void {
        if (state.status === 'live' || state.status !== this.state.status) {
            this.state = state;
            this.onChange(state);
        }
    }
}

/** Calls `onChange` with the first state at once. Answers what ends it. */
export function watchRoomViewing(viewingId: string, onChange: (state: RallarRoomViewer.State) => void): () => void {
    const viewer = new RallarRoomViewer(viewingId, onChange, { timers: createDefaultTimers(), random: Math.random });
    viewer.start();
    return () => viewer.stop();
}

function toWatchUrl(viewingId: string): URL {
    const url = new URL(readApiBaseUrl() + toRoomViewingWatchPath(encodeURIComponent(viewingId)), location.href);
    url.protocol = url.protocol.replace('http', 'ws');
    return url;
}

function toFrame(text: string): RoomViewingFrame | null {
    try {
        return decodeRoomViewingFrame(JSON.parse(text));
    }
    catch {
        return null;
    }
}
