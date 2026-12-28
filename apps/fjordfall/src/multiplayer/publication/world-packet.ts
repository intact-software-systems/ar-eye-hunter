import { Either } from '@shared/resilience/Either.ts';

import type { FjordWorld } from '../../world/fjord-world.ts';
import { hasSoloDesign, soloDesignNotice } from '../../world/solo-design.ts';
import { compressFile, decompressFile } from '../../world/storage/compressed-file.ts';
import { readWorldFile } from '../../world/world-file.ts';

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
    return result.right && hasSoloDesign(result.right) ? Either.ofLeft(soloDesignNotice) : result;
}
