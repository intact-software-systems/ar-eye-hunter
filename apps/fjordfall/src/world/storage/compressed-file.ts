import { decodeBase64Url, toBase64Url } from '@shared/encoding/base64url.ts';
import { Either } from '@shared/resilience/Either.ts';

import { FILE_LIMIT } from '../world-file.ts';
export async function compressFile(json: string) {
    const compressed = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
    return toBase64Url(new Uint8Array(await new Response(compressed).arrayBuffer()));
}
export async function decompressFile(text: string, limit: number): Promise<Either<string, File>> {
    const error = 'Invalid or oversized file.';
    if (text.length > limit) {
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
        return Either.ofRight(new File(parts, 'shared.json'));
    }
    catch {
        return Either.ofLeft(error);
    }
}
