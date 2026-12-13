/// <reference path="./gltf-validator.d.ts" />
import type { JSONDocument, NodeIO } from '@gltf-transform/core';
import { validateBytes } from 'gltf-validator';

import { Either } from '../../packages/shared/resilience/Either.ts';

export async function readCoreGlb(io: NodeIO, bytes: Uint8Array): Promise<Either<string, JSONDocument>> {
    // binaryToJSON cannot fetch external references. Never pass a source path to the importer.
    const binary = await io.binaryToJSON(bytes);
    const { issues } = await validateBytes(bytes);
    if (issues.numErrors) {
        const errors = issues.messages.filter((issue) => issue.severity === 0);
        return Either.ofLeft(`glTF actual ${issues.numErrors} errors ${JSON.stringify(errors)}, expected 0`);
    }
    const { json } = binary;
    const unsupported = [
        ...json.extensionsUsed ?? [],
        ...json.cameras ? ['cameras'] : []
    ];
    if (unsupported.length) {
        return Either.ofLeft(
            `unsupported features actual ${unsupported.join(', ')}, expected core glTF without cameras`
        );
    }

    return Either.ofRight(binary);
}
