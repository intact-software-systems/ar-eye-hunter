import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import type { PublicationWorkloadVerdict } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/compute-publication-workload-verdict.ts';
import { toPublicationWorkloadVerdictMarkdown } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/to-publication-workload-verdict-markdown.ts';
import { toError } from '@shared/resilience/to-error.ts';

import {
    readPublicationWorkloadJudgedRun,
    type PublicationWorkloadRunFiles
} from './read-publication-workload-judged-run.ts';

export interface WritePublicationWorkloadVerdictInput extends PublicationWorkloadRunFiles {
    readonly outDir: string;
}

/** 0 for a pass alone. A run that is neither passed nor failed, since it cannot be judged or is void, is told apart from a failed one. */
export const PUBLICATION_WORKLOAD_VERDICT_EXIT_CODES: Readonly<Record<PublicationWorkloadVerdict['outcome'], number>> =
    {
        passed: 0,
        failed: 1,
        unusable: 2
    };

/**
 * Judges a run of the family from its artifacts, and writes `publication-workload-verdict.json` and `.md` and, where the
 * evidence gave them, `publication-workload-figures.json`. It throws for a manifest that is none of the family's.
 */
export async function writePublicationWorkloadVerdict(
    input: WritePublicationWorkloadVerdictInput
): Promise<PublicationWorkloadVerdict> {
    const { verdict } = await readPublicationWorkloadJudgedRun(input);
    await mkdir(input.outDir, { recursive: true });
    if (verdict.outcome !== 'unusable' && verdict.evidence === 'whole') {
        const { figures, ...record } = verdict;
        await writeRecord(input.outDir, 'publication-workload-verdict.json', record);
        await writeRecord(input.outDir, 'publication-workload-figures.json', figures);
    }
    else {
        await writeRecord(input.outDir, 'publication-workload-verdict.json', verdict);
    }
    await writeFile(
        path.join(input.outDir, 'publication-workload-verdict.md'),
        toPublicationWorkloadVerdictMarkdown(verdict)
    );
    return verdict;
}

async function writeRecord(outDir: string, fileName: string, record: object): Promise<void> {
    await writeFile(path.join(outDir, fileName), `${JSON.stringify(record, null, 2)}\n`);
}

function readRequiredArgument(args: readonly string[], name: string): string {
    const index = args.indexOf(name);
    const value = index === -1 ? undefined : args[index + 1];
    if (value === undefined || value.startsWith('--')) {
        throw new Error(
            'Usage: npx tsx apps/rallar-black-box/scripts/publication-workload-verdict/write-publication-workload-verdict.ts ' +
                '--artifact-dir <dir> --manifest <file> --out-dir <dir>'
        );
    }
    return value;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    try {
        const args = process.argv.slice(2);
        const outDir = readRequiredArgument(args, '--out-dir');
        const verdict = await writePublicationWorkloadVerdict({
            artifactDir: readRequiredArgument(args, '--artifact-dir'),
            manifestPath: readRequiredArgument(args, '--manifest'),
            outDir
        });
        console.log(`Publication workload verdict: ${verdict.outcome}; wrote ${outDir}`);
        process.exitCode = PUBLICATION_WORKLOAD_VERDICT_EXIT_CODES[verdict.outcome];
    }
    catch (error) {
        console.error(toError(error).message);
        process.exitCode = PUBLICATION_WORKLOAD_VERDICT_EXIT_CODES.unusable;
    }
}
