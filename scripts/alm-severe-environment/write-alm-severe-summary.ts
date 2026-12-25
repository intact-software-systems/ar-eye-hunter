import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { computeAlmSevereSummary } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/summary/compute-alm-severe-summary.ts';
import {
    ALM_SEVERE_SUMMARY_USAGE,
    decodeAlmSevereSummaryArguments
} from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/summary/decode-alm-severe-summary-arguments.ts';
import { toAlmSevereSummaryMarkdown } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/summary/to-alm-severe-summary-markdown.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';

type ReadFile = Readonly<{ path: string; content: ApiJsonValue; }>;

/** Writes `summary.json` and `summary.md`, and answers their paths. The left names every issue, and nothing is written. */
export async function writeAlmSevereSummary(
    words: readonly string[]
): Promise<Either<readonly string[], readonly string[]>> {
    const decoded = decodeAlmSevereSummaryArguments(words);
    if (decoded.right === undefined) {
        return Either.ofLeft([...(decoded.left ?? []), `usage: ${ALM_SEVERE_SUMMARY_USAGE}`]);
    }
    const { outputDirectory, sides } = decoded.right;
    const read = await Promise.all(sides.map(async ({ side, asked, filePaths }) => ({
        side,
        asked,
        files: await Promise.all(filePaths.map(readRunFile))
    })));
    const unread = read.flatMap(({ files }) => files.flatMap(({ left }) => left ?? []));
    const summary = unread.length > 0
        ? Either.ofLeft<readonly string[], never>(unread)
        : computeAlmSevereSummary(
            read.map(({ side, asked, files }) => ({ side, asked, files: files.flatMap(({ right }) => right ?? []) }))
        );
    if (summary.right === undefined) {
        return Either.ofLeft(summary.left ?? []);
    }
    await mkdir(outputDirectory, { recursive: true });
    const jsonPath = path.join(outputDirectory, 'summary.json');
    const markdownPath = path.join(outputDirectory, 'summary.md');
    await writeFile(jsonPath, `${JSON.stringify(summary.right, undefined, 2)}\n`);
    await writeFile(markdownPath, toAlmSevereSummaryMarkdown(summary.right));
    return Either.ofRight([jsonPath, markdownPath]);
}

async function readRunFile(filePath: string): Promise<Either<string, ReadFile>> {
    try {
        const content: ApiJsonValue = JSON.parse(await readFile(filePath, 'utf8'));
        return Either.ofRight({ path: filePath, content });
    }
    catch (error) {
        return Either.ofLeft(`${filePath} cannot be read: ${toError(error).message}`);
    }
}
