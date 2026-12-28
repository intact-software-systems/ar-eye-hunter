import type { DecisionRecordChange } from './read-decision-record-change.ts';

export interface DecisionRecordIssue {
    readonly code:
        | 'entry-without-own-file'
        | 'entry-without-title'
        | 'inexact-heading'
        | 'file-without-entry'
        | 'lost-entry'
        | 'emptied-entry'
        | 'index-line'
        | 'duplicate-id';
    readonly message: string;
}

interface DuplicateId {
    readonly id: string;
    readonly paths: readonly string[];
}

export function validateDecisionRecordChange(change: DecisionRecordChange): readonly DecisionRecordIssue[] {
    return [
        ...change.newEntries.filter((entry) => entry.path !== entry.ownFilePath).map((entry) => ({
            code: 'entry-without-own-file' as const,
            message: `${entry.id} is in ${entry.path}; a new entry has a file of its own, ${entry.ownFilePath}`
        })),
        ...change.newEntries.filter((entry) => entry.path === entry.ownFilePath && !entry.hasTitle).map((entry) => ({
            code: 'entry-without-title' as const,
            message: `${entry.path} has no title; its first line is "# " and the decision in one line`
        })),
        ...change.inexactHeadings.map(({ id, path }) => ({
            code: 'inexact-heading' as const,
            message: `${path}: the heading of ${id} is "### ${id}" and nothing else, so that a search finds it`
        })),
        ...change.filesWithoutEntry.map(({ id, path }) => ({
            code: 'file-without-entry' as const,
            message: `${path} has no line "### ${id}", so a search does not find the decision`
        })),
        ...change.lostEntries.filter(({ path }) => !change.filesWithoutEntry.some((file) => file.path === path)).map((
            { id, path }
        ) => ({
            code: 'lost-entry' as const,
            message: `no line "### ${id}" is left; it was in ${path}. A decision is never deleted`
        })),
        ...change.emptiedEntries.map(({ id, path }) => ({
            code: 'emptied-entry' as const,
            message: `${id} in ${path} has no text directly below its heading any more`
        })),
        ...change.changedIndexLines.map(({ id, path, baseLine }) => ({
            code: 'index-line' as const,
            message: baseLine === undefined
                ? `${path} lists ${id}; the index is closed, the title is the heading of the entry's file`
                : `${path} changes the line of ${id}; the index is closed, change the status line of the entry`
        })),
        ...toDuplicateIds(change).map(({ id, paths }) => ({
            code: 'duplicate-id' as const,
            message: `${id} names two entries once this branch is joined with the base: ${paths.join(', ')}. ` +
                'One decision: delete the copy. Two decisions: give this branch\'s the next free id'
        }))
    ];
}

function toDuplicateIds({ joinedEntries, conflictsWithBase }: DecisionRecordChange): readonly DuplicateId[] {
    const pathsById = Map.groupBy(joinedEntries, ({ id }) => id);
    return [...pathsById].flatMap(([id, entries]) => {
        const paths = entries.map((entry) => entry.path);
        // In a file with a conflict the two headings can be the two sides of one entry.
        const headings = conflictsWithBase ? new Set(paths).size : paths.length;
        return headings > 1 ? [{ id, paths }] : [];
    });
}
