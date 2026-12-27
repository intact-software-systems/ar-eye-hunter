import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { commandOutputMaxBuffer } from '../command-output-max-buffer.mjs';
import { decisionRecordRoot } from './read-decision-entries.ts';
import type { ChangedIndexLine, DecisionRecordChange, NewDecisionEntry } from './read-decision-record-change.ts';

/**
 * Gives every new entry of the branch a titled file of its own: its block out of the file it was written into, its
 * title out of the index line, and the links to it. Puts the index back as it was. Returns the files it wrote.
 */
export function writeOwnDecisionFiles(repoRoot: string, change: DecisionRecordChange): readonly string[] {
    assertCommittedRecord(repoRoot);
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
    { newEntries, changedIndexLines }: DecisionRecordChange
): ReadonlyMap<string, string> {
    const texts = new Map(originalTexts);
    const getText = (file: string) => texts.get(file) ?? '';
    const moved = newEntries.filter((entry) => entry.path !== entry.ownFilePath);
    const untitled = newEntries.filter((entry) => entry.path === entry.ownFilePath && !entry.hasTitle);
    const titleById = toTitles(changedIndexLines);
    const missing = [...moved, ...untitled].filter(({ id }) => !titleById.has(id)).map(({ id }) => id);
    if (missing.length > 0) {
        throw new Error(`no index line to take the title from: ${missing.join(', ')}. Write their own files by hand`);
    }

    for (const { path: indexPath, line, baseLine } of changedIndexLines) {
        texts.set(indexPath, toRestoredIndex(getText(indexPath), line, baseLine));
    }
    for (const entry of moved) {
        const { block, rest } = takeEntry(getText(entry.path), entry.id);
        texts.set(entry.path, rest);
        texts.set(entry.ownFilePath, `# ${titleById.get(entry.id)}\n\n${toMovedLinks(block, entry)}`);
    }
    for (const entry of untitled) {
        texts.set(entry.path, `# ${titleById.get(entry.id)}\n\n${getText(entry.path)}`);
    }

    const ownFilePathByLink = new Map(
        moved.map((entry) => [`${entry.path}#${entry.id.toLowerCase()}`, entry.ownFilePath])
    );
    return new Map([...texts].map(([file, text]) => [file, toRetargetedLinks(text, file, ownFilePathByLink)]));
}

function toTitles(changedIndexLines: readonly ChangedIndexLine[]): ReadonlyMap<string, string> {
    return new Map(
        changedIndexLines.filter(({ baseLine }) => baseLine === undefined).map(({ id, line }) => [id, toTitle(line)])
    );
}

function toRestoredIndex(text: string, line: string, baseLine: string | undefined): string {
    const lines = text.split('\n');
    return lines.toSpliced(lines.indexOf(line), 1, ...(baseLine === undefined ? [] : [baseLine])).join('\n');
}

/** `- [D1](…): Title. Status: …`, `- [FJ1](…) Title — status` or `| [TN1](…) | Title | status |`. */
function toTitle(indexLine: string): string {
    const afterLink = indexLine.slice(indexLine.indexOf(')') + 1);
    return indexLine.startsWith('|')
        ? afterLink.split(/(?<!\\)\|/u)[1].trim()
        : afterLink.replace(/^:/u, '').replace(/ (?:Status: |— ).*$/u, '').trim();
}

function takeEntry(text: string, id: string) {
    const start = text.search(new RegExp(`^### ${id}$`, 'mu'));
    const next = text.slice(start + 1).search(/^### [A-Z]+\d+$/mu);
    const end = next === -1 ? text.length : start + 1 + next;
    return {
        block: `${text.slice(start, end).trimEnd()}\n`,
        rest: next === -1 ? `${text.slice(0, start).trimEnd()}\n` : text.slice(0, start) + text.slice(end)
    };
}

const relativeLink = /\]\((?![a-z]+:)([^)#\s]*)(#[^)\s]*)?\)/gu;

/** The entry's relative links, resolved from the file it leaves and written from the file it goes to. */
function toMovedLinks(block: string, entry: NewDecisionEntry): string {
    return block.replace(relativeLink, (_link, target: string, anchor = '') => {
        const file = target === '' ? entry.path : path.posix.join(path.posix.dirname(entry.path), target);
        return `](${path.posix.relative(path.posix.dirname(entry.ownFilePath), file)}${anchor})`;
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
function assertCommittedRecord(repoRoot: string): void {
    const status = execFileSync('git', ['status', '--porcelain', '--', decisionRecordRoot], {
        cwd: repoRoot,
        encoding: 'utf8'
    });
    if (status !== '') {
        throw new Error(`commit these files first, then move the entries:\n${status.trimEnd()}`);
    }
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
