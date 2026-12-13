import {
    lstatSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    realpathSync,
    writeFileSync
} from 'node:fs';
import {
    dirname,
    join,
    relative
} from 'node:path';

import { Either } from '../../packages/shared/resilience/Either.ts';

import { computeDigest } from './prepare-game-assets.ts';
import { readGameNames, type AssetKey } from './read-game-selection.ts';

export interface AuthorSource {
    readonly root: string;
    readonly target: AssetKey;
    readonly blend: string;
    readonly description: string;
    readonly glb: string;
}

export function snapshotAuthorInputs(
    { root, blend, description, glb }: AuthorSource,
    directoryRoot: string,
    copyTo?: string
): Either<string, Record<string, string>> {
    const paths = new Set([description]);
    for (const app of readGameNames(directoryRoot)) {
        const directory = join('apps', app);
        for (const name of readdirSync(join(directoryRoot, directory))) {
            if (name === 'game-assets.json' || name === 'game-layouts.json') {
                paths.add(join(directory, name));
            }
        }
    }
    const sources = 'assets/3d';
    for (const file of readdirSync(join(directoryRoot, sources), { recursive: true, withFileTypes: true })) {
        if (file.isSymbolicLink()) {
            return Either.ofLeft('Asset source redirected at ' + join(file.parentPath, file.name));
        }
        if (file.name.endsWith('.glb') || file.name === 'asset.json' || file.name === 'layout.json') {
            paths.add(relative(directoryRoot, join(file.parentPath, file.name)));
        }
    }
    // Re-read the replacement target last to keep the time before publication short.
    paths.add(blend);
    paths.delete(glb);
    paths.add(glb);
    const digests: Record<string, string> = {};
    for (const path of paths) {
        const file = readLocalFile(join(path === blend ? root : directoryRoot, path));
        if (!file.right) {
            return Either.ofLeft(String(file.left));
        }
        digests[path] = computeDigest(file.right);
        if (copyTo && path !== blend && path !== glb) {
            mkdirSync(dirname(join(copyTo, path)), { recursive: true });
            writeFileSync(join(copyTo, path), file.right);
        }
    }
    return Either.ofRight(digests);
}

export function readLocalFile(file: string): Either<string, Buffer> {
    if (realpathSync(file) !== file || !lstatSync(file).isFile()) {
        return Either.ofLeft('Expected regular file, found redirected path ' + file);
    }
    return Either.ofRight(readFileSync(file));
}
