import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '../../shared/api/api-json-value.ts';
import type { DistributedRunArtifactFiles } from './distributed-artifact-analysis.ts';
import { DistributedArtifactJournal } from './distributed-artifact-pipeline/distributed-artifact-journal.ts';
import type { DistributedArtifactEnvelopeProjection } from './distributed-artifact-workspace-contracts.ts';

export type DistributedArtifactPipelineFileStatus =
    | 'missing'
    | 'empty'
    | 'parsed'
    | 'malformed';

export type ParsedDistributedArtifactJsonFile = Readonly<{
    fileName: string;
    format: 'json';
    status: DistributedArtifactPipelineFileStatus;
    text?: string;
    value?: ApiJsonValue;
    message?: string;
}>;

export type ParsedDistributedArtifactJsonlRow = Readonly<{
    lineNumber: number;
    status: 'parsed' | 'malformed';
    value?: ApiJsonValue;
    message?: string;
}>;

export type ParsedDistributedArtifactJsonlFile = Readonly<{
    fileName: string;
    format: 'jsonl';
    status: DistributedArtifactPipelineFileStatus;
    text?: string;
    rows: readonly ParsedDistributedArtifactJsonlRow[];
    message?: string;
}>;

export type ParsedDistributedArtifactTextFile = Readonly<{
    fileName: string;
    format: 'text';
    status: DistributedArtifactPipelineFileStatus;
    text?: string;
    value?: string;
    message?: string;
}>;

export type ParsedDistributedArtifactFile =
    | ParsedDistributedArtifactJsonFile
    | ParsedDistributedArtifactJsonlFile
    | ParsedDistributedArtifactTextFile;

export type DistributedArtifactPipelineTelemetry = Readonly<{
    pipelinePassCount: number;
    sourceCollectionPassCount: number;
    sourceFileVisitCount: number;
    jsonDocumentParseCount: number;
    jsonDocumentParseCountByFile: Readonly<Record<string, number>>;
    jsonlFilePassCount: number;
    jsonlFilePassCountByFile: Readonly<Record<string, number>>;
    jsonlRowParseCount: number;
    jsonlRowParseCountByFile: Readonly<Record<string, number>>;
}>;

export type ParsedDistributedArtifactPipeline = Readonly<{
    source: 'loose-files' | 'bundle-envelope';
    envelope?: ParsedDistributedArtifactJsonFile;
    projection: DistributedArtifactEnvelopeProjection;
    projectedFiles: DistributedRunArtifactFiles;
    files: Readonly<Record<string, ParsedDistributedArtifactFile>>;
    telemetry: DistributedArtifactPipelineTelemetry;
}>;

export type DistributedArtifactPipelineOptions = Readonly<{
    projection?: 'auto' | 'literal-loose-files';
}>;

interface MutablePipelineTelemetry {
    pipelinePassCount: number;
    sourceCollectionPassCount: number;
    sourceFileVisitCount: number;
    jsonDocumentParseCount: number;
    jsonDocumentParseCountByFile: Record<string, number>;
    jsonlFilePassCount: number;
    jsonlFilePassCountByFile: Record<string, number>;
    jsonlRowParseCount: number;
    jsonlRowParseCountByFile: Record<string, number>;
}

type SourceEntry = readonly [fileName: string, value: ApiJsonValue | undefined];

type CachedJsonParse = Readonly<{
    text: string;
    status: 'parsed' | 'malformed';
    value?: ApiJsonValue;
    detail?: string;
}>;

type CachedJsonlParse = Readonly<{
    text: string;
    file: ParsedDistributedArtifactJsonlFile;
}>;

type EnvelopeCandidate = Readonly<{
    fileName: string;
    text: string;
    parsed: ApiJsonObject;
}>;

export function parseDistributedArtifactPipeline(
    inputFiles: DistributedRunArtifactFiles,
    options: DistributedArtifactPipelineOptions = {}
): ParsedDistributedArtifactPipeline {
    return parseCollection({
        inputFiles,
        options,
        cache: createParseCache(),
        journals: []
    });
}

interface ParseCache {
    readonly telemetry: MutablePipelineTelemetry;
    readonly jsonCache: Record<string, CachedJsonParse>;
    readonly jsonlCache: Record<string, CachedJsonlParse>;
}

// Envelope contents have a new file namespace, but count toward the same pipeline pass.
function createParseCache(telemetry = createTelemetry()): ParseCache {
    return { telemetry, jsonCache: nullRecord<CachedJsonParse>(), jsonlCache: nullRecord<CachedJsonlParse>() };
}

