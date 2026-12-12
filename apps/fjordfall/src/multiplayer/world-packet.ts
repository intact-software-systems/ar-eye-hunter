import { Either } from '@shared/resilience/Either.ts';

import { compressFile, decompressFile } from '../world/compressed-file.ts';
import type { FjordWorld } from '../world/fjord-world.ts';
import { readWorldFile } from '../world/world-file.ts';

export const packetLimit = 12000;
export const transferLimit = packetLimit * 128;

export function packWorld(world: FjordWorld) {
    return compressFile(JSON.stringify(world));
}
export async function unpackWorld(text: string): Promise<Either<string, FjordWorld>> {
    const file = await decompressFile(text, transferLimit);
    return file.right ? readWorldFile(file.right) : Either.ofLeft('Invalid or oversized room edit.');
}
