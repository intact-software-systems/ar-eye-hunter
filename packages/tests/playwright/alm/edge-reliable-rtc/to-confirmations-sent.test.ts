import { describe, expect, it } from 'vitest';

import { newALAckControlMessage, newALNackControlMessage } from '@shared/al-contracts/al-control.ts';

import { toConfirmationsSent } from '../../../../../tests/playwright/alm/edge-reliable-rtc/page/to-confirmations-sent.ts';
import { toTestALAckPayload, toTestALNackPayload } from '../../../al-control-test-payloads.ts';

const ID = { v: 4, msgId: 'control', senderId: 'relay', ts: 1_000, traceId: 'trace' } as const;
const ROUTE = { fromPeerId: 'relay', toPeerId: 'origin', originPeerId: 'origin' };

describe('the recorded confirmations of a page', () => {
    it('names the message, the author, the neighbour and the size of a confirmation that a relay passes on', () => {
        const message = newALAckControlMessage(
            ID,
            toTestALAckPayload({ ...ROUTE, ackedMsgId: 'message', logicalRecipientPeerId: 'leaf', status: 'delivered' })
        );
        const text = JSON.stringify(message);

        expect(toConfirmationsSent(text, message.payload.typeId, 1_020)).toEqual([{
            madeAtMs: 1_000,
            atMs: 1_020,
            toSessionId: 'origin',
            messageId: 'message',
            recipientSessionId: 'leaf',
            status: 'delivered',
            isOwn: false,
            bytes: text.length
        }]);
    });

    it('records no refusal', () => {
        const message = newALNackControlMessage(
            ID,
            toTestALNackPayload({ ...ROUTE, msgId: 'message', logicalRecipientPeerId: 'leaf', reason: 'not-subscribed' })
        );

        expect(toConfirmationsSent(JSON.stringify(message), message.payload.typeId, 1_020)).toEqual([]);
    });
});
