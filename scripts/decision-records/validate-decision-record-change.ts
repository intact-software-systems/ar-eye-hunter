import type { DecisionRecordChange } from './read-decision-record-change.ts';

export interface DecisionRecordIssue {
    readonly code: 'entry-without-own-file' | 'index-line' | 'duplicate-id';
    readonly message: string;
}

export function validateDecisionRecordChange(change: DecisionRecordChange): readonly DecisionRecordIssue[] {
    return [
        ...change.newEntries.filter((entry) => entry.path !== entry.ownFilePath).map((entry) => ({
            code: 'entry-without-own-file' as const,
            message: `${entry.id} is in ${entry.path}; a new entry has a file of its own, ${entry.ownFilePath}`
        })),
        ...change.newIndexLines.map((line) => ({
            code: 'index-line' as const,
            message:
                `${line.path} lists ${line.id}; the index takes no new line, the title is the heading of the entry's file`
        })),
        ...toDuplicateIds(change).map(({ id, paths }) => ({
            code: 'duplicate-id' as const,
            message: `${id} names two entries once this branch is joined with the base: ${paths.join(', ')}`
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

interface DuplicateId {
    readonly id: string;
    readonly paths: readonly string[];
}
