import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { decisionRecordRoot } from './read-decision-entries.ts';
import type { DecisionRecordChange, NewDecisionEntry } from './read-decision-record-change.ts';

/**
 * Moves every new entry of the branch into a file of its own: its block out of the file it was written into, its
 * title out of the index line, and the links to it. Returns the files it wrote.
 */
export function writeOwnDecisionFiles(repoRoot: string, change: DecisionRecordChange): readonly string[] {
    assertCommittedRecord(repoRoot);
    const moved = change.newEntries.filter((entry) => entry.path !== entry.ownFilePath);
    const ownFilePathByLink = new Map(
        moved.map((entry) => [`${entry.path}#${entry.id.toLowerCase()}`, entry.ownFilePath])
    );
    const titleById = new Map<string, string>();
    const textByPath = new Map<string, string>();
    const readText = (file: string) => textByPath.get(file) ?? readFileSync(path.join(repoRoot, file), 'utf8');

    for (const { id, path: indexPath } of change.newIndexLines) {
        const { line, rest } = takeIndexLine(readText(indexPath), id);
        titleById.set(id, toTitle(line));
        textByPath.set(indexPath, rest);
    }
    for (const entry of moved) {
        const title = titleById.get(entry.id);
        if (title === undefined) {
            throw new Error(
                `${entry.id} has no index line to take its title from; add one, or write ${entry.ownFilePath} by hand`
            );
        }
        const { block, rest } = takeEntry(readText(entry.path), entry.id);
        textByPath.set(entry.path, rest);
        textByPath.set(entry.ownFilePath, `# ${title}\n\n${toMovedLinks(block, entry)}`);
    }
    for (const file of readMarkdownPaths(repoRoot)) {
        textByPath.set(file, readText(file));
    }

    const written = [...textByPath].flatMap(([file, text]) => {
        const linked = toRetargetedLinks(text, file, ownFilePathByLink);
        return moved.some((entry) => entry.ownFilePath === file) ||
                linked !== readFileSync(path.join(repoRoot, file), 'utf8')
            ? [{ file, text: linked }]
            : [];
    });
    for (const { file, text } of written) {
        mkdirSync(path.dirname(path.join(repoRoot, file)), { recursive: true });
        writeFileSync(path.join(repoRoot, file), text);
    }
    return written.map(({ file }) => file);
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

function takeIndexLine(text: string, id: string) {
    const lines = text.split('\n');
    const index = lines.findIndex((line) => line.startsWith(`- [${id}](`) || line.startsWith(`| [${id}](`));
    return { line: lines[index], rest: lines.toSpliced(index, 1).join('\n') };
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

function readMarkdownPaths(repoRoot: string): readonly string[] {
    return execFileSync('git', ['ls-files', '-z', '--', '*.md'], { cwd: repoRoot, encoding: 'utf8' }).split('\0')
        .filter(Boolean);
}