interface Collection {
    readonly inputFiles: DistributedRunArtifactFiles;
    readonly options: DistributedArtifactPipelineOptions;
    readonly cache: ParseCache;
    readonly journals: readonly ParsedDistributedArtifactJsonlFile[];
}

/**
 * For computeParsedRunAnalysis and consumers of parsed rows. Streamed journals live in
 * files only. Consumers needing raw bundle text or projectedFiles for provenance must
 * use parseDistributedArtifactPipeline with complete strings. A metadata-selected
 * response remains a literal document, even with a .jsonl suffix.
 */
export async function parseLooseArtifactStreams(
    files: DistributedRunArtifactFiles,
    streams: ReadonlyMap<string, AsyncIterable<string> | Iterable<string>>
): Promise<ParsedDistributedArtifactPipeline> {
    const cache = createParseCache();
    const response = selectedControlResponseFile(files, cache);
    const inputFiles = { ...files };
    const journals: ParsedDistributedArtifactJsonlFile[] = [];
    for (const [name, stream] of streams) {
        if (hasOwn(files, name) || fileFormat(name) !== 'jsonl') {
            throw new Error('Expected a separate loose JSONL journal');
        }
        if (name === response) {
            const parts: string[] = [];
            for await (const part of stream) {
                parts.push(part);
            }
            setRecordValue(inputFiles, name, parts.join(''));
            continue;
        }
        const journal = new DistributedArtifactJournal(name);
        for await (const part of stream) {
            journal.write(part);
        }
        journals.push(journal.finish());
    }
    return parseCollection({
        inputFiles,
        options: { projection: 'literal-loose-files' },
        cache,
        journals
    });
}

function parseCollection(
    { inputFiles, options, cache, journals }: Collection
): ParsedDistributedArtifactPipeline {
    const { telemetry } = cache;
    const inputEntries = ownEntries(inputFiles)
        .sort(([left], [right]) => left.localeCompare(right));
    const definedInputEntries = inputEntries.filter(
        (entry): entry is readonly [string, string] => typeof entry[1] === 'string'
    );
    const candidates: EnvelopeCandidate[] = [];
    const selectedInputControlResponseFile = selectedControlResponseFile(
        inputFiles,
        cache
    );

    for (const [fileName, text] of definedInputEntries) {
        if (text.trim().length === 0) {
            continue;
        }
        const parsed = selectedInputControlResponseFile !== fileName &&
                fileFormat(fileName) === 'jsonl'
            ? singleParsedJsonlValue(
                parseJsonlFile(fileName, text, cache)
            )
            : parseJsonValue(fileName, text, cache);
        if (
            options.projection !== 'literal-loose-files' &&
            selectedInputControlResponseFile !== fileName &&
            parsed?.status === 'parsed' &&
            isApiJsonObject(parsed.value) &&
            hasOwn(parsed.value, 'files') &&
            (
                hasOwn(parsed.value, 'artifactSchemaVersion') ||
                hasOwn(parsed.value, 'distributedRunId') ||
                hasOwn(parsed.value, 'generatedAtEpochMs')
            )
        ) {
            candidates.push({ fileName, text, parsed: parsed.value });
        }
    }

    const resolved = resolveProjection(inputEntries, definedInputEntries, candidates);
    const projectedFiles = resolved.projection.files;
    const sourceEntries = resolved.sourceEntries;
    const projectedCache = resolved.projection.source === 'loose-files' ? cache : createParseCache(telemetry);
    telemetry.sourceCollectionPassCount = 1;
    telemetry.sourceFileVisitCount = sourceEntries.length;

    const controlResponseFile = selectedControlResponseFile(
        projectedFiles,
        projectedCache
    );
    const files = nullRecord<ParsedDistributedArtifactFile>();
    for (const [fileName, value] of sourceEntries) {
        const file = resolved.invalidFiles.has(fileName)
            ? malformedEnvelopeFile(fileName, telemetry)
            : parseSourceFile([fileName, value], controlResponseFile === fileName, projectedCache);
        setRecordValue(files, fileName, file);
    }

    for (const journal of journals) {
        setRecordValue(files, journal.fileName, journal);
        countJournal(journal, telemetry);
        telemetry.sourceFileVisitCount++;
    }
    return {
        source: resolved.projection.source,
        ...(resolved.envelope ? { envelope: resolved.envelope } : {}),
        projection: resolved.projection,
        projectedFiles,
        files,
        telemetry
    };
}

