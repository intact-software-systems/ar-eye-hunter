import { expect, it, vi } from 'vitest';

import { newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import { WsQueueBoxClientUnheardMessages } from '@shared/services/ws-queue-box-client/ws-queue-box-client-unheard-messages.ts';

// The server clock of a connect throws once its calibration ended, and the dispatches behind a release must still run.
it('hands over what it kept after a release its clock had no answer for', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    let clockAnswers = false;
    const handedOver: string[] = [];
    const unheard = new WsQueueBoxClientUnheardMessages({
        hasConsumer: () => true,
        handOver: async (message) => {
            handedOver.push(message.id.msgId);
        },
        expiryClock: {
            nowMs: () => {
                if (!clockAnswers) {
                    throw new Error('Calibration lifetime ended');
                }
                return 1_000;
            }
        }
    });
    const message = newALUnicastMessage({
        createdAtEpochMs: 1_000,
        senderId: 'server',
        route: { topicId: 'room', resourceId: 'event', contextId: 'room-1' },
        toPeerId: 'self',
        typeId: 'room.event',
        resource: {},
        options: { ttlMs: 30_000 }
    });
    unheard.keep(message);

    await expect(unheard.release()).resolves.toBeUndefined();
    expect(errors).toHaveBeenCalledOnce();
    clockAnswers = true;
    await unheard.release();

    expect(handedOver).toEqual([message.id.msgId]);
    errors.mockRestore();
});
