import { describe, expect, it } from 'vitest';

import type { ALSessionConversation } from '@shared/alm/inbound/session-conversation/al-session-conversation.ts';
import {
    AL_SESSION_HANDED_TRACKS,
    ALSessionHandedCopies
} from '@shared/alm/inbound/session-conversation/al-session-handed-copies.ts';
import { resolveALSessionGoneReason } from '@shared/alm/inbound/session-conversation/compute-al-session-telling.ts';

function toMessage(seq: number) {
    return { senderId: 'sender', msgId: `message-${seq}` };
}

function toRecordListing(seqs: readonly number[]): ALSessionConversation {
    return {
        arrived: seqs.map((seq) => ({ seq, expiresAtMs: 0, deliverableUntilMs: 0, message: toMessage(seq) }))
    } as Partial<ALSessionConversation> as ALSessionConversation;
}

// The review's M5: a copy is kept only while something may still be told of it, and the memory is bounded.
describe('the copies a lane handed to its app with no delivery recorded', () => {
    it('keeps a copy once, however often its claim ends unrecorded', () => {
        const handed = new ALSessionHandedCopies();
        handed.add('chat', { seq: 2, message: toMessage(2) });
        handed.add('chat', { seq: 2, message: toMessage(2) });

        expect(handed.getMessages('chat')).toEqual([toMessage(2)]);
    });

    it('drops every copy the track\'s progress passed, and keeps the ones above it', () => {
        const handed = new ALSessionHandedCopies();
        for (const seq of [2, 3, 5]) {
            handed.add('chat', { seq, message: toMessage(seq) });
        }
        handed.deletePassed('chat', 3);

        expect(handed.getMessages('chat')).toEqual([toMessage(5)]);
        expect(handed.includes('chat', toMessage(2))).toBe(false);
    });

    it('drops a copy its record no longer lists, and the whole track once its record is gone', () => {
        const handed = new ALSessionHandedCopies();
        for (const seq of [2, 3]) {
            handed.add('chat', { seq, message: toMessage(seq) });
            handed.add('other', { seq, message: toMessage(seq) });
        }
        handed.deleteUnlisted('chat', toRecordListing([3]));
        handed.deleteUnlisted('other', undefined);

        expect(handed.getMessages('chat')).toEqual([toMessage(3)]);
        expect(handed.getMessages('other')).toEqual([]);
    });

    // The stated cost of the bound: the app hears a handed copy of an evicted track expired, not unfinished.
    it('remembers at most its bound of tracks, the oldest going first, whose copy is then told expired', () => {
        const handed = new ALSessionHandedCopies();
        for (let track = 0; track <= AL_SESSION_HANDED_TRACKS; track += 1) {
            handed.add(`track-${track}`, { seq: 2, message: toMessage(2) });
        }

        expect(handed.includes('track-0', toMessage(2))).toBe(false);
        expect(handed.includes('track-1', toMessage(2))).toBe(true);
        expect(handed.includes(`track-${AL_SESSION_HANDED_TRACKS}`, toMessage(2))).toBe(true);
        const gone = { expiresAtMs: 5_000, deliverableUntilMs: 15_000, message: toMessage(2) };
        expect(resolveALSessionGoneReason(gone, handed.getMessages('track-0'))).toBe('held-message-expired');
        expect(resolveALSessionGoneReason(gone, handed.getMessages('track-1'))).toBe('delivery-unfinished');
    });
});
