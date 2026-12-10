import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALOutboundAdmissionStore } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import { toALOutboundWorkKey } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { computeALOutboundDispatch, type ALOutboundComputedDto } from '@shared/alm/outbound/compute-al-outbound-dispatch.ts';
import { toALOutboundReadMessageEndBundle } from '@shared/alm/outbound/message-end/to-al-outbound-message-end-bundle.ts';
import { toALOutboundAckTimeoutEffectId } from '@shared/alm/outbound/to-al-outbound-effect-id.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import {
    createOutboundCanonicalEntry,
    createOutboundMessage,
    OUTBOUND_TEST_RECEIPTED_PLANNER,
    readOutboundTestAdmission
} from '../../../shared/alm/outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../../../shared/alm/outbound-test-payload.ts';
import { createPSqlOutboundTestStore } from './create-p-sql-outbound-test-store.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

describe('Postgres outbound message end', () => {
    postgresIt('marks the row, keeps the receipt row, ends its timer, fences a decision taken before it, and refuses the next repair', async () => {
        const store = await createPSqlOutboundTestStore('outbound-message-end');
        const message = createOutboundMessage('ending');
        expect(
            await store.commitBundle(
                await readOutboundTestAdmission({
                    store,
                    message,
                    creationNow: () => Temporal.Now.instant(),
                    clock: { nowMs: () => Date.now() },
                    planner: OUTBOUND_TEST_RECEIPTED_PLANNER
                })
            )
        ).toBe('committed');
        const decidedBeforeTheEnd = await decideRepair(store, message);
        const read = await store.readRepairMessage(message.id.msgId, OUTBOUND_TEST_RECEIPTED_PLANNER);
        const timeoutKey = toALOutboundWorkKey(store.namespace, toALOutboundAckTimeoutEffectId(read.pendingAck!));
        expect((await store.readWork(timeoutKey))?.status).toBe(EntityStatus.NEW);

        expect(await store.commitBundle(toALOutboundReadMessageEndBundle(message, read)))
            .toBe('committed');

        expect((await store.readStoredMessage(message.id.msgId))?.ended).toBe(true);
        expect(read.pendingAck).toBeDefined();
        expect(await store.readReceiptState({ originPeerId: message.id.senderId, msgId: message.id.msgId })).toEqual(read.pendingAck);
        expect((await store.readWork(timeoutKey))?.status).toBe(EntityStatus.COMPLETED);
        expect(await store.commitBundle(decidedBeforeTheEnd.bundle!)).toBe('conflict');
        expect((await decideRepair(store, message)).verdict).toMatchObject({ kind: 'skipped', reason: 'message-ended' });
    });
});

async function decideRepair(
    store: ALOutboundAdmissionStore<OutboundTestPayload>,
    message: ALMessage
): Promise<ALOutboundComputedDto<OutboundTestPayload>> {
    const read = await store.readOutgoingMessage({
        msg: message,
        planner: OUTBOUND_TEST_RECEIPTED_PLANNER,
        observedCanonicalEntry: undefined,
        intent: 'repair',
        stampsAppliedSupersedence: false
    });
    return computeALOutboundDispatch({
        read,
        outboxEntry: createOutboundCanonicalEntry(store, read.msg, Temporal.Now.instant()),
        dispatchAtMs: Date.now(),
        intent: 'repair',
        phase: 'immediate',
        options: { attemptIdentity: 'decided-before-the-end' }
    });
}
