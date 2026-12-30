import type { Board } from '../room-document.ts';
import {
    combineTransfer,
    revisionDigest
} from './transfer.ts';
import {
    packetLimit,
    unpackWorld
} from './world-packet.ts';

export function isNewHead(head: Board['head'], epoch: number, current: number): head is NonNullable<Board['head']> {
    return !!head && head.epoch === epoch && Number.isSafeInteger(head.revision) && head.revision > current &&
        typeof head.data === 'string' && typeof head.author === 'string' && head.author.length <= 128;
}
export async function readBoard(board: Board, head: NonNullable<Board['head']>, advertised: () => string | undefined) {
    let data = head.data;
    if (head.manifest) {
        const count = head.manifest.count;
        if (!Number.isInteger(count) || count < 1 || count > 128) {
            return;
        }
        const result = await combineTransfer(
            head.manifest,
            Array.from({ length: count }, (_, i) => board[`chunk${(head.revision % 2) * 128 + i}`] ?? '')
        );
        if (!result) {
            return;
        }
        data = result;
    }
    else if (data.length > packetLimit) {
        return;
    }
    const digest = await revisionDigest({ ...head, data });
    if (digest !== advertised()) {
        return;
    }
    const world = (await unpackWorld(data)).right;
    return world ? { world, digest } : undefined;
}