export function distributedArtifactPipelineFile(
    pipeline: ParsedDistributedArtifactPipeline,
    fileName: string
): ParsedDistributedArtifactFile {
    return hasOwn(pipeline.files, fileName)
        ? pipeline.files[fileName] as ParsedDistributedArtifactFile
        : missingFile(fileName);
}

export function distributedArtifactPipelineJsonValue(
    pipeline: ParsedDistributedArtifactPipeline,
    fileName: string
): ApiJsonValue | undefined {
    const file = distributedArtifactPipelineFile(pipeline, fileName);
    return file.format === 'json' && file.status === 'parsed'
        ? file.value
        : undefined;
}

export function distributedArtifactPipelineJsonRecord(
    pipeline: ParsedDistributedArtifactPipeline,
    fileName: string
): ApiJsonObject {
    const value = distributedArtifactPipelineJsonValue(pipeline, fileName);
    return isApiJsonObject(value) ? value : {};
}

export function distributedArtifactPipelineJsonlRows(
    pipeline: ParsedDistributedArtifactPipeline,
    fileName: string
): readonly ParsedDistributedArtifactJsonlRow[] {
    const file = distributedArtifactPipelineFile(pipeline, fileName);
    return file.format === 'jsonl' ? file.rows : [];
}

interface ResolvedProjection {
    readonly projection: DistributedArtifactEnvelopeProjection;
    readonly envelope?: ParsedDistributedArtifactJsonFile;
    readonly sourceEntries: readonly SourceEntry[];
    readonly invalidFiles: ReadonlySet<string>;
}

function resolveProjection(
    inputEntries: readonly SourceEntry[],
    definedInputEntries: readonly (readonly [string, string])[],
    candidates: readonly EnvelopeCandidate[]
): ResolvedProjection {
    const candidate = candidates[0];
    if (!candidate) {
        const projectedFiles = nullRecord<string | undefined>();
        for (const [fileName, value] of inputEntries) {
            setRecordValue(
                projectedFiles,
                fileName,
                typeof value === 'string' ? value : undefined
            );
        }
        return {
            projection: {
                source: 'loose-files',
                files: projectedFiles,
                invalidFiles: nullRecord<string>(),
                outerIgnoredFiles: []
            },
            sourceEntries: inputEntries,
            invalidFiles: new Set()
        };
    }

    const envelopeFiles = isApiJsonObject(candidate.parsed.files)
        ? candidate.parsed.files
        : nullRecord<ApiJsonValue>();
    const sourceEntries = ownEntries(envelopeFiles);
    const projectedFiles = nullRecord<string>();
    const invalidFiles = nullRecord<string>();
    const invalidFileNames = new Set<string>();
    for (const [fileName, value] of sourceEntries) {
        if (typeof value === 'string') {
            setRecordValue(projectedFiles, fileName, value);
        }
        else {
            const message = `${fileName} must contain text in the artifact envelope.`;
            setRecordValue(invalidFiles, fileName, message);
            invalidFileNames.add(fileName);
        }
    }

    const validationFailures: string[] = [];
    if (!isApiJsonObject(candidate.parsed.files)) {
        validationFailures.push('files must be an object of artifact filename to text');
    }
    const artifactSchemaVersion = finiteInteger(candidate.parsed.artifactSchemaVersion);
    if (artifactSchemaVersion === undefined) {
        validationFailures.push('artifactSchemaVersion must be a finite integer');
    }
    const distributedRunId = typeof candidate.parsed.distributedRunId === 'string' &&
            candidate.parsed.distributedRunId.trim().length > 0
        ? candidate.parsed.distributedRunId
        : undefined;
    if (distributedRunId === undefined) {
        validationFailures.push('distributedRunId must be a non-empty string');
    }
    const generatedAtEpochMs = finiteNumber(candidate.parsed.generatedAtEpochMs);
    if (generatedAtEpochMs === undefined) {
        validationFailures.push('generatedAtEpochMs must be a finite number');
    }

    const ambiguous = candidates.length > 1 || definedInputEntries.length > 1;
    const fatalMessage = ambiguous
        ? candidates.length > 1
            ? `Select exactly one artifact envelope; found ${candidates.map((item) => item.fileName).join(', ')}.`
            : `Artifact envelope ${candidate.fileName} cannot be combined with loose files in one import.`
        : validationFailures.length > 0
        ? `${candidate.fileName} is not a compatible artifact envelope: ${validationFailures.join('; ')}.`
        : undefined;
    const projection: DistributedArtifactEnvelopeProjection = {
        source: 'bundle-envelope',
        files: projectedFiles,
        envelopeFileName: candidate.fileName,
        artifactSchemaVersion,
        generatedAtEpochMs,
        distributedRunId,
        invalidFiles,
        outerIgnoredFiles: definedInputEntries
            .map(([fileName]) => fileName)
            .filter((fileName) => fileName !== candidate.fileName),
        invalidSchemaMessage: artifactSchemaVersion === undefined
            ? `${candidate.fileName} has an invalid artifactSchemaVersion.`
            : undefined,
        fatal: fatalMessage === undefined
            ? undefined
            : { code: ambiguous ? 'ambiguous-envelope' : 'incompatible-file', message: fatalMessage }
    };
    return {
        projection,
        envelope: {
            fileName: candidate.fileName,
            format: 'json',
            status: 'parsed',
            text: candidate.text,
            value: candidate.parsed
        },
        sourceEntries,
        invalidFiles: invalidFileNames
    };
}

