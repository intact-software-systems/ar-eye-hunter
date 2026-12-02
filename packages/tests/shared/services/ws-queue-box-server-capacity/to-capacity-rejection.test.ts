import { describe, expect, it } from 'vitest';

import { toWsQueueBoxServerCapacityRejection } from '@shared/services/ws-queue-box-server/capacity/to-ws-queue-box-server-capacity-rejection.ts';

describe('the rejection a capacity refusal is answered with', () => {
    it('carries the refusal\'s code and message and none of its own fields', () => {
        const rejection = toWsQueueBoxServerCapacityRejection({
            code: 'capacity',
            limit: 'send-bytes',
            retryAfterMs: Number.POSITIVE_INFINITY,
            message: 'The send-bytes limit does not hold a cost of 600000 now.'
        });

        expect(rejection).toEqual({
            code: 'capacity',
            message: 'The send-bytes limit does not hold a cost of 600000 now.'
        });
        expect(JSON.parse(JSON.stringify(rejection))).toEqual(rejection);
    });

    it('leaves out an id-length refusal\'s field and figure', () => {
        expect(toWsQueueBoxServerCapacityRejection({
            code: 'capacity',
            limit: 'id-length',
            field: 'semantic-key',
            maxCharacters: 128,
            message: 'The semantic-key is 129 characters, over the limit of 128.'
        })).toEqual({ code: 'capacity', message: 'The semantic-key is 129 characters, over the limit of 128.' });
    });
});
