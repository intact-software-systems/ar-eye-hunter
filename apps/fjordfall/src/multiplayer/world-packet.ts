import { decodeBase64Url, toBase64Url } from '@shared/encoding/base64url.ts';
import { Either } from '@shared/resilience/Either.ts';
import type { FjordWorld } from '../world/fjord-world.ts';
import { FILE_LIMIT, readWorldFile } from '../world/world-file.ts';

export const packetLimit = 12000;
export const transferLimit = packetLimit * 128;
export async function packWorld(world: FjordWorld) {
    const compressed = new Blob([JSON.stringify(world)]).stream().pipeThrough(new CompressionStream('gzip'));
    return toBase64Url(new Uint8Array(await new Response(compressed).arrayBuffer()));
}
export async function unpackWorld(text: string): Promise<Either<string, FjordWorld>> {
    const error = 'Invalid or oversized room edit.';
    if (text.length > transferLimit) {
        return Either.ofLeft(error);
    }
    const data = decodeBase64Url(text).right;
    if (!data) {
        return Either.ofLeft(error);
    }
    try {
        const stream = new Blob([new Uint8Array(data)]).stream().pipeThrough(new DecompressionStream('gzip'));
        const reader = stream.getReader();
        const parts: BlobPart[] = [];
        let size = 0;
        while (true) {
            const part = await reader.read();
            if (part.done) {
                break;
            }
            size += part.value.length;
            if (size > FILE_LIMIT) {
                await reader.cancel();
                return Either.ofLeft(error);
            }
            parts.push(new Uint8Array(part.value));
        }
        return readWorldFile(new File(parts, 'shared.json'));
    }
    catch {
        return Either.ofLeft(error);
    }
}
