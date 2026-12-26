import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { computePublicationWorkloadDeliveryFigures } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/agreement/compute-publication-workload-delivery-figures.ts';
import {
    computePublicationWorkloadRunAgreement,
    PUBLICATION_WORKLOAD_AGREEMENT_LIMITS,
    type PublicationWorkloadComparedRun,
    type PublicationWorkloadRunAgreement,
    type PublicationWorkloadRunPair
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/agreement/compute-publication-workload-run-agreement.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { readPublicationWorkloadApiBuilds } from './read-publication-workload-evidence.ts';
import {
    readPublicationWorkloadJudgedRun,
    type PublicationWorkloadRunFiles
} from './read-publication-workload-judged-run.ts';

export interface ComparePublicationWorkloadRunsInput {
    readonly first: PublicationWorkloadRunFiles;
    readonly second: PublicationWorkloadRunFiles;
    readonly outDir: string;
}

/** 2 where the pair says neither: it cannot be compared, which is no failure of either run. */
export const PUBLICATION_WORKLOAD_AGREEMENT_EXIT_CODES: Readonly<
    Record<PublicationWorkloadRunAgreement['outcome'], number>
> = {
    agree: 0,
    outside: 1,
    'different-routes': 2,
    'not-comparable': 2
};

const OUTCOME_SENTENCES: Readonly<Record<PublicationWorkloadRunAgreement['outcome'], string>> = {
    agree: '**AGREE**: both differences are within the tolerance.',
    outside: '**OUTSIDE**: a difference is larger than the tolerance. Run one new pair and report both pairs. ' +
        'If the new pair is outside too, the maintainer decides.',
    'different-routes': '**DIFFERENT ROUTES, NOT COMPARABLE**: a relay carried part of at least one run. ' +
        'This is no failure.',
    'not-comparable': '**NOT COMPARABLE**: the two runs are no pair of passed runs of one point and one build.'
};

/**
 * Judges both runs from their artifacts and compares their delivery ages, and writes `publication-workload-agreement.json`
 * and `.md` in place of an earlier pair's. It throws for a manifest that is none of the family's.
 */
export async function comparePublicationWorkloadRuns(
    input: ComparePublicationWorkloadRunsInput
): Promise<PublicationWorkloadRunAgreement> {
    const jsonPath = path.join(input.outDir, 'publication-workload-agreement.json');
    const markdownPath = path.join(input.outDir, 'publication-workload-agreement.md');
    await Promise.all([jsonPath, markdownPath].map((filePath) => rm(filePath, { force: true })));
    const pair = { first: await readComparedRun(input.first), second: await readComparedRun(input.second) };
    const agreement = computePublicationWorkloadRunAgreement(pair);
    const record = {
        ...agreement,
        limits: PUBLICATION_WORKLOAD_AGREEMENT_LIMITS,
        first: toRunRecord(pair.first),
        second: toRunRecord(pair.second)
    };
    await mkdir(input.outDir, { recursive: true });
    await writeFile(jsonPath, `${JSON.stringify(record, null, 2)}\n`);
    await writeFile(markdownPath, toMarkdown(agreement, pair));
    return agreement;
}

async function readComparedRun(files: PublicationWorkloadRunFiles): Promise<PublicationWorkloadComparedRun> {
    const { distributedRunId, pointName, verdict, eventRows } = await readPublicationWorkloadJudgedRun(files);
    return {
        distributedRunId,
        pointName,
        ...await readPublicationWorkloadApiBuilds(files.artifactDir),
        figures: computePublicationWorkloadDeliveryFigures({ verdict, eventRows })
    };
}

function toRunRecord({ figures, ...identity }: PublicationWorkloadComparedRun): object {
    return { ...identity, figures: figures.right ?? null };
}

function toMarkdown(agreement: PublicationWorkloadRunAgreement, { first, second }: PublicationWorkloadRunPair): string {
    const { medianMs, percentile95Ms, relayedBytes } = PUBLICATION_WORKLOAD_AGREEMENT_LIMITS;
    return [
        '## Do the two runs agree?',
        '',
        OUTCOME_SENTENCES[agreement.outcome],
        '',
        ...(agreement.outcome === 'not-comparable'
            ? agreement.reasons.map((reason) => `- ${reason}`)
            : [
                `- The medians differ by ${agreement.medianDifferenceMs} ms; at most ${medianMs} ms agree.`,
                `- The 95th percentiles differ by ${agreement.percentile95DifferenceMs} ms; at most ${percentile95Ms} ms agree.`
            ]),
        ...[first, second].flatMap(toUnknownLines),
        '',
        '| Run | Point | API build | Deliveries | Median age | 95th percentile | Relayed pairs | Relayed bytes | Unrecorded routes |',
        '| --- | ----- | --------- | ---------- | ---------- | --------------- | ------------- | ------------- | ----------------- |',
        toRunRow(first),
        toRunRow(second),
        '',
        'An age is from a frame\'s send to its arrival, both on the API\'s clock. Runs are not compared when a browser pair ' +
        `of either is relayed at its last reading, or either relayed more than ${relayedBytes} bytes. ` +
        'The frames of a ws point take no such route.',
        ''
    ].join('\n');
}

/** What the evidence does not show of a run, which its outcome therefore cannot rest on. */
function toUnknownLines(
    { distributedRunId, isEveryApiBuildStated, figures }: PublicationWorkloadComparedRun
): readonly string[] {
    const unrecordedRoutes = figures.right?.unrecordedRoutes ?? 0;
    return [
        ...(isEveryApiBuildStated
            ? []
            : [`- Not every API replica of ${distributedRunId} stated its build, so nothing shows that both runs had one build.`]),
        ...(unrecordedRoutes === 0 ? [] : [
            `- ${unrecordedRoutes} routes of ${distributedRunId} are not recorded: a relay may have carried some of its ` +
            'frames.'
        ])
    ];
}

function toRunRow(
    { distributedRunId, pointName, apiBuilds, isEveryApiBuildStated, figures }: PublicationWorkloadComparedRun
): string {
    const builds = [...apiBuilds, ...(isEveryApiBuildStated ? [] : ['not every replica\'s'])].join(', ');
    const cells = figures.fold(
        () => ['-', '-', '-', '-', '-', '-'],
        ({ deliveries, medianMs, percentile95Ms, relayedPairs, relayedBytes, unrecordedRoutes }) => [
            `${deliveries}`,
            `${medianMs} ms`,
            `${percentile95Ms} ms`,
            `${relayedPairs}`,
            `${relayedBytes}`,
            `${unrecordedRoutes}`
        ]
    );
    return `| ${[distributedRunId, pointName, builds, ...cells].join(' | ')} |`;
}

function readRequiredArgument(args: readonly string[], name: string): string {
    const index = args.indexOf(name);
    const value = index === -1 ? undefined : args[index + 1];
    if (value === undefined || value.startsWith('--')) {
        throw new Error(
            'Usage: npx tsx apps/rallar-black-box/scripts/publication-workload-verdict/compare-publication-workload-runs.ts ' +
                '--first <artifact dir> --first-manifest <file> --second <artifact dir> --second-manifest <file> --out-dir <dir>'
        );
    }
    return value;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    try {
        const args = process.argv.slice(2);
        const outDir = readRequiredArgument(args, '--out-dir');
        const { outcome } = await comparePublicationWorkloadRuns({
            first: {
                artifactDir: readRequiredArgument(args, '--first'),
                manifestPath: readRequiredArgument(args, '--first-manifest')
            },
            second: {
                artifactDir: readRequiredArgument(args, '--second'),
                manifestPath: readRequiredArgument(args, '--second-manifest')
            },
            outDir
        });
        console.log(`Publication workload agreement: ${outcome}; wrote ${outDir}`);
        process.exitCode = PUBLICATION_WORKLOAD_AGREEMENT_EXIT_CODES[outcome];
    }
    catch (error) {
        console.error(toError(error).message);
        process.exitCode = PUBLICATION_WORKLOAD_AGREEMENT_EXIT_CODES['not-comparable'];
    }
}
