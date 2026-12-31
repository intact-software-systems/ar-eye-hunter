import type { RecordedNote } from '../room-bench/record-page.ts';
import type { ServerRoom } from './compute-server-rooms.ts';
import { toNotesOf, type PageRecording } from './page-recording.ts';
import { RANDOM_IDS } from './random-id.ts';
import type { ReplayClock } from './replay-clock.ts';

/** About what the server of the bench takes to read the room. */
const ROOM_READ_MS = 14;
const ROOM_PATH = /\/groups\/[^/]+$/;
const GROUP_REVISION_HEADER = 'rallar-group-revision';
const PRESENCE_REVISION_HEADER = 'rallar-presence-revision';

type Headers = readonly (readonly [name: string, value: string])[];

export interface ApiAnswer {
    /** When the page gets it. */
    readonly atMs: number;
    readonly status: number;
    readonly headers: Headers;
    readonly body: string;
}

interface AnsweredRequest {
    readonly request: Extract<RecordedNote, { readonly kind: 'request'; }>;
    readonly answer: Extract<RecordedNote, { readonly kind: 'answer'; }>;
    isTaken: boolean;
}

/** Answers the page's requests as the bench's server did, each as long after its request as there. */
export class RecordedApi {
    /** Requests that got another answer than the one recorded for them. */
    readonly asked: string[] = [];
    readonly unrecorded: string[] = [];
    private readonly clock: ReplayClock;
    private readonly rooms: readonly ServerRoom[];
    private readonly requests: readonly AnsweredRequest[];
    /** A page refuses a room whose headers do not say where it was read and at which revision. */
    private readonly roomHeaders: Headers;
    private readonly unanswered: readonly string[];

    constructor(recording: PageRecording, rooms: readonly ServerRoom[], clock: ReplayClock) {
        this.clock = clock;
        this.rooms = rooms;
        const answers = new Map(toNotesOf(recording, 'answer').map((answer) => [answer.request, answer]));
        const requests = toNotesOf(recording, 'request');
        this.requests = requests.flatMap((request) => {
            const answer = answers.get(request.request);
            return answer === undefined ? [] : [{ request, answer, isTaken: false }];
        });
        this.unanswered = requests.filter(({ request }) => !answers.has(request))
            .map(({ method, path }) => `${method} ${path}`);
        this.roomHeaders = this.requests
            .find(({ answer }) => answer.headers.some(([name]) => name === GROUP_REVISION_HEADER))!.answer.headers;
    }

    /** `path` with its query. */
    answer(method: string, path: string): ApiAnswer {
        const found = this.findRequest(method, path);
        const nowMs = this.clock.nowMs();
        const isRecorded = found?.request.path === path;
        const room = method === 'GET' && !isRecorded && ROOM_PATH.test(toPathname(path))
            ? this.readRoom(path, nowMs)
            : undefined;
        if (room !== undefined) {
            return room;
        }
        if (!isRecorded) {
            this.asked.push(
                `${method} ${path} at ${Math.round(nowMs)} got the answer of ${found?.request.path} of ${
                    Math.round(found?.request.atMs ?? 0)
                }`
            );
        }
        if (found === undefined) {
            this.unrecorded.push(`unrecorded ${method} ${path}`);
            return { atMs: nowMs, status: 404, headers: [], body: '{}' };
        }
        found.isTaken = true;
        const { request, answer } = found;
        // The page reads the configuration as it opens, before the recorded time.
        const earliestAtMs = path === '/api/config' ? 0 : answer.atMs;
        const atMs = Math.max(nowMs + answer.atMs - request.atMs, earliestAtMs);
        return { atMs, status: answer.status, headers: answer.headers, body: answer.body };
    }

    /** Recorded requests that the page did not make. */
    readUnasked(): readonly string[] {
        const untaken = this.requests.filter(({ isTaken }) => !isTaken);
        return [...untaken.map(({ request: { method, path } }) => `${method} ${path}`), ...this.unanswered];
    }

    /** The next one of the same path, or with other random ids; else the last such one again, even with another query. */
    private findRequest(method: string, path: string): AnsweredRequest | undefined {
        const same = this.requests.filter(({ request }) => request.method === method);
        const free = same.filter(({ isTaken }) => !isTaken);
        const pathWithoutIds = path.replace(RANDOM_IDS, '');
        return free.find(({ request }) => request.path === path) ??
            free.find(({ request }) => request.path.replace(RANDOM_IDS, '') === pathWithoutIds) ??
            same.findLast(({ request }) => request.path === path) ??
            same.findLast(({ request }) => toPathname(request.path) === toPathname(path));
    }

    private readRoom(path: string, nowMs: number): ApiAnswer | undefined {
        const query = new URL(path, 'http://localhost').searchParams;
        const isNewEnough = ({ room: { causalRevision } }: ServerRoom) =>
            causalRevision.groupRevision >= Number(query.get('minGroupRevision')) &&
            causalRevision.presenceRevision >= Number(query.get('minPresenceRevision'));
        const atMs = nowMs + ROOM_READ_MS;
        const found = this.rooms.findLast((room) => room.atMs <= atMs && isNewEnough(room)) ??
            this.rooms.find(isNewEnough);
        this.asked.push(
            `${path.split('?')[1]} at ${Math.round(nowMs)}: ${JSON.stringify(found?.room.causalRevision)} of ${
                Math.round(found?.atMs ?? 0)
            }`
        );
        return found && { atMs, status: 200, headers: this.toRoomHeaders(found), body: JSON.stringify(found.room) };
    }

    private toRoomHeaders({ room: { causalRevision } }: ServerRoom): Headers {
        const revisions = new Map([
            [GROUP_REVISION_HEADER, causalRevision.groupRevision],
            [PRESENCE_REVISION_HEADER, causalRevision.presenceRevision]
        ]);
        return this.roomHeaders.map(([name, value]) => [name, String(revisions.get(name) ?? value)]);
    }
}

function toPathname(path: string): string {
    return path.split('?')[0]!;
}
