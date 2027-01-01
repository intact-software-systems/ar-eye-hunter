import type { FjordWorld } from '../../world/fjord-world.ts';
import type { Board, Revision } from '../room-document.ts';
import type { BoardUpdates } from './board-updates.ts';
import { splitTransfer } from './transfer.ts';
import { packetLimit } from './world-packet.ts';

interface Publication {
    readonly updates: BoardUpdates;
    readonly epoch: number;
    readonly entry: Revision;
    readonly data: string;
    readonly canEdit?: (world: FjordWorld) => boolean;
    failed(): boolean;
    stopPublishing(): string;
}

/** Writes one revision to the shared drawing. Answers why it did not. */
export async function publishBoard(publication: Publication): Promise<string | undefined> {
    const { epoch, updates, data } = publication;
    const { revision, author } = publication.entry;
    try {
        if (data.length <= packetLimit) {
            return await write(publication, 'head', { revision, author, data, epoch });
        }
        const { manifest, chunks } = await splitTransfer(data);
        // A guest shows a revision while the host's heartbeat names it. A host ahead of what the server has passed on
        // names a later one every time, and its guests lose the room.
        if (!await updates.saved()) {
            return publication.stopPublishing();
        }
        for (const [index, chunk] of chunks.entries()) {
            const issue = await write(publication, `chunk${(revision % 2) * 128 + index}`, chunk);
            if (issue) {
                return issue;
            }
        }
        return await write(publication, 'head', { revision, author, data: '', epoch, manifest });
    }
    catch {
        // The platform can throw after applying the edit. Reusing its revision would fork the room.
        return publication.stopPublishing();
    }
}

async function write<K extends keyof Board>(publication: Publication, key: K, value: NonNullable<Board[K]>) {
    const { updates, entry, canEdit } = publication;
    if (!await updates.hasRoom()) {
        return publication.stopPublishing();
    }
    if (canEdit && !canEdit(entry.world)) {
        return 'Editing is paused.';
    }
    const { left } = await updates.set(key, value);
    if (left) {
        return 'The room refused this edit. Reduce the drawing size.';
    }
    // A rejected update prevents peers applying later ones, so the host must stop editing on refusal.
    if (publication.failed()) {
        return publication.stopPublishing();
    }
}