function selectedControlResponseFile(
    files: DistributedRunArtifactFiles,
    cache: ParseCache
): string | undefined {
    const fileName = 'control-post-error-metadata.json';
    if (!hasOwn(files, fileName)) {
        return undefined;
    }
    const text = files[fileName];
    if (typeof text !== 'string' || text.trim().length === 0) {
        return undefined;
    }
    const parsed = parseJsonValue(fileName, text, cache);
    return parsed.status === 'parsed' && isApiJsonObject(parsed.value) &&
            typeof parsed.value.responseFile === 'string'
        ? parsed.value.responseFile
        : undefined;
}

function parseSourceFile(
    [fileName, value]: SourceEntry,
    forceJson: boolean,
    cache: ParseCache
): ParsedDistributedArtifactFile {
    const text = typeof value === 'string' ? value : undefined;
    const format = forceJson ? 'json' : fileFormat(fileName);
    if (format === 'jsonl') {
        return parseJsonlFile(fileName, text, cache);
    }
    if (format === 'json') {
        return parseJsonDocument(fileName, text, cache);
    }
    if (text === undefined) {
        return { fileName, format: 'text', status: 'missing' };
    }
    if (text.trim().length === 0) {
        return { fileName, format: 'text', status: 'empty', text };
    }
    return { fileName, format: 'text', status: 'parsed', text, value: text };
}

function parseJsonDocument(
    fileName: string,
    text: string | undefined,
    cache: ParseCache
): ParsedDistributedArtifactJsonFile {
    const { telemetry } = cache;
    initializeCount(telemetry.jsonDocumentParseCountByFile, fileName);
    if (text === undefined) {
        return { fileName, format: 'json', status: 'missing' };
    }
    if (text.trim().length === 0) {
        return { fileName, format: 'json', status: 'empty', text };
    }
    const parsed = parseJsonValue(fileName, text, cache);
    return parsed.status === 'parsed'
        ? { fileName, format: 'json', status: 'parsed', text, value: parsed.value }
        : {
            fileName,
            format: 'json',
            status: 'malformed',
            text,
            message: `${fileName} is not valid JSON: ${parsed.detail}`
        };
}

function parseJsonValue(
    fileName: string,
    text: string,
    cache: ParseCache
): CachedJsonParse {
    const { telemetry, jsonCache } = cache;
    initializeCount(telemetry.jsonDocumentParseCountByFile, fileName);
    const cached = hasOwn(jsonCache, fileName) ? jsonCache[fileName] : undefined;
    if (cached?.text === text) {
        return cached;
    }
    telemetry.jsonDocumentParseCount += 1;
    incrementCount(telemetry.jsonDocumentParseCountByFile, fileName);
    try {
        const parsed = { text, status: 'parsed' as const, value: JSON.parse(text) };
        setRecordValue(jsonCache, fileName, parsed);
        return parsed;
    }
    catch (error) {
        const parsed = {
            text,
            status: 'malformed' as const,
            detail: error instanceof Error ? error.message : String(error)
        };
        setRecordValue(jsonCache, fileName, parsed);
        return parsed;
    }
}

