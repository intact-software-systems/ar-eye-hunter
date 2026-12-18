import { isApiJsonObject, type ApiJsonValue } from '../../../../../shared/api/api-json-value.ts';
import { isNonnegativeInteger } from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { isNonEmptyText, isOneOf } from '../../artifact-json-value-guards.ts';

const unclaimed = ['expired-unclaimed', 'removed-unclaimed', 'pending-at-teardown'] as const;
const terminal = ['claimed', ...unclaimed] as const;
const decisions = ['claimable', 'deferred', 'not-due', 'expired-skip'] as const;
const progress = ['queued', 'selector-delay', 'page-start', 'new-page-start', 'row-visit', ...decisions] as const;

export interface BrowserSelectorCounts {
    readonly pages: number;
    readonly newPages: number;
    readonly visits: number;
}

interface Observation {
    readonly effectId: string;
    readonly atEpochMs: number;
    readonly expiresAtMs: number;
}

export type BrowserClaimEvent =
    & Observation
    & (
        | { readonly stage: typeof progress[number]; }
        | { readonly stage: typeof terminal[number]; readonly selector: BrowserSelectorCounts; }
    );

function decodeClaim(value: ApiJsonValue): BrowserClaimEvent | null {
    if (!isApiJsonObject(value)) {
        return null;
    }
    const { effectId, atEpochMs, expiresAtMs, stage, selector } = value;
    if (!isNonEmptyText(effectId) || !isNonnegativeInteger(atEpochMs) || !isNonnegativeInteger(expiresAtMs)) {
        return null;
    }
    const size = Object.keys(value).length;
    if (isOneOf(stage, progress) && size === 4) {
        return { effectId, atEpochMs, expiresAtMs, stage };
    }
    if (!isOneOf(stage, terminal) || size !== 5 || !isApiJsonObject(selector) || Object.keys(selector).length !== 3) {
        return null;
    }
    const { pages, newPages, visits } = selector;
    if (
        !isNonnegativeInteger(pages) || !isNonnegativeInteger(newPages) || newPages > pages ||
        !isNonnegativeInteger(visits)
    ) {
        return null;
    }
    return { effectId, atEpochMs, expiresAtMs, stage, selector: { pages, newPages, visits } };
}

// A damaged journal may hide a duplicate key. Keep the control events but withhold claim attribution.
export function parseBrowserClaims(journal: string) {
    const effects = new Map<string, BrowserClaimEvent[]>();
    for (const line of journal.split('\n')) {
        if (!line) {
            continue;
        }
        let value: ApiJsonValue;
        try {
            value = JSON.parse(line);
        }
        catch {
            return null;
        }
        const row = decodeClaim(value);
        if (!row) {
            return null;
        }
        const rows = effects.get(row.effectId) ?? [];
        rows.push(row);
        effects.set(row.effectId, rows);
    }
    return effects;
}

// The browser queue uses its work clock. Keep its timestamps separate from control-event intervals.
export function measureBrowserClaim(rows: readonly BrowserClaimEvent[], claimObserved: boolean) {
    const queued = rows[0];
    if (queued?.stage !== 'queued') {
        return null;
    }
    const { expiresAtMs } = queued;
    let previous: BrowserClaimEvent = queued;
    const seen = new Map<BrowserClaimEvent['stage'], number>();
    for (const row of rows) {
        const { stage, atEpochMs, expiresAtMs: deadline } = row;
        if (
            seen.has(stage) || deadline !== expiresAtMs || atEpochMs < previous.atEpochMs ||
            'selector' in previous ||
            (stage === 'selector-delay' && previous.stage !== 'queued') ||
            (stage === 'new-page-start' && !seen.has('page-start')) ||
            (isOneOf(stage, decisions) && !seen.has('row-visit')) ||
            (claimObserved && isOneOf(stage, unclaimed)) ||
            ((stage === 'expired-unclaimed' || stage === 'expired-skip') && atEpochMs < expiresAtMs)
        ) {
            return null;
        }
        seen.set(stage, atEpochMs);
        previous = row;
    }
    const selector = 'selector' in previous ? previous.selector : null;
    if (
        selector && (
            (selector.pages > 0) !== seen.has('page-start') ||
            (selector.newPages > 0) !== seen.has('new-page-start') ||
            (selector.visits > 0) !== seen.has('row-visit') || selector.visits < decisions.filter((stage) =>
                    seen.has(stage)
                ).length
        )
    ) {
        return null;
    }
    return {
        selector,
        firstSelectorDelayAtEpochMs: seen.get('selector-delay') ?? null,
        firstPageAtEpochMs: seen.get('page-start') ?? null,
        firstNewPageAtEpochMs: seen.get('new-page-start') ?? null,
        firstVisitAtEpochMs: seen.get('row-visit') ?? null,
        firstNotDueAtEpochMs: seen.get('not-due') ?? null,
        firstExpiredSkipAtEpochMs: seen.get('expired-skip') ?? null,
        queuedAtEpochMs: queued.atEpochMs,
        expiresAtMs,
        firstClaimableAtEpochMs: seen.get('claimable') ?? null,
        firstDeferredAtEpochMs: seen.get('deferred') ?? null,
        stage: previous.stage,
        atEpochMs: previous.atEpochMs
    };
}
