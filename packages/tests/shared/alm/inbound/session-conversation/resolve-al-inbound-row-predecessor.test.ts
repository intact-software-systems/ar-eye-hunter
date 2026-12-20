import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it } from 'vitest';

import { resolveALInboundRowPredecessor } from '@shared/alm/inbound/session-conversation/resolve-al-inbound-row-predecessor.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import { createInboundTestMessage } from '../../inbound-runtime-test-fixture.ts';

const SLOT = { trackKey: 'track', seq: 2, effectId: 'delivery-2' };

function toRow(status: EntityStatus): ResourceEntry {
    const entry = QueueBoxUtilities.toResourceEntryFromMsg(createInboundTestMessage({ msgId: 'm-2', seq: 2 }), 'inbox', Temporal.Now.instant());
    return { ...entry, status };
}

describe('the predecessor a delivery row\'s status decides alone', () => {
    it.each([
        { status: EntityStatus.FAILED, session: { kind: 'unfinished', ...SLOT }, server: { kind: 'resync-required' } },
        { status: EntityStatus.NON_RETRYABLE, session: { kind: 'unfinished', ...SLOT }, server: { kind: 'resync-required' } },
        { status: EntityStatus.ABORTED, session: { kind: 'resync-required' }, server: { kind: 'resync-required' } }
    ])('answers a $status row at a session and at the WS server', ({ status, session, server }) => {
        expect(resolveALInboundRowPredecessor(toRow(status), SLOT, 'addressed')).toEqual(session);
        expect(resolveALInboundRowPredecessor(toRow(status), SLOT, 'every-track')).toEqual(server);
    });

    it('waits on a row gone at a session, and resynchronizes at the WS server', () => {
        expect(resolveALInboundRowPredecessor(undefined, SLOT, 'addressed')).toEqual({ kind: 'effect' });
        expect(resolveALInboundRowPredecessor(undefined, SLOT, 'every-track')).toEqual({ kind: 'resync-required' });
    });

    it.each([EntityStatus.NEW, EntityStatus.RETRY, EntityStatus.RESERVED, EntityStatus.COMPLETED])(
        'leaves a %s row to its owner on either observer',
        (status) => {
            const row = toRow(status);
            expect(resolveALInboundRowPredecessor(row, SLOT, 'addressed')).toEqual({ kind: 'owner-check', entry: row });
            expect(resolveALInboundRowPredecessor(row, SLOT, 'every-track')).toEqual({ kind: 'owner-check', entry: row });
        }
    );
});
