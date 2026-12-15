import { Either } from '@shared/resilience/Either.ts';

import { hasSwimDesign, soloSwimNotice } from '../swimming/swim-design.ts';
import { compressFile, decompressFile } from '../world/compressed-file.ts';
import type { FjordWorld } from '../world/fjord-world.ts';
import { readWorldFile } from '../world/world-file.ts';

export const packetLimit = 12000;
export const transferLimit = packetLimit * 128;

export class RoomAdmissionError extends Error {}

export function packWorld(world: FjordWorld) {
    return compressFile(JSON.stringify(world));
}
export async function unpackWorld(text: string): Promise<Either<string, FjordWorld>> {
    const file = await decompressFile(text, transferLimit);
    if (!file.right) {
        return Either.ofLeft('Invalid or oversized room edit.');
    }
    const result = await readWorldFile(file.right);
    return result.right && hasSwimDesign(result.right) ? Either.ofLeft(soloSwimNotice) : result;
}
