import { STATE_EVENT_RETENTION_MARGIN_MS } from '@shared-server/rallar-system/state-events/retention/state-event-retention.ts';

import type {
    ApiV1ConfigurationInvariantCollector,
    ValidateApiV1ConfigurationInvariantsInput
} from '../configuration/validate-api-v1-configuration-invariants.ts';

/** A repeated command whose receipt is still stored needs the event that the receipt names. */
export function validateStateEventRetentionLimits(
    collector: ApiV1ConfigurationInvariantCollector,
    configuration: Pick<ValidateApiV1ConfigurationInvariantsInput, 'appInbox' | 'stateEventRetention'>
): void {
    const minimumMs = configuration.appInbox.finishedRetentionMs + STATE_EVENT_RETENTION_MARGIN_MS;
    for (const field of ['historyMs', 'heartbeatMs'] as const) {
        const path = `stateEventRetention.${field}`;
        if (
            collector.isValid(path, 'appInbox.finishedRetentionMs') &&
            configuration.stateEventRetention[field] < minimumMs
        ) {
            collector.invariant(
                path,
                'retention-too-close-to-receipts',
                'State events must be kept at least a day longer than the finished AppInbox retention.'
            );
        }
    }
}
