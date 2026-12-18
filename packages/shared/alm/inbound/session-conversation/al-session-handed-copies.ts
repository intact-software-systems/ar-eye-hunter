import { LatestRepository } from '../../../cache/LatestRepository.ts';
import { isSameALInboundMessage, type ALInboundMessageReference } from '../al-inbound-canonical-message.ts';
import type { ALSessionConversation } from './al-session-conversation.ts';

/** A copy a lane handed to its app: its place on the track and its message. */
export interface ALSessionHandedCopy {
    readonly seq: number;
    readonly message: ALInboundMessageReference;
}

/**
 * How many tracks the lane remembers handed copies on. Past it the oldest track's go; a copy of it whose rows then end
 * before any tab records it is told expired, as one no tab remembers handing.
 */
export const AL_SESSION_HANDED_TRACKS = 256;

/**
 * Per track, the copies this lane handed to its app with no delivery recorded: the handler failed or asked for the copy
 * again, the completion's writes were lost, or the copy's rows ended first. No row says a copy was handed, so only this
 * lane can tell such a copy unfinished rather than expired. A copy is dropped once the track's progress passes it or
 * its record no longer lists it, and a track once its record is gone: nothing is left to tell of it.
 */
export class ALSessionHandedCopies {
    private readonly copies = new LatestRepository<string, readonly ALSessionHandedCopy[]>({
        maxEntries: AL_SESSION_HANDED_TRACKS
    });

    add(trackKey: string, copy: ALSessionHandedCopy): void {
        if (!this.includes(trackKey, copy.message)) {
            this.copies.set(trackKey, [...this.copies.read(trackKey) ?? [], copy]);
        }
    }

    includes(trackKey: string, message: ALInboundMessageReference): boolean {
        return (this.copies.read(trackKey) ?? []).some((copy) => isSameALInboundMessage(copy.message, message));
    }

    getMessages(trackKey: string): readonly ALInboundMessageReference[] {
        return (this.copies.read(trackKey) ?? []).map((copy) => copy.message);
    }

    /** The track's progress reached `completedThrough`: every copy at or below it was recorded, delivered or told. */
    deletePassed(trackKey: string, completedThrough: number): void {
        this.keep(trackKey, (copy) => copy.seq > completedThrough);
    }

    /** A copy `record` no longer lists was told, delivered or let go; with no record, the whole track is gone. */
    deleteUnlisted(trackKey: string, record: ALSessionConversation | undefined): void {
        this.keep(
            trackKey,
            (copy) => record?.arrived.some((each) => isSameALInboundMessage(each.message, copy.message)) === true
        );
    }

    private keep(trackKey: string, isKept: (copy: ALSessionHandedCopy) => boolean): void {
        const kept = (this.copies.read(trackKey) ?? []).filter(isKept);
        if (kept.length === 0) {
            this.copies.delete(trackKey);
        }
        else {
            this.copies.set(trackKey, kept);
        }
    }
}
