import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { commandOutputMaxBuffer } from '../command-output-max-buffer.mjs';
import { decisionRecordRoot } from './read-decision-entries.ts';
import type { ChangedIndexLine, DecisionRecordChange, NewDecisionEntry } from './read-decision-record-change.ts';

interface EntryParts {
    readonly block: string;
    readonly rest: string;
}

/** Everything that keeps the new entries of the branch from being moved without a loss. */
export function validateMove(repoRoot: string, change: DecisionRecordChange): readonly string[] {
    const texts = new Map(readMarkdownTexts(repoRoot));
    const titleById = toTitles(change.changedIndexLines);
    const entryIds = new Set(change.joinedEntries.map(({ id }) => id));
    const withoutTitle = [...toMisplaced(change), ...toUntitled(change)].filter(({ id }) => !titleById.has(id));
    const repeated = [...Map.groupBy(change.newEntries, ({ id }) => id)].filter(([, entries]) => entries.length > 1);
    return [
        ...readUncommittedRecordPaths(repoRoot).map((line) => `commit these files first: ${line}`),
        ...change.inexactHeadings.map(({ id, path: file }) => `${file}: make the heading of ${id} "### ${id}"`),
        ...repeated.map(([id, entries]) =>
            `${id} is there more than once: ${entries.map((entry) => entry.path).join(', ')}. Keep one`
        ),
        ...withoutTitle.map(({ id }) => `no index line to take the title from: ${id}. Write its own file by hand`),
        ...change.changedIndexLines.filter(({ id }) => !entryIds.has(id)).map(({ id, path: file }) =>
            `${file} lists ${id}, which has no entry. Write the entry, or take the line out`
        ),
        ...toMisplaced(change).filter(({ ownFilePath }) => texts.has(ownFilePath)).map(({ id, ownFilePath }) =>
            `${ownFilePath} is there already; put ${id} into it by hand`
        ),
        ...toMisplaced(change).flatMap((entry) => {
            const section = /^## .*$/mu.exec(toEntryParts(texts.get(entry.path) ?? '', entry.id).block)?.[0];
            return section === undefined
                ? []
                : [`${entry.id} is followed by the section "${section}" in ${entry.path}; move it to ${entry.ownFilePath} by hand`];
        })
    ];
}

/**
 * Gives every new entry of the branch a titled file of its own: its block out of the file it was written into, its
 * title out of the index line, and the links to it. Puts the index back as it was. Returns the files it wrote.
 * The caller has made sure that `validateMove` names nothing.
 */
export function writeOwnDecisionFiles(repoRoot: string, change: DecisionRecordChange): readonly string[] {
    const originalTexts = new Map(readMarkdownTexts(repoRoot));
    const texts = computeMovedTexts(originalTexts, change);
    const written = [...texts].filter(([file, text]) => text !== originalTexts.get(file));
    for (const [file, text] of written) {
        mkdirSync(path.dirname(path.join(repoRoot, file)), { recursive: true });
        writeFileSync(path.join(repoRoot, file), text);
    }
    return written.map(([file]) => file);
}

function computeMovedTexts(
    originalTexts: ReadonlyMap<string, string>,
    change: DecisionRecordChange
): ReadonlyMap<string, string> {
    const texts = new Map(originalTexts);
    const getText = (file: string) => texts.get(file) ?? '';
    const moved = toMisplaced(change);
    const titleById = toTitles(change.changedIndexLines);

    for (const { path: indexPath, line, baseLine } of change.changedIndexLines) {
        texts.set(indexPath, toRestoredIndex(getText(indexPath), line, baseLine));
    }
    for (const entry of moved) {
        const { block, rest } = toEntryParts(getText(entry.path), entry.id);
        texts.set(entry.path, rest);
        texts.set(
            entry.ownFilePath,
            `# ${titleById.get(entry.id)}\n\n${toMovedLinks(block, entry.path, entry.ownFilePath)}`
        );
    }
    for (const entry of toUntitled(change)) {
        texts.set(entry.path, `# ${titleById.get(entry.id)}\n\n${getText(entry.path)}`);
    }

    const ownFilePathByLink = new Map(
        moved.map((entry) => [`${entry.path}#${entry.id.toLowerCase()}`, entry.ownFilePath])
    );
    return new Map([...texts].map(([file, text]) => [file, toRetargetedLinks(text, file, ownFilePathByLink)]));
}

