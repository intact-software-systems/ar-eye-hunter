import { serializeCanonicalJson } from '@shared/encoding/canonical-json.ts';

import type { AlmSevereSummarySetup } from './decode-alm-severe-summary-file.ts';

type Aspect = readonly [name: string, toValue: (setup: AlmSevereSummarySetup) => object | string | number | boolean];

const OF_EVERY_FILE: readonly Aspect[] = [
    ['record schema version', ({ schemaVersion }) => schemaVersion],
    ['main commit', ({ build }) => build.mainCommit],
    ['branch commit', ({ build }) => build.commit],
    // Two checkouts with such changes of one commit cannot be told apart, and both make the summary a trial.
    ['uncommitted changes', ({ build }) => build.hasUncommittedChanges],
    ['entry limit', ({ entryLimit }) => entryLimit],
    ['server settings', ({ serverSettings }) => serverSettings],
    ['stream', ({ stream }) => stream],
    ['API mode', ({ apiMode }) => apiMode]
];

const OF_ONE_CONDITION: readonly Aspect[] = [
    ['phase lengths', ({ phaseLengths }) => phaseLengths],
    ['condition', ({ condition }) => condition]
];

/** Every difference that keeps the files from being joined, each against the first file it is to equal. */
export function validateAlmSevereJoinableFiles(files: readonly AlmSevereSummarySetup[]): readonly string[] {
    const runIds = Map.groupBy(files, ({ runId }) => runId);
    return [
        ...[...runIds].filter(([, { length }]) => length > 1).map(([runId]) => `${runId} is given more than once`),
        ...validateAspects(files, OF_EVERY_FILE),
        ...[...Map.groupBy(files, ({ condition }) => condition.name).values()]
            .flatMap((ofCondition) => validateAspects(ofCondition, OF_ONE_CONDITION))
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
