import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it
} from 'vitest';

import { isIdempotentHandlerFinalizedRelease } from '@shared-server/rallar-system/app-outbox/is-idempotent-handler-finalized-release.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import { HANDLER_FINALIZED_SUMMARY_SCENARIOS } from './handler-finalized-summary-test-support.ts';

describe('handler-finalized group presence summary contract', () => {
    it.each(HANDLER_FINALIZED_SUMMARY_SCENARIOS)(
        'accepts only the canonical summary entry: $name',
        ({ accepted, entries }) => {
            const { reserved, current } = entries();

            expect(
                isIdempotentHandlerFinalizedRelease({
                    current,
                    reserved,
                    disposition: { status: EntityStatus.COMPLETED, delayMs: null },
                    observedAt: Temporal.Instant.fromEpochMilliseconds(2_000)
                })
            ).toBe(accepted);
        }
    );
});
