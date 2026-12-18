import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it } from 'vitest';

import {
    AL_OUTBOUND_WORK_LEASE_MS,
    AL_OUTBOUND_WORK_PAGE_SIZE,
    computeALOutboundWorkEntry,
    readALOutboundWorkReadyAt,
    toALOutboundWorkKey,
    toALOutboundWorkType
} from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { EntityStatus, toKeyAsString, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import { createOutboundWorkPort, EVERY_GATE_OPEN, OUTBOUND_WORK_STORES } from './outbound-work-readiness-fixture.ts';

const NAMESPACE = 'browser:held-sender';
/** How long ago the later batches of held sends were reserved: their leases end this much before a full lease. */
const LATER_BATCH_AGE_MS = 5_000;

/** A send whose carrier queued it: the batch retained its claim, so the row stays reserved from `startMs`. */
function toHeldSendRow(effectId: string, startMs: number, nowMs: number): ResourceEntry {
    const entry = computeALOutboundWorkEntry({
        namespace: NAMESPACE,
        effectId,
        payload: { kind: 'ack-timeout', msgId: effectId },
        observedAtMs: startMs,
        retryAtMs: startMs,
        expireAtTimestamp: nowMs + 60_000
    });
    return {
        ...entry,
        status: EntityStatus.RESERVED,
        dequeueAudit: { attempts: 1, startTs: Temporal.Instant.fromEpochMilliseconds(startMs) }
    };
}

/**
 * More than a page of held sends, as retained claims leave them under a transport hold: the row whose key sorts last
 * was reserved first, at `firstStartMs`; every other row was reserved later and its lease runs on.
 */
function toHeldSendRows(nowMs: number, firstStartMs: number): { rows: ResourceEntry[]; first: ResourceEntry; } {
    const effectIds = Array.from({ length: AL_OUTBOUND_WORK_PAGE_SIZE + 1 }, (_, index) => `send:held-${index}`)
        .sort((left, right) =>
            toKeyAsString(toALOutboundWorkKey(NAMESPACE, left)).localeCompare(
                toKeyAsString(toALOutboundWorkKey(NAMESPACE, right))
            )
        );
    const rows = effectIds.map((effectId, index) =>
        toHeldSendRow(effectId, index === AL_OUTBOUND_WORK_PAGE_SIZE ? firstStartMs : nowMs - LATER_BATCH_AGE_MS, nowMs)
    );
    return { rows, first: rows[AL_OUTBOUND_WORK_PAGE_SIZE] };
}

describe.each(OUTBOUND_WORK_STORES)('reserved outbound work beyond one page on the %s store', (_store, createStore) => {
    async function readReadyAt(nowMs: number, firstStartMs: number): Promise<{ readyAtMs: number | undefined; first: ResourceEntry; }> {
        const port = createOutboundWorkPort(createStore(), new Set([toALOutboundWorkType(NAMESPACE)]));
        const { rows, first } = toHeldSendRows(nowMs, firstStartMs);
        for (const row of rows) {
            await port.retainIfAbsent(row);
        }
        return { readyAtMs: await readALOutboundWorkReadyAt(port, nowMs, EVERY_GATE_OPEN), first };
    }

    it('answers now for a lease that ended behind a full page of later reservations', async () => {
        // The scan reads reserved rows by reservation start, so the row reserved first leads the page wherever its key
        // sorts. A page in key order held only the later reservations and answered their lease end, up to a lease late.
        const nowMs = Date.now();

        const { readyAtMs, first } = await readReadyAt(nowMs, nowMs - AL_OUTBOUND_WORK_LEASE_MS - 1_000);

        expect(Number(first.dequeueAudit.startTs?.epochMilliseconds) + AL_OUTBOUND_WORK_LEASE_MS).toBeLessThan(nowMs);
        expect(readyAtMs).toBe(nowMs);
    });

    it('answers the earliest lease end though its row sorts behind a full page of later reservations', async () => {
        const nowMs = Date.now();
        const firstStartMs = nowMs - AL_OUTBOUND_WORK_LEASE_MS + 1_000;

        const { readyAtMs } = await readReadyAt(nowMs, firstStartMs);

        expect(readyAtMs).toBe(firstStartMs + AL_OUTBOUND_WORK_LEASE_MS);
    });
});
