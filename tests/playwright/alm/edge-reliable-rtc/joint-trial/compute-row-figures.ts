import type { EdgeTrialRun } from '../run/run-edge-trial.ts';

/** One line of a run's rows file: the counts of each table since the server started (`run/count-database-rows.ts`). */
export interface RowsNote {
    readonly atMs: number;
    readonly rows: readonly { readonly relname: string; readonly n_tup_ins: number; }[];
}

export interface RowFigures {
    /** Rows inserted from the start of the sending on, whatever they were for, by each message of the room. */
    readonly insertedPerMessage: number;
    readonly insertedPerMessageByTable: Readonly<Record<string, number>>;
}

/**
 * The rows are noted every 5 s, so the count starts at the note nearest to the start of the sending, as the first look at
 * the wait counted them.
 */
export function computeRowFigures(
    notes: readonly RowsNote[],
    { startedAtMs }: Pick<EdgeTrialRun, 'startedAtMs'>,
    messages: number
): RowFigures {
    const toDistance = ({ atMs }: RowsNote) => Math.abs(atMs - startedAtMs);
    const start = notes.reduce((nearest, note) => toDistance(note) < toDistance(nearest) ? note : nearest);
    const insertedAtStart = new Map(start.rows.map(({ relname, n_tup_ins: inserted }) => [relname, inserted]));
    const inserted = notes.at(-1)!.rows
        .map(({ relname, n_tup_ins: total }) => [relname, total - (insertedAtStart.get(relname) ?? 0)] as const)
        .filter(([, count]) => count > 0)
        .toSorted(([, left], [, right]) => right - left);
    return {
        insertedPerMessage: inserted.reduce((sum, [, count]) => sum + count, 0) / messages,
        insertedPerMessageByTable: Object.fromEntries(inserted.map(([table, count]) => [table, count / messages]))
    };
}
