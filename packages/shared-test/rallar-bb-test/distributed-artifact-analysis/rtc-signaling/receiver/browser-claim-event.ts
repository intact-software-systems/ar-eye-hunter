import { isApiJsonObject, type ApiJsonValue } from '../../../../../shared/api/api-json-value.ts';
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

function decodeClaim(value: ApiJsonValue): BrowserClaimEvent | null {
    if (!isApiJsonObject(value) || Object.keys(value).length !== 4) {
        return null;
    }
    const { effectId, atEpochMs, expiresAtMs, stage } = value;
    return isNonEmptyText(effectId) && isNonnegativeInteger(atEpochMs) &&
            isNonnegativeInteger(expiresAtMs) && isOneOf(stage, stages)
        ? { effectId, atEpochMs, expiresAtMs, stage }
        : null;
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
