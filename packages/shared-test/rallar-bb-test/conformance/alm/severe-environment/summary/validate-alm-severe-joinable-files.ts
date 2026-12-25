import { serializeCanonicalJson } from '@shared/encoding/canonical-json.ts';

import type { AlmSevereSummarySetup } from './decode-alm-severe-summary-file.ts';

/** One side of a comparison, or the whole of a summary that compares nothing. */
export interface AlmSevereJoinedFiles {
    readonly side: string;
    readonly files: readonly AlmSevereSummarySetup[];
}

type Aspect = readonly [name: string, toValue: (setup: AlmSevereSummarySetup) => object | string | number | boolean];

const OF_EVERY_FILE: readonly Aspect[] = [
    ['record schema version', ({ schemaVersion }) => schemaVersion],
    ['main commit', ({ build }) => build.mainCommit],
    ['entry limit', ({ entryLimit }) => entryLimit],
    ['server settings', ({ serverSettings }) => serverSettings],
    ['stream', ({ stream }) => stream],
    ['API mode', ({ apiMode }) => apiMode]
];

const OF_ONE_CONDITION: readonly Aspect[] = [
    ['phase lengths', ({ phaseLengths }) => phaseLengths],
    ['condition', ({ condition }) => condition]
];

/** Two checkouts with uncommitted changes of one commit cannot be told apart, and both make the summary a trial. */
const OF_ONE_SIDE: readonly Aspect[] = [
    ['branch commit', ({ build }) => build.commit],
    ['uncommitted changes', ({ build }) => build.hasUncommittedChanges]
];

/** Every difference that keeps the files from being joined, each against the first file it is to equal. */
export function validateAlmSevereJoinableFiles(sides: readonly AlmSevereJoinedFiles[]): readonly string[] {
    const files = sides.flatMap((side) => side.files);
    const runIds = Map.groupBy(files, ({ runId }) => runId);
    return [
        ...[...runIds].filter(([, { length }]) => length > 1).map(([runId]) => `${runId} is given more than once`),
        ...validateAspects(files, OF_EVERY_FILE),
        ...[...Map.groupBy(files, ({ condition }) => condition.name).values()]
            .flatMap((ofCondition) => validateAspects(ofCondition, OF_ONE_CONDITION)),
        ...sides.flatMap((side) => validateAspects(side.files, OF_ONE_SIDE))
    ];
}

function validateAspects(files: readonly AlmSevereSummarySetup[], aspects: readonly Aspect[]): readonly string[] {
    const [first, ...others] = files;
    return others.flatMap((file) =>
        aspects.flatMap(([name, toValue]) => {
            const wanted = serializeCanonicalJson(toValue(first));
            const found = serializeCanonicalJson(toValue(file));
            return wanted === found
                ? []
                : [`${file.runId} has another ${name} than ${first.runId}: ${found}, not ${wanted}`];
        })
    );
}
