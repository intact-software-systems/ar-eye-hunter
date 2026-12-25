import { constants, createDeflateRaw, deflateRawSync } from 'node:zlib';

/** The empty block that ends a sync flush, which `permessage-deflate` leaves off the wire. */
const FLUSH_TAIL_BYTES = 4;

/** The `permessage-deflate` payload bytes of each text, with one context kept across them as a `dedicated` socket has. */
export async function computeDeflatedByteLengths(texts: readonly string[]): Promise<readonly number[]> {
    const deflate = createDeflateRaw({ windowBits: 15 });
    const byteLengths: number[] = [];
    let byteLength = 0;
    deflate.on('data', (chunk: Buffer) => {
        byteLength += chunk.length;
    });
    for (const text of texts) {
        byteLength = 0;
        deflate.write(text);
        await new Promise<void>((resolve) => deflate.flush(constants.Z_SYNC_FLUSH, resolve));
        byteLengths.push(byteLength - FLUSH_TAIL_BYTES);
    }
    deflate.close();
    return byteLengths;
}

/** The same with a fresh context for each text, as a `shared` socket has. */
export function computeResetDeflatedByteLengths(texts: readonly string[]): readonly number[] {
    return texts.map((text) => deflateRawSync(text, { finishFlush: constants.Z_SYNC_FLUSH }).length - FLUSH_TAIL_BYTES);
}