function parseJsonlFile(
    fileName: string,
    text: string | undefined,
    cache: ParseCache
): ParsedDistributedArtifactJsonlFile {
    const { telemetry, jsonlCache } = cache;
    initializeCount(telemetry.jsonlFilePassCountByFile, fileName);
    initializeCount(telemetry.jsonlRowParseCountByFile, fileName);
    if (text === undefined) {
        return { fileName, format: 'jsonl', status: 'missing', rows: [] };
    }
    const cached = hasOwn(jsonlCache, fileName) ? jsonlCache[fileName] : undefined;
    if (cached?.text === text) {
        return cached.file;
    }

    const journal = new DistributedArtifactJournal(fileName);
    journal.write(text);
    const file = { ...journal.finish(), text };
    countJournal(file, telemetry);
    setRecordValue(jsonlCache, fileName, { text, file });
    return file;
}

function malformedEnvelopeFile(
    fileName: string,
    telemetry: MutablePipelineTelemetry
): ParsedDistributedArtifactFile {
    const format = fileFormat(fileName);
    if (format === 'json') {
        initializeCount(telemetry.jsonDocumentParseCountByFile, fileName);
        return {
            fileName,
            format,
            status: 'malformed',
            message: `${fileName} must contain text in the artifact envelope.`
        };
    }
    if (format === 'jsonl') {
        initializeCount(telemetry.jsonlFilePassCountByFile, fileName);
        initializeCount(telemetry.jsonlRowParseCountByFile, fileName);
        return {
            fileName,
            format,
            status: 'malformed',
            rows: [],
            message: `${fileName} must contain text in the artifact envelope.`
        };
    }
    return {
        fileName,
        format,
        status: 'malformed',
        message: `${fileName} must contain text in the artifact envelope.`
    };
}

function missingFile(fileName: string): ParsedDistributedArtifactFile {
    const format = fileFormat(fileName);
    if (format === 'jsonl') {
        return { fileName, format, status: 'missing', rows: [] };
    }
    return { fileName, format, status: 'missing' };
}

function fileFormat(fileName: string): ParsedDistributedArtifactFile['format'] {
    if (fileName.endsWith('.jsonl')) {
        return 'jsonl';
    }
    if (fileName.endsWith('.json')) {
        return 'json';
    }
    return 'text';
}

function singleParsedJsonlValue(
    file: ParsedDistributedArtifactJsonlFile
): ParsedDistributedArtifactJsonlRow | undefined {
    return file.rows.length === 1 && file.rows[0]?.status === 'parsed'
        ? file.rows[0]
        : undefined;
}

function countJournal(file: ParsedDistributedArtifactJsonlFile, telemetry: MutablePipelineTelemetry): void {
    telemetry.jsonlFilePassCount++;
    incrementCount(telemetry.jsonlFilePassCountByFile, file.fileName);
    telemetry.jsonlRowParseCount += file.rows.length;
    setRecordValue(telemetry.jsonlRowParseCountByFile, file.fileName, file.rows.length);
}

function createTelemetry(): MutablePipelineTelemetry {
    return {
        pipelinePassCount: 1,
        sourceCollectionPassCount: 0,
        sourceFileVisitCount: 0,
        jsonDocumentParseCount: 0,
        jsonDocumentParseCountByFile: nullRecord<number>(),
        jsonlFilePassCount: 0,
        jsonlFilePassCountByFile: nullRecord<number>(),
        jsonlRowParseCount: 0,
        jsonlRowParseCountByFile: nullRecord<number>()
    };
}

function ownEntries(record: Readonly<Record<string, ApiJsonValue | undefined>>): SourceEntry[] {
    const entries: SourceEntry[] = [];
    for (const fileName in record) {
        if (hasOwn(record, fileName)) {
            entries.push([fileName, record[fileName]]);
        }
    }
    return entries;
}

function initializeCount(counts: Record<string, number>, fileName: string): void {
    if (!hasOwn(counts, fileName)) {
        setRecordValue(counts, fileName, 0);
    }
}

function incrementCount(counts: Record<string, number>, fileName: string): void {
    setRecordValue(counts, fileName, (counts[fileName] ?? 0) + 1);
}

function nullRecord<T>(): Record<string, T> {
    return Object.create(null) as Record<string, T>;
}

function setRecordValue<T>(record: Record<string, T>, key: string, value: T): void {
    Object.defineProperty(record, key, {
        configurable: true,
        enumerable: true,
        writable: true,
        value
    });
}

function hasOwn(record: object, key: string): boolean {
    return Object.prototype.hasOwnProperty.call(record, key);
}

function finiteInteger(value: ApiJsonValue | undefined): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value)
        ? value
        : undefined;
}

function finiteNumber(value: ApiJsonValue | undefined): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
