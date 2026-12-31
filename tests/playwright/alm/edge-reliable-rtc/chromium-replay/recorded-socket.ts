import { SOCKET_CLOCK_REPLY_PREFIX, SOCKET_CLOCK_REQUEST_PREFIX } from '@shared/websocket/socket-clock.ts';
import type { WebSocket } from 'ws';

import type { RecordedNote } from '../room-bench/record-page.ts';
import type { PageRecording } from './page-recording.ts';
import type { SocketCounts } from './page-replay.ts';
import { RANDOM_IDS } from './random-id.ts';
import type { ReplayClock } from './replay-clock.ts';

type SocketText = Extract<RecordedNote, { readonly kind: 'socket-in' | 'socket-out'; }>;

interface SocketAnswer {
    readonly note: SocketText;
    /** The id that the page made up and the answer names, and how long after the page's frame with it the answer came. */
    readonly toId: string;
    readonly afterMs: number;
}

/**
 * What the server sent on one WebSocket, in two orders that do not hold each other up: what it tells of the room goes at
 * its time however late the page is, and an answer comes as long after the page's frame as it did there.
 */
interface SocketScript {
    readonly news: readonly SocketText[];
    readonly answers: readonly SocketAnswer[];
    readonly endsAtMs: number | undefined;
}

export interface RecordedSocketInput {
    readonly recording: PageRecording;
    /** The socket's place among those of the page, from 1. */
    readonly number: number;
    readonly clock: ReplayClock;
    readonly counts: SocketCounts;
    /** The body of the server's clock at this time. */
    readonly readServerTime: () => string;
}

export function createSocketCounts(): SocketCounts {
    return { end: '', clocks: 0, in: 0, out: 0, outBytes: 0, waiting: 0, latestMs: 0 };
}

/** The server's end of one WebSocket of the page. */
export class RecordedSocket {
    private readonly socket: WebSocket;
    private readonly input: RecordedSocketInput;
    private readonly news: SocketText[];
    private readonly answers: SocketAnswer[];
    private readonly heardAtMs = new Map<string, number>();
    private isAnswering = false;

    constructor(socket: WebSocket, input: RecordedSocketInput) {
        const { clock, counts, recording, number } = input;
        const { news, answers, endsAtMs } = toSocketScript(recording, number);
        this.socket = socket;
        this.input = input;
        this.news = [...news];
        this.answers = [...answers];
        socket.on('message', (text) => this.acceptText(String(text)));
        socket.on('close', (code, reason) => {
            counts.end = `${code} ${reason} at ${Math.round(clock.nowMs())}`;
        });
        if (endsAtMs !== undefined) {
            clock.schedule(endsAtMs, () => socket.close());
        }
        this.sendNews();
    }

    private acceptText(text: string): void {
        const { clock, counts, readServerTime } = this.input;
        if (text.startsWith(SOCKET_CLOCK_REQUEST_PREFIX)) {
            counts.clocks += 1;
            const nonce = text.slice(SOCKET_CLOCK_REQUEST_PREFIX.length);
            this.socket.send(`${SOCKET_CLOCK_REPLY_PREFIX}${nonce} ${readServerTime()}`);
            return;
        }
        counts.out += 1;
        counts.outBytes += text.length;
        for (const id of text.match(RANDOM_IDS) ?? []) {
            if (!this.heardAtMs.has(id)) {
                this.heardAtMs.set(id, clock.nowMs());
            }
        }
        this.answerNext();
    }

    private sendNews(): void {
        const { clock } = this.input;
        while (this.news.length > 0 && this.news[0]!.atMs <= clock.nowMs()) {
            this.send(this.news.shift()!);
        }
        if (this.news.length > 0) {
            clock.schedule(this.news[0]!.atMs, () => this.sendNews());
        }
    }

    private answerNext(): void {
        const [next] = this.answers;
        this.input.counts.waiting = this.answers.length;
        const heardAtMs = this.heardAtMs.get(next?.toId ?? '');
        if (next === undefined || this.isAnswering || heardAtMs === undefined) {
            return;
        }
        this.isAnswering = true;
        this.input.clock.schedule(Math.max(next.note.atMs, heardAtMs + next.afterMs), () => {
            this.answers.shift();
            this.isAnswering = false;
            this.send(next.note);
            this.answerNext();
        });
    }

    private send({ atMs, text }: SocketText): void {
        const { clock, counts } = this.input;
        counts.in += 1;
        counts.latestMs = Math.max(counts.latestMs, clock.nowMs() - atMs);
        this.socket.send(text);
    }
}

function toSocketScript({ notes }: PageRecording, number: number): SocketScript {
    /** Every id in the order it was first seen; undefined for one that the server made up. */
    const madeByPageAtMs = new Map<string, number | undefined>();
    const news: SocketText[] = [];
    const answers: SocketAnswer[] = [];
    let endsAtMs: number | undefined;
    for (const note of notes) {
        if (!('socket' in note) || note.socket !== number) {
            continue;
        }
        if (note.kind === 'socket-end') {
            endsAtMs = note.atMs;
        }
        if ((note.kind !== 'socket-in' && note.kind !== 'socket-out') || isClockText(note.text)) {
            continue;
        }
        const ids: readonly string[] = note.text.match(RANDOM_IDS) ?? [];
        if (note.kind === 'socket-in') {
            const [latest] = ids.flatMap((id) => {
                const madeAtMs = madeByPageAtMs.get(id);
                return madeAtMs === undefined ? [] : [{ id, madeAtMs }];
            }).sort((left, right) => right.madeAtMs - left.madeAtMs);
            if (latest === undefined) {
                news.push(note);
            }
            else {
                answers.push({ note, toId: latest.id, afterMs: note.atMs - latest.madeAtMs });
            }
        }
        ids.filter((id) => !madeByPageAtMs.has(id))
            .forEach((id) => madeByPageAtMs.set(id, note.kind === 'socket-out' ? note.atMs : undefined));
    }
    return { news, answers, endsAtMs };
}

function isClockText(text: string): boolean {
    return text.startsWith(SOCKET_CLOCK_REPLY_PREFIX) || text.startsWith(SOCKET_CLOCK_REQUEST_PREFIX);
}
