import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isApiJsonObject, type ApiJsonValue } from '../../../../../packages/shared/api/api-json-value.ts';

// The disposable PostgreSQL preload writes these observations only after
// identity verification. A regular process exit or teardown is not a fault.
export function observedHealthShutdown(directory: string, startedAt: number, closedAt: number): boolean {
    const hold = join(directory, 'renewal-hold.json');
    const journal = join(directory, 'topology-health.jsonl');
    if (!existsSync(hold) || !existsSync(journal)) {
        return false;
    }
    const renewal: ApiJsonValue = JSON.parse(readFileSync(hold, 'utf8'));
    if (!isApiJsonObject(renewal) || typeof renewal.atEpochMs !== 'number' || renewal.atEpochMs < startedAt) {
        return false;
    }
    const heldAt = renewal.atEpochMs;
    return readFileSync(journal, 'utf8').split('\n').some((line) => {
        if (!line) {
            return false;
        }
        const row: ApiJsonValue = JSON.parse(line);
        return isApiJsonObject(row) && row.kind === 'shutdown' && row.source === 'delivery' &&
            row.reason === 'lease-deadline' && typeof row.atEpochMs === 'number' &&
            row.atEpochMs >= heldAt && row.atEpochMs <= closedAt;
    });
}
