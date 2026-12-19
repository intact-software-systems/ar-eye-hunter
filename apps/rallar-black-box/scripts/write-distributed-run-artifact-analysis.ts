import { createReadStream } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
    computeParsedRunAnalysis,
    type DistributedRunArtifactAnalysis,
    type DistributedRunArtifactRejection
} from '@shared-test/rallar-bb-test/distributed-artifact-analysis.ts';
import { computeLoginTiming } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/compute-login-timing.ts';
import { computeRtcSignalingTrace } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/compute-rtc-signaling-trace.ts';

import {
    distributedArtifactPipelineJsonlRows,
    parseLooseArtifactStreams,
    type ParsedDistributedArtifactPipeline
} from '@shared-test/rallar-bb-test/distributed-artifact-pipeline.ts';
import type { Either } from '@shared/resilience/Either.ts';

import { toSafeApiTimingRecord } from './to-safe-api-timing-record.ts';

export interface WriteDistributedRunArtifactAnalysisInput {
    readonly artifactDir: string;
    readonly outDir: string;
    readonly generatedAtEpochMs: number;
    /** Absent for a browser-only recording. */
    readonly apiJournal?: string;
    /** Per-agent volatile queue observations from this disposable PostgreSQL fleet only. */
    readonly browserClaimsDir?: string;
}

async function main(): Promise<void> {
    const args = toCommandLineOptions(process.argv.slice(2));
    const artifactDir = args['artifact-dir'];
    if (!artifactDir) {
        console.error('Missing required --artifact-dir <path>.');
        process.exitCode = 1;
        return;
    }
    const analyzed = await writeDistributedRunArtifactAnalysis({
        artifactDir,
        apiJournal: args['api-journal'],
        browserClaimsDir: args['browser-claims-dir'],
        outDir: args['out-dir'] ?? join(artifactDir, 'analysis'),
        generatedAtEpochMs: Date.now()
    });
    if (analyzed.left !== undefined) {
        console.error(analyzed.left.message);
        process.exitCode = 1;
    }
}

export async function writeDistributedRunArtifactAnalysis(
    input: WriteDistributedRunArtifactAnalysisInput
): Promise<Either<DistributedRunArtifactRejection, DistributedRunArtifactAnalysis>> {
    const { parsed, hasRtc } = await readArtifactFiles(input.artifactDir);
    const analyzed = computeParsedRunAnalysis(parsed, input.generatedAtEpochMs);
    if (analyzed.right !== undefined) {
        await writeAnalysisFiles(input.outDir, analyzed.right);
        const loginPath = join(input.outDir, 'login-timing.json');
        const journal = input.apiJournal ? await readFile(input.apiJournal, 'utf8') : undefined;
        if (journal !== undefined) {
            const login = computeLoginTiming(toApiTimings(journal));
            await writeFile(loginPath, JSON.stringify(login) + '\n');
        }
        else {
            await rm(loginPath, { force: true });
        }
        const path = join(input.outDir, 'rtc-signaling.json');
        if (analyzed.right.variant === 'distributed-run' && hasRtc) {
            const trace = computeRtcSignalingTrace({
                runId: analyzed.right.analysis.controlRunId,
                browserClaims: input.browserClaimsDir ? await readBrowserClaims(input.browserClaimsDir) : undefined,
                events: distributedArtifactPipelineJsonlRows(parsed, 'events.jsonl'),
                timings: toApiTimings(journal ?? '')
            });
            await writeFile(path, JSON.stringify(trace) + '\n');
        }
        else {
            await rm(path, { force: true });
        }
    }
    return analyzed;
}

async function readBrowserClaims(directory: string): Promise<Map<string, string>> {
    const journals = new Map<string, string>();
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        const match = /^browser-claims-(.+)\.jsonl$/.exec(entry.name);
        if (match && entry.isFile()) {
            journals.set(match[1], await readFile(join(directory, entry.name), 'utf8'));
        }
    }
    return journals;
}

function* toApiTimings(journal: string) {
    for (const line of journal.split('\n')) {
        const start = line.indexOf('{');
        if (start < 0) {
            continue;
        }
        const timing = toSafeApiTimingRecord(line.slice(start));
        if (timing) {
            yield timing;
        }
    }
}

async function writeAnalysisFiles(outDir: string, artifactAnalysis: DistributedRunArtifactAnalysis): Promise<void> {
    const analysis = artifactAnalysis.analysis;
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, 'analysis.json'), `${JSON.stringify(analysis, null, 2)}\n`);
    await writeFile(join(outDir, 'summary.md'), analysis.summaryMarkdown);
    if (!analysis.ok) {
        await writeFile(join(outDir, 'fix-proposal.md'), analysis.fixProposalMarkdown);
    }
    if (artifactAnalysis.variant === 'distributed-run' && artifactAnalysis.analysis.performanceMarkdown !== undefined) {
        await writeFile(join(outDir, 'performance.md'), artifactAnalysis.analysis.performanceMarkdown);
    }
}

interface LooseArtifacts {
    readonly parsed: ParsedDistributedArtifactPipeline;
    readonly hasRtc: boolean;
}

async function readArtifactFiles(artifactDir: string): Promise<LooseArtifacts> {
    const entries = (await readdir(artifactDir, { withFileTypes: true })).filter((entry) => entry.isFile());
    const files: Record<string, string> = Object.create(null);
    const journals = new Map<string, AsyncIterable<string>>();
    let hasRtc = false;
    async function* chunks(path: string, events: boolean): AsyncGenerator<string> {
        const marker = 'rallar.browser.rtc.';
        let tail = '';
        for await (const chunk of createReadStream(path, { encoding: 'utf8' })) {
            if (events && !hasRtc) {
                const text = tail + chunk;
                hasRtc = text.includes(marker);
                tail = text.slice(1 - marker.length);
            }
            yield chunk;
        }
    }
    for (const { name } of entries) {
        const path = join(artifactDir, name);
        if (name.endsWith('.jsonl')) {
            journals.set(name, chunks(path, name === 'events.jsonl'));
        }
        else {
            files[name] = await readFile(path, 'utf8');
        }
    }
    const parsed = await parseLooseArtifactStreams(files, journals);
    return { parsed, hasRtc };
}

function toCommandLineOptions(args: readonly string[]): Record<string, string | undefined> {
    const parsed: Record<string, string | undefined> = {};
    for (let index = 0; index < args.length; index += 1) {
        const arg = args[index];
        if (!arg.startsWith('--')) {
            continue;
        }
        const key = arg.slice(2);
        const next = args[index + 1];
        if (next && !next.startsWith('--')) {
            parsed[key] = next;
            index += 1;
        }
        else {
            parsed[key] = '1';
        }
    }
    return parsed;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    main().catch((error) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    });
}
