import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';

import type { ApiJsonValue } from '../../packages/shared/api/api-json-value.ts';
import { Either } from '../../packages/shared/resilience/Either.ts';

interface AssetSource {
    readonly metadata: ApiJsonValue;
    readonly glb: Uint8Array;
}

export async function readAssetSource(
    directory: string,
    id: string,
    description: 'asset.json' | 'layout.json'
): Promise<Either<string, AssetSource>> {
    const descriptionPath = join(directory, description);
    const exportPath = join(directory, `${id}.glb`);
    for (const path of [descriptionPath, exportPath]) {
        if (await realpath(path) !== path) {
            return Either.ofLeft(`source actual redirected path, expected local ${path}`);
        }
    }
    const metadata: ApiJsonValue = JSON.parse(await readFile(descriptionPath, 'utf8'));
    return Either.ofRight({ metadata, glb: await readFile(exportPath) });
}
