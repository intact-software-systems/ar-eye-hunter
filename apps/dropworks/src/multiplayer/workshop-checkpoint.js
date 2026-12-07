import { decodeBase64Url, toBase64Url } from '@shared/encoding/base64url.ts';
import { MAX_SHAPES, MAX_STROKE_POINTS } from '../drawing/ink.js';

// Each board coordinate is an unsigned short. Big-endian bytes give every
// browser the same compact seed without placing oversized arrays in room metadata.
export function workshopCheckpoint(board, seed) {
    return { board, seed: seed.map(({ packed, ...stroke }) => {
        const bytes = new Uint8Array(packed.length * 2);
        const view = new DataView(bytes.buffer);
        packed.forEach((coordinate, index) => view.setUint16(index * 2, coordinate));
        return { ...stroke, coordinates: toBase64Url(bytes) };
    }) };
}

export function activationFromCheckpoint(checkpoint) {
    if (!Array.isArray(checkpoint?.seed) || checkpoint.seed.length > MAX_SHAPES) throw new Error('Invalid workshop checkpoint.');
    return { kind: 'activate', board: checkpoint.board, seed: checkpoint.seed.map(({ coordinates, ...stroke }) => {
        if (typeof coordinates !== 'string') throw new Error('Missing checkpoint coordinates.');
        const bytes = decodeBase64Url(coordinates).right;
        if (!bytes || !bytes.length || bytes.length % 4 || bytes.length > MAX_STROKE_POINTS * 4) throw new Error('Invalid checkpoint stroke.');
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const packed = [];
        for (let i = 0; i < bytes.length; i += 2) packed.push(view.getUint16(i));
        return { ...stroke, packed };
    }) };
}
