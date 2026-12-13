import {
    lstatSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    renameSync
} from 'node:fs';
import {
    isAbsolute,
    join,
    sep
} from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { isApiJsonObject, type ApiJsonValue } from '../../packages/shared/api/api-json-value.ts';
import { Either } from '../../packages/shared/resilience/Either.ts';
import { toError } from '../../packages/shared/resilience/to-error.ts';

import {
    computeDigest,
    prepareGameAssets,
    removeAssetStaging
} from './prepare-game-assets.ts';
import type { PreparedLayout } from './read-game-layouts.ts';
import {
    parseAssetKey,
    readAssetConsumers,
    type AssetConsumer
} from './read-game-selection.ts';
import {
    readLocalFile,
    snapshotAuthorInputs,
    type AuthorSource
} from './snapshot-author-inputs.ts';

interface AssetAuthorRequest {
    readonly root: string;
    readonly args: readonly string[];
    readonly exporter: string | undefined;
}

interface AssetAuthorReport {
    readonly paths: readonly string[];
    readonly consumers: readonly AssetConsumer[];
    readonly digest: string;
    readonly previousDigest?: string;
    readonly prepared?: Readonly<Record<string, readonly string[] | PreparedLayout>>;
}

type RunBlender = (args: readonly string[]) => Promise<void>;

export async function authorGameAsset(
    request: AssetAuthorRequest,
    run: RunBlender
): Promise<Either<string, AssetAuthorReport>> {
    const [command, key] = request.args;
    if (request.args.length !== 2 || (command !== 'inspect' && command !== 'check' && command !== 'export')) {
        return Either.ofLeft('Run npm run assets:author -- <inspect|check|export> <model-id|layouts/layout-id>');
    }
    const parsed = parseAssetKey(key);
    if (!parsed.right) {
        return Either.ofLeft(String(parsed.left));
    }
    try {
        const root = realpathSync(request.root);
        const target = parsed.right;
        const directory = join('assets/3d', key);
        const source = {
            root,
            target,
            blend: join(directory, target.id + '.blend'),
            description: join(directory, target.kind === 'layout' ? 'layout.json' : 'asset.json'),
            glb: join(directory, target.id + '.glb')
        };
        if (command === 'inspect') {
            const inputs = snapshotAuthorInputs(source, root);
            if (!inputs.right) {
                return Either.ofLeft(String(inputs.left));
            }
            return await inspectConsumers(root, source, inputs.right[source.glb]);
        }
        if (
            !request.exporter || !isAbsolute(request.exporter) ||
            !lstatSync(request.exporter, { throwIfNoEntry: false })?.isFile() ||
            realpathSync(request.exporter).startsWith(root + sep)
        ) {
            return Either.ofLeft(
                'Set RALLAR_BLENDER_EXPORTER to an absolute trusted exporter file outside this checkout.'
            );
        }
        const stage = mkdtempSync(join(root, '.asset-author-'));
        try {
            return await stageExport({ source, command, exporter: request.exporter, stage }, run);
        }
        finally {
            await removeAssetStaging(stage);
        }
    }
    catch (error) {
        return Either.ofLeft('Asset authoring failed. ' + toError(error).message);
    }
}

interface StagedExport {
    readonly source: AuthorSource;
    readonly command: 'check' | 'export';
    readonly exporter: string;
    readonly stage: string;
}

function readBlenderArguments({ source, exporter, stage }: StagedExport): readonly string[] {
    const { root, target, blend, description, glb } = source;
    const metadata: ApiJsonValue = JSON.parse(readFileSync(join(stage, description), 'utf8'));
    const animated = isApiJsonObject(metadata) && 'animation' in metadata;
    const mode = target.kind === 'layout' ? 'layout' : animated ? 'animated' : 'static';
    return [
        '--background',
        '--factory-startup',
        '--disable-autoexec',
        join(root, blend),
        '--python-exit-code',
        '1',
        '--python',
        exporter,
        '--',
        join(stage, glb),
        mode
    ];
}

async function stageExport(
    job: StagedExport,
    run: RunBlender
): Promise<Either<string, AssetAuthorReport>> {
    const { source, stage, command } = job;
    const { root, target, glb } = source;
    const inputs = snapshotAuthorInputs(source, root, stage);
    if (!inputs.right) {
        return Either.ofLeft(String(inputs.left));
    }
    const candidate = join(stage, glb);
    await run(readBlenderArguments(job));
    const output = readLocalFile(candidate);
    if (!output.right) {
        return Either.ofLeft(String(output.left));
    }
    const digest = computeDigest(output.right);
    const previousDigest = inputs.right[glb];
    const report = await inspectConsumers(stage, source, digest);
    if (!report.right) {
        return report;
    }
    if (!report.right.consumers.length) {
        return Either.ofLeft(glb + ' requires a game selection for validation');
    }
    const prepared: Record<string, readonly string[] | PreparedLayout> = {};
    if (command === 'export') {
        for (const { app } of report.right.consumers) {
            const game = await prepareGameAssets(stage, app);
            if (!game.right) {
                return Either.ofLeft(app + ' ' + game.left);
            }
            prepared[app] = target.kind === 'model'
                ? game.right.index[target.id].map((level) => level.digest)
                : game.right.layouts[target.id];
        }
    }
    const verified = snapshotAuthorInputs(source, stage);
    const current = snapshotAuthorInputs(source, root);
    if (
        !isDeepStrictEqual(verified.right, { ...inputs.right, [glb]: digest }) ||
        !isDeepStrictEqual(current.right, inputs.right)
    ) {
        return Either.ofLeft('Author inputs changed during Blender export. Check edits and try again.');
    }
    if (command === 'check') {
        if (!output.right.equals(readFileSync(join(root, glb)))) {
            return Either.ofLeft(glb + ' stale. Stored ' + previousDigest + ', Blender produced ' + digest);
        }
        return report;
    }
    renameSync(candidate, join(root, glb));
    return Either.ofRight({ ...report.right, previousDigest, prepared });
}

async function inspectConsumers(
    root: string,
    source: AuthorSource,
    digest: string
): Promise<Either<string, AssetAuthorReport>> {
    const games = await readAssetConsumers(root, source.target);
    if (!games.right) {
        return Either.ofLeft(String(games.left));
    }
    const paths = [source.blend, source.description, source.glb];
    for (const { app, layouts } of games.right) {
        paths.push(join('apps', app, 'game-assets.json'));
        if (layouts.length) {
            paths.push(join('apps', app, 'game-layouts.json'));
        }
    }
    return Either.ofRight({ consumers: games.right, paths, digest });
}
