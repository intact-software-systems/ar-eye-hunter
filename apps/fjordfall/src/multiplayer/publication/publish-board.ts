import type { RallarCrdtDocument } from '@shared-web/browser/rallar-crdt.ts';

import type { FjordWorld } from '../../world/fjord-world.ts';
import type { Board, Revision } from '../room-document.ts';
import {
    splitTransfer
} from './transfer.ts';
import {
    packetLimit
} from './world-packet.ts';

interface Publication {
    readonly document: RallarCrdtDocument<Board>;
    readonly epoch: number;
    readonly entry: Revision;
    readonly data: string;
    readonly canEdit?: (world: FjordWorld) => boolean;
    failed(): boolean;
    stopPublishing(): string;
}
export async function publishBoard(publication: Publication) {
    const { entry, canEdit, data } = publication;
    const { revision, author, world } = entry;
    let result;
    try {
        const split = data.length > packetLimit ? await splitTransfer(data) : undefined;
        if (split) {
            const issue = await writeChunks(split.chunks, publication);
            if (issue) {
                return issue;
            }
        }
        if (canEdit && !canEdit(world)) {
            return 'Editing is paused.';
        }
        result = await publication.document.applyLocal({
            kind: 'batch',
            operations: [{
                kind: 'map.set',
                path: [],
                key: 'head',
                value: {
                    revision,
                    author,
                    data: split ? '' : data,
                    epoch: publication.epoch,
                    ...(split ? { manifest: { ...split.manifest } } : {})
                }
            }]
        });
    }
    catch {
        // The platform can throw after applying the edit. Reusing its revision would fork the room.
        return publication.stopPublishing();
    }
    if (result.left) {
        return 'The room refused this edit. Reduce the drawing size.';
    }
    // An admitted WebSocket update can remain pending after delivery. A rejected parent
    // prevents peers applying later revisions, so the host must stop editing on refusal.
    if (publication.failed() || publication.document.health().lastLiveSendStatus !== 'sent') {
        return publication.stopPublishing();
    }
}
async function writeChunks(chunks: readonly string[], publication: Publication) {
    const { entry, canEdit } = publication;
    for (const [index, value] of chunks.entries()) {
        if (canEdit && !canEdit(entry.world)) {
            return 'Editing is paused.';
        }
        const chunk = await publication.document.applyLocal({
            kind: 'batch',
            operations: [{
                kind: 'map.set',
                path: [],
                key: 'chunk' + ((entry.revision % 2) * 128 + index),
                value
            }]
        });
        if (chunk.left || publication.failed() || publication.document.health().lastLiveSendStatus !== 'sent') {
            return publication.stopPublishing();
        }
    }
}
