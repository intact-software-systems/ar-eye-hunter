import type { ControlDistributedRunArtifactBundle } from '../control-snapshots.ts';
import {
    distributedArtifactPipelineFile,
    type ParsedDistributedArtifactPipeline
} from '../distributed-artifact-pipeline.ts';
import type { DistributedRunArtifactValidation } from './distributed-run-row-contracts.ts';

export function validateDistributedRunArtifact(
    bundle: ControlDistributedRunArtifactBundle | undefined
): DistributedRunArtifactValidation {
    return validateBundle(bundle, undefined);
}

export function validateDistributedRunArtifactFromParsed(
    bundle: ControlDistributedRunArtifactBundle | undefined,
    parsed: ParsedDistributedArtifactPipeline
): DistributedRunArtifactValidation {
    return validateBundle(bundle, parsed);
}

function validateBundle(
    bundle: ControlDistributedRunArtifactBundle | undefined,
    parsed: ParsedDistributedArtifactPipeline | undefined
): DistributedRunArtifactValidation {
    if (!bundle) {
        return {
            status: 'not-loaded',
            fileCount: 0,
            message: 'Artifact bundle has not been loaded.'
        };
    }
    // A streamed journal retains its parsed evidence without a raw string in bundle.files.
    let fileCount = Object.keys(bundle.files).length;
    if (parsed?.source === 'loose-files') {
        for (const name of ['events.jsonl', 'results.jsonl'] as const) {
            const file = parsed.files[name];
            if (
                file?.format === 'jsonl' && file.status !== 'missing' && file.text === undefined &&
                !Object.hasOwn(bundle.files, name)
            ) {
                fileCount++;
            }
        }
    }
    const baseRequiredFiles = [
        'distributed-run.json',
        'manifest.json',
        'control-run.json'
    ] as const;
    const v2RequiredFiles = [
        'report.json',
        'failures.json',
        'metadata.json'
    ] as const;
    const requiredFiles = bundle.artifactSchemaVersion >= 2
        ? [...baseRequiredFiles, ...v2RequiredFiles]
        : [...baseRequiredFiles];
    const missing = requiredFiles.filter((fileName) => bundle.files[fileName] === undefined);
    if (missing.length > 0) {
        return {
            status: 'missing-file',
            fileCount,
            message: `Missing ${missing.join(', ')}.`
        };
    }
    for (const fileName of requiredFiles) {
        if (!parsed) {
            try {
                JSON.parse(bundle.files[fileName] ?? '');
            }
            catch (error) {
                return {
                    status: 'invalid-json',
                    fileCount,
                    message: error instanceof Error ? error.message : String(error)
                };
            }
            continue;
        }
        const parsedFileName = fileName === 'manifest.json' &&
                parsed.projectedFiles['manifest.json'] === undefined
            ? 'distributed-run.json'
            : fileName;
        const file = distributedArtifactPipelineFile(parsed, parsedFileName);
        if (file.format !== 'json' || file.status !== 'parsed') {
            const prefix = `${parsedFileName} is not valid JSON: `;
            const message = file.message?.startsWith(prefix)
                ? file.message.slice(prefix.length)
                : file.message ?? `${fileName} is not valid JSON.`;
            return {
                status: 'invalid-json',
                fileCount,
                message
            };
        }
    }
    return {
        status: 'valid',
        fileCount,
        message: bundle.artifactSchemaVersion >= 2
            ? 'Distributed artifact v2 analysis files are present and valid.'
            : 'Distributed artifact v1 snapshot files are present and valid JSON.'
    };
}
