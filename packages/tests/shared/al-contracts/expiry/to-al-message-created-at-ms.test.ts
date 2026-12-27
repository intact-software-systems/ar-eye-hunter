import { describe, expect, it } from 'vitest';

import { AL_MESSAGE_ENVELOPE_VERSION, type ALMessageId } from '@shared/al-contracts/al-contract.ts';
import { toALMessageCreatedAtMs } from '@shared/al-contracts/expiry/to-al-message-created-at-ms.ts';

const id: ALMessageId = {
    v: AL_MESSAGE_ENVELOPE_VERSION,
    msgId: 'message-1',
    ts: 1_000,
    senderId: 'sender-1',
    traceId: 'trace-1'
};

describe('toALMessageCreatedAtMs', () => {
    it('reads the creation time a producer gave', () => {
        expect(toALMessageCreatedAtMs({ id, audit: { createdTs: 400 } })).toBe(400);
    });

    it('keeps a given creation time of zero', () => {
        expect(toALMessageCreatedAtMs({ id, audit: { createdTs: 0 } })).toBe(0);
    });

    it('reads the time in the id when no creation time was given', () => {
        expect(toALMessageCreatedAtMs({ id })).toBe(1_000);
        expect(toALMessageCreatedAtMs({ id, audit: { createdBy: 'sender-1' } })).toBe(1_000);
    });
});
