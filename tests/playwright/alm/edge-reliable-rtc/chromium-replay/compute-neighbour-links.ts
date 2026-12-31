import type { RecordedChannel } from '../room-bench/record-page.ts';
import { toNotesOf, type PageRecording } from './page-recording.ts';
import type { NeighbourFrameToSend, NeighbourLink } from './replay-pages-contract.ts';
import { toMessageKey } from './to-message-key.ts';

/** Shorter than any answer takes, so a frame is not taken for the answer to a copy sent as it arrived. */
const SHORTEST_ANSWER_MS = 2;
const CONNECTION_ID = /a=simulated-connection:([^\\\s"]+)/g;

/** All that the neighbours need to act as they did on the bench. */
export function computeNeighbourLinks(recording: PageRecording): readonly NeighbourLink[] {
    const framesByLink = Map.groupBy(toFramesToSend(recording), ({ link }) => link);
    const madeByPeer = toNotesOf(recording, 'rtc-open').filter(({ by }) => by === 'peer');
    const ends = toNotesOf(recording, 'rtc-ended-by-peer');
    return toLinkIds(recording).map((id) => ({
        id,
        madeByPeer: madeByPeer.filter(({ link }) => link === id).map(({ label }) => label),
        frames: (framesByLink.get(id) ?? []).map(({ frame }) => frame),
        endsAtMs: ends.findLast(({ link }) => link === id)?.atMs
    }));
}

/** Of a neighbour whose link never opened too: its description still has to be answered. */
function toLinkIds(recording: PageRecording): readonly string[] {
    const described = toNotesOf(recording, 'socket-in')
        .flatMap(({ text }) => [...text.matchAll(CONNECTION_ID)].map(([, id]) => id!));
    const linked = recording.notes.flatMap((note) => 'link' in note && note.link !== undefined ? [note.link] : []);
    return [...new Set([...described, ...linked])];
}

function toFramesToSend(
    recording: PageRecording
): readonly { readonly link: string; readonly frame: NeighbourFrameToSend; }[] {
    const copies = Map.groupBy(
        toNotesOf(recording, 'rtc-out').flatMap((note) => {
            const messageKey = toMessageKey(note.text);
            return messageKey === undefined ? [] : [{ atMs: note.atMs, messageKey, place: toPlace(note) }];
        }),
        ({ place }) => place
    );
    return toNotesOf(recording, 'rtc-in').map((note) => {
        const { atMs, text, by, label } = note;
        const copy = toMessageKey(text) === undefined
            ? copies.get(toPlace(note))?.findLast((sent) => sent.atMs <= atMs - SHORTEST_ANSWER_MS)
            : undefined;
        const answers = copy && { messageKey: copy.messageKey, afterMs: atMs - copy.atMs };
        return { link: note.link!, frame: { atMs, channel: `${by}/${label}`, text, answers } };
    });
}

function toPlace({ link, by, label }: RecordedChannel): string {
    return `${link} ${by}/${label}`;
}
