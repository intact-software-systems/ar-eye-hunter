import type { PersistedCommandEvidence } from './api-v1-state-write-receipt-evidence.ts';

interface AdminPruneCategoryPages {
    readonly category: string;
    /** Null when the job has not completed. */
    readonly deletedRows: number | null;
    readonly pageCount: number;
}

export interface AdminPrunePageEvidence {
    readonly adminPrunePages: readonly AdminPruneCategoryPages[];
    /** Categories whose page count is not the one their deleted rows need. */
    readonly adminPrunePageFailureCount: number;
    /** The pages all categories need together for the rows they deleted. */
    readonly expectedAdminPrunePageCount: number;
}

export interface AdminPrunePageEffect {
    readonly commandId: string;
    readonly adminPrunePageCategory?: string;
}

interface AdminPrunePageEvidenceInput {
    readonly commandEvidence: readonly PersistedCommandEvidence[];
    readonly effects: readonly AdminPrunePageEffect[];
}

export function toAdminPrunePageEvidence(input: AdminPrunePageEvidenceInput): AdminPrunePageEvidence {
    const checked = input.commandEvidence
        .flatMap(({ adminPruneCommand: command, adminPruneResults = [] }) => {
            if (command === undefined || command.dryRun) {
                return [];
            }
            return command.categories.map((category) => {
                const deletedRows = adminPruneResults.find((result) => result.category === category)?.deletedRows ??
                    null;
                const pageCount = input.effects.filter((effect) =>
                    effect.commandId === command.jobId && effect.adminPrunePageCategory === category
                ).length;
                return {
                    pages: { category, deletedRows, pageCount },
                    expectedPageCount: computePageCount(deletedRows ?? 0, command.pageSize)
                };
            });
        });
    return {
        adminPrunePages: checked.map(({ pages }) => pages),
        adminPrunePageFailureCount:
            checked.filter(({ pages, expectedPageCount }) =>
                pages.deletedRows === null || pages.pageCount !== expectedPageCount
            ).length,
        expectedAdminPrunePageCount: checked.reduce((total, { expectedPageCount }) => total + expectedPageCount, 0)
    };
}

/** A category always starts one page, also when nothing has expired. */
function computePageCount(deletedRows: number, pageSize: number): number {
    return Math.max(1, Math.ceil(deletedRows / pageSize));
}