function toMisplaced({ newEntries }: DecisionRecordChange): readonly NewDecisionEntry[] {
    return newEntries.filter((entry) => entry.path !== entry.ownFilePath);
}

function toUntitled({ newEntries }: DecisionRecordChange): readonly NewDecisionEntry[] {
    return newEntries.filter((entry) => entry.path === entry.ownFilePath && !entry.hasTitle);
}

function toTitles(changedIndexLines: readonly ChangedIndexLine[]): ReadonlyMap<string, string> {
    return new Map(
        changedIndexLines.filter(({ baseLine }) => baseLine === undefined).map(({ id, line, path: indexPath }) => [
            id,
            toMovedLinks(toTitle(line), indexPath, `${indexPath.replace(/\.md$/u, '')}/${id}.md`)
        ])
    );
}

function toRestoredIndex(text: string, line: string, baseLine: string | undefined): string {
    const lines = text.split('\n');
    return lines.toSpliced(lines.indexOf(line), 1, ...(baseLine === undefined ? [] : [baseLine])).join('\n');
}

/** `- [D1](…): Title. Status: …`, `- [FJ1](…) Title — status` or `| [TN1](…) | Title | status |`. */
function toTitle(indexLine: string): string {
    const afterLink = indexLine.slice(indexLine.indexOf(')') + 1);
    if (indexLine.startsWith('|')) {
        return afterLink.split(/(?<!\\)\|/u)[1].trim();
    }
    const [title, status] = afterLink.startsWith(':') ? [afterLink.slice(1), ' Status: '] : [afterLink, ' — '];
    const end = title.lastIndexOf(status);
    return (end === -1 ? title : title.slice(0, end)).trim();
}

function toEntryParts(text: string, id: string): EntryParts {
    const start = text.search(new RegExp(`^### ${id}$`, 'mu'));
    const afterMarker = start + '### '.length;
    const next = text.slice(afterMarker).search(/^### [A-Z]+\d+$/mu);
    const end = next === -1 ? text.length : afterMarker + next;
    return {
        block: `${text.slice(start, end).trimEnd()}\n`,
        rest: next === -1 ? `${text.slice(0, start).trimEnd()}\n` : text.slice(0, start) + text.slice(end)
    };
}

const relativeLink = /\]\((?!\)|\/|[a-z]+:)([^)#\s]*)(#[^)\s]*)?\)/gu;

/** The relative links of a text, resolved from the file it leaves and written from the file it goes to. */
function toMovedLinks(text: string, fromPath: string, toPath: string): string {
    return text.replace(relativeLink, (_link, target: string, anchor = '') => {
        const file = target === '' ? fromPath : path.posix.join(path.posix.dirname(fromPath), target);
        return `](${path.posix.relative(path.posix.dirname(toPath), file)}${anchor})`;
    });
}

function toRetargetedLinks(text: string, file: string, ownFilePathByLink: ReadonlyMap<string, string>): string {
    const directory = path.posix.dirname(file);
    return text.replace(relativeLink, (link, target: string, anchor = '') => {
        const linked = target === '' ? file : path.posix.join(directory, target);
        const ownFilePath = ownFilePathByLink.get(`${linked}${anchor}`);
        return ownFilePath === undefined ? link : `](${path.posix.relative(directory, ownFilePath)}${anchor})`;
    });
}

/** The entries are read from the last commit, so an uncommitted edit of the record would be moved wrongly. */
function readUncommittedRecordPaths(repoRoot: string): readonly string[] {
    return execFileSync('git', ['status', '--porcelain', '--', decisionRecordRoot], {
        cwd: repoRoot,
        encoding: 'utf8'
    }).split('\n').filter(Boolean);
}

function readMarkdownTexts(repoRoot: string): readonly (readonly [string, string])[] {
    return execFileSync('git', ['ls-files', '-z', '--', '*.md'], {
        cwd: repoRoot,
        encoding: 'utf8',
        maxBuffer: commandOutputMaxBuffer
    })
        .split('\0')
        .filter((file) => file !== '' && existsSync(path.join(repoRoot, file)))
        .map((file) => [file, readFileSync(path.join(repoRoot, file), 'utf8')] as const);
}
