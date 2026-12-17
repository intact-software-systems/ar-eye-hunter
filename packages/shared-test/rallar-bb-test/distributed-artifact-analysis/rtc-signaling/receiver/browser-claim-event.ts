import { isApiJsonObject } from '../../../../../shared/api/api-json-value.ts';
import { isNonnegativeInteger } from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { isNonEmptyText, isOneOf } from '../../artifact-json-value-guards.ts';

const unclaimed = ['expired-unclaimed', 'removed-unclaimed', 'pending-at-teardown'] as const;
const stages = [
    'queued',
    'claimable',
    'deferred',
    'claimed',
    ...unclaimed
] as const;

export interface BrowserClaimEvent {
    readonly effectId: string;
    readonly atEpochMs: number;
    readonly expiresAtMs: number;
    readonly stage: typeof stages[number];
}

function isClaim(value: unknown): value is BrowserClaimEvent {
    return isApiJsonObject(value) && isNonEmptyText(value.effectId) && isNonnegativeInteger(value.atEpochMs) &&
        isNonnegativeInteger(value.expiresAtMs) && isOneOf(value.stage, stages);
}

// A damaged journal may hide a duplicate key. Keep the control events but withhold claim attribution.
export function parseBrowserClaims(journal: string) {
    const effects = new Map<string, BrowserClaimEvent[]>();
    for (const line of journal.split('\n')) {
        if (!line) {
            continue;
        }
        let row: unknown;
        try {
            row = JSON.parse(line);
        }
        catch {
            return null;
        }
        if (!isClaim(row)) {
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
    let previous = queued;
    const seen = new Map<BrowserClaimEvent['stage'], number>();
    for (const row of rows) {
        const { stage, atEpochMs, expiresAtMs: deadline } = row;
        if (
            seen.has(stage) || deadline !== expiresAtMs || atEpochMs < previous.atEpochMs ||
            !['queued', 'claimable', 'deferred'].includes(previous.stage) ||
            (claimObserved && isOneOf(stage, unclaimed)) ||
            (stage === 'expired-unclaimed' && atEpochMs < expiresAtMs)
        ) {
            return null;
        }
        seen.set(stage, atEpochMs);
        previous = row;
    }
    return {
        queuedAtEpochMs: queued.atEpochMs,
        expiresAtMs,
        firstClaimableAtEpochMs: seen.get('claimable') ?? null,
        firstDeferredAtEpochMs: seen.get('deferred') ?? null,
        stage: previous.stage,
        atEpochMs: previous.atEpochMs
    };
}
