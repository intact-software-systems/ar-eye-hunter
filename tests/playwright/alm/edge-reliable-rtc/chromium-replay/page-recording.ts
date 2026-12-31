import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { RecordedNote } from '../room-bench/record-page.ts';
import { toMessageKey } from './to-message-key.ts';

type RecordedKind = RecordedNote['kind'];

/** One page of a bench run, as the bench wrote it with `--record`. */
export interface PageRecording {
    readonly epochMs: number;
    /** In the order of the room's time, their times in ms from the page's opening. */
    readonly notes: readonly RecordedNote[];
}

/** When messages came and went, in ms from the page's opening. */
export interface RecordedWindow {
    /** The first copy of a message, either way. */
    readonly firstMs: number;
    /** The last copy that came. */
    readonly lastMs: number;
    readonly endMs: number;
}

export async function readPageRecording(folder: string, page: string): Promise<PageRecording> {
    const lines = (await readFile(join(folder, `${page}.jsonl`), 'utf8')).trim().split('\n');
    const notes = lines.map((line) => JSON.parse(line) as RecordedNote);
    const epochMs = notes[0]!.atMs;
    return { epochMs, notes: notes.map((note) => ({ ...note, atMs: note.atMs - epochMs })) };
}

export function toNotesOf<TKind extends RecordedKind>(
    { notes }: PageRecording,
    kind: TKind
): readonly Extract<RecordedNote, { readonly kind: TKind; }>[] {
    return notes.filter((note): note is Extract<RecordedNote, { readonly kind: TKind; }> => note.kind === kind);
}

/** Of a replay that ends at `stopMs`, or with the recording when that is earlier. */
export function computeRecordedWindow(recording: PageRecording, stopMs: number): RecordedWindow {
    const lastMs = toNotesOf(recording, 'rtc-in')
        .findLast(({ atMs, text }) => atMs < stopMs && toMessageKey(text) !== undefined)!.atMs;
    return {
        firstMs: recording.notes.find(isMessageCopy)!.atMs,
        lastMs,
        endMs: Math.min(stopMs, lastMs + 1_000 < stopMs ? recording.notes.at(-1)!.atMs : stopMs)
    };
}

/** The links open well before the first message that carry one: a replay without all of them is none. */
export function computeNeededLinks(recording: PageRecording, { firstMs }: RecordedWindow): ReadonlySet<string> {
    const used = new Set(recording.notes.flatMap((note) => isMessageCopy(note) ? [note.link] : []));
    return new Set(
        toNotesOf(recording, 'rtc-open').flatMap(({ atMs, link }) =>
            link !== undefined && atMs < firstMs - 1_000 && used.has(link) ? [link] : []
        )
    );
}

function isMessageCopy(note: RecordedNote): note is Extract<RecordedNote, { readonly kind: 'rtc-in' | 'rtc-out'; }> {
    return (note.kind === 'rtc-in' || note.kind === 'rtc-out') && toMessageKey(note.text) !== undefined;
}
