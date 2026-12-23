import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Published with each site: its script files, and since when each older one is no longer part of the newest build. */
const LIST_FILE = 'older-page-files.json';
const LIST_VERSION = 1;
/** Every file in this folder carries a hash of its content in its name, so an older one never means something else. */
const KEPT_FOLDER = 'assets';
const KEPT_PATH = /^assets\/\w[\w.-]*$/u;
const PARALLEL_READS = 32;
const READ_ATTEMPTS = 3;

export interface KeepOlderPageFilesInput {
    /** The new build. Older files are added to it. */
    readonly siteDirectory: string;
    readonly liveOrigin: string;
    /** For an older file that must not be served any longer: publishes the new build alone. */
    readonly dropOlderFiles: boolean;
    readonly nowEpochMs: number;
    readonly maxAgeMs: number;
    readonly maxSiteFiles: number;
    /** For all reads together. What is not read by then is left out. */
    readonly deadlineMs: number;
}

export interface OlderPageFilesReport {
    /** False when the live site gave no list that this program wrote: nothing older can be kept. */
    readonly listed: boolean;
    readonly kept: number;
    readonly keptBytes: number;
    readonly expired: number;
    readonly overLimit: number;
    readonly unreadable: readonly string[];
}

interface PageFile {
    readonly path: string;
    readonly sha256: string;
    /** Null while the file is part of the newest build. */
    readonly replacedAtEpochMs: number | null;
}

interface OlderPageFile extends PageFile {
    readonly replacedAtEpochMs: number;
}

/** Adds the files of recently replaced builds to a new build, so pages that are still open can load their later parts. */
export async function keepOlderPageFiles(input: KeepOlderPageFilesInput): Promise<OlderPageFilesReport> {
    const signal = AbortSignal.timeout(input.deadlineMs);
    const siteFiles = await readSiteFiles(input.siteDirectory);
    const current = await readCurrentFiles(input.siteDirectory, siteFiles);
    const live = input.dropOlderFiles ? [] : await readLiveList(input.liveOrigin, signal);

    const older = computeOlderFiles(live ?? [], current, input.nowEpochMs);
    const recent = older.filter(({ replacedAtEpochMs }) => input.nowEpochMs - replacedAtEpochMs <= input.maxAgeMs);
    const wanted = recent.slice(0, Math.max(0, input.maxSiteFiles - siteFiles.length - 1));
    const { kept, keptBytes } = await copyLiveFiles(input, wanted, signal);

    const list = { version: LIST_VERSION, files: [...current, ...kept] };
    await writeFile(path.join(input.siteDirectory, LIST_FILE), JSON.stringify(list));
    return {
        listed: live !== undefined,
        kept: kept.length,
        keptBytes,
        expired: older.length - recent.length,
        overLimit: recent.length - wanted.length,
        unreadable: wanted.filter((file) => !kept.includes(file)).map((file) => file.path)
    };
}

/** Newest first, so a limit takes away the files replaced longest ago. */
function computeOlderFiles(
    live: readonly PageFile[],
    current: readonly PageFile[],
    nowEpochMs: number
): readonly OlderPageFile[] {
    const currentPaths = new Set(current.map((file) => file.path));
    return live
        .filter((file) => !currentPaths.has(file.path))
        .map((file) => ({ ...file, replacedAtEpochMs: file.replacedAtEpochMs ?? nowEpochMs }))
        .sort((left, right) => right.replacedAtEpochMs - left.replacedAtEpochMs);
}

async function readSiteFiles(siteDirectory: string): Promise<readonly string[]> {
    const entries = await readdir(siteDirectory, { recursive: true, withFileTypes: true });
    return entries
        .filter((entry) => entry.isFile())
        .map((entry) => path.relative(siteDirectory, path.join(entry.parentPath, entry.name)));
}

async function readCurrentFiles(siteDirectory: string, siteFiles: readonly string[]): Promise<readonly PageFile[]> {
    const paths = siteFiles.filter((file) => file.startsWith(`${KEPT_FOLDER}/`) && KEPT_PATH.test(file));
    return Promise.all(paths.map(async (file) => ({
        path: file,
        sha256: toSha256(await readFile(path.join(siteDirectory, file))),
        replacedAtEpochMs: null
    })));
}

async function readLiveList(liveOrigin: string, signal: AbortSignal): Promise<readonly PageFile[] | undefined> {
    const bytes = await readLiveFile(liveOrigin, LIST_FILE, signal);
    return bytes === undefined ? undefined : decodeList(bytes.toString('utf8'));
}

function decodeList(text: string): readonly PageFile[] | undefined {
    try {
        const list = JSON.parse(text) as { readonly version?: number; readonly files?: readonly PageFile[]; } | null;
        const valid = list?.version === LIST_VERSION && Array.isArray(list.files) && list.files.every(isPageFile) &&
            new Set(list.files.map((file) => file.path)).size === list.files.length;
        return valid ? list.files : undefined;
    }
    catch {
        return undefined;
    }
}

function isPageFile(file: PageFile | null): boolean {
    return typeof file?.path === 'string' && KEPT_PATH.test(file.path) && typeof file.sha256 === 'string' &&
        (file.replacedAtEpochMs === null || Number.isFinite(file.replacedAtEpochMs));
}

async function copyLiveFiles(
    { siteDirectory, liveOrigin }: KeepOlderPageFilesInput,
    wanted: readonly OlderPageFile[],
    signal: AbortSignal
): Promise<{ readonly kept: readonly OlderPageFile[]; readonly keptBytes: number; }> {
    const kept: OlderPageFile[] = [];
    let keptBytes = 0;
    const waiting = wanted.values();
    const copyWaiting = async (): Promise<void> => {
        for (const file of waiting) {
            const bytes = await readLiveFile(liveOrigin, file.path, signal);
            if (bytes !== undefined && toSha256(bytes) === file.sha256) {
                await writeFile(path.join(siteDirectory, file.path), bytes, { flag: 'wx' });
                kept.push(file);
                keptBytes += bytes.byteLength;
            }
        }
    };
    await Promise.all(Array.from({ length: PARALLEL_READS }, copyWaiting));
    return { kept, keptBytes };
}

async function readLiveFile(liveOrigin: string, file: string, signal: AbortSignal): Promise<Buffer | undefined> {
    for (let attempt = 0; attempt < READ_ATTEMPTS && !signal.aborted; attempt++) {
        try {
            const response = await fetch(new URL(file, liveOrigin), { signal });
            const bytes = Buffer.from(await response.arrayBuffer());
            if (response.ok) {
                return bytes;
            }
        }
        catch {
            // The next attempt, or the caller's report of what could not be read, answers this.
        }
    }
    return undefined;
}

function toSha256(bytes: Uint8Array): string {
    return createHash('sha256').update(bytes).digest('hex');
}
