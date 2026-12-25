import { constants, createDeflateRaw, deflateRawSync } from 'node:zlib';

/** The empty block that ends a sync flush, which `permessage-deflate` leaves off the wire. */
const FLUSH_TAIL_BYTES = 4;

export interface DeflateStreamInput {
    readonly texts: readonly string[];
    /** A shorter text is sent as it is and stays out of the context. */
    readonly compressesFromCharacters: number;
}

/** The payload bytes of each text on the wire. */
export interface DeflatedByteLengths {
    /** One context kept across the texts, as a `dedicated` socket has. */
    readonly oneContext: readonly number[];
    /** A fresh context for each text, as a `shared` socket has. */
    readonly reset: readonly number[];
}

/** Uses the zlib of the runtime that calls it, and runtimes differ: Node's leaves what a browser sends. */
export async function computeDeflatedByteLengths(input: DeflateStreamInput): Promise<DeflatedByteLengths> {
    return {
        oneContext: await computeOneContextByteLengths(input),
        reset: input.texts.map((text) =>
            text.length < input.compressesFromCharacters
                ? Buffer.byteLength(text)
                : deflateRawSync(text, { finishFlush: constants.Z_SYNC_FLUSH }).length - FLUSH_TAIL_BYTES
        )
    };
}

async function computeOneContextByteLengths(
    { texts, compressesFromCharacters }: DeflateStreamInput
): Promise<readonly number[]> {
    const deflate = createDeflateRaw({ windowBits: 15 });
    const byteLengths: number[] = [];
    let byteLength = 0;
    deflate.on('data', (chunk: Buffer) => {
        byteLength += chunk.length;
    });
    for (const text of texts) {
        if (text.length < compressesFromCharacters) {
            byteLengths.push(Buffer.byteLength(text));
            continue;
        }
        byteLength = 0;
        deflate.write(text);
        await new Promise<void>((resolve) => deflate.flush(constants.Z_SYNC_FLUSH, resolve));
        byteLengths.push(byteLength - FLUSH_TAIL_BYTES);
    }
    deflate.close();
    return byteLengths;
}
