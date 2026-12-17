import type { ALInboundOrderingSkip } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';

import type { CreateInboundTestRuntimeInput } from '../inbound-runtime-test-fixture.ts';

/** One range of an ordered conversation a session told its app it skipped, the conversation named as the app knows it. */
export type ToldSkip = Pick<ALInboundOrderingSkip, 'orderingKey' | 'senderId' | 'fromSeq' | 'throughSeq' | 'reason'>;

/** The one place the tests hear the skips a session tells its app: the runtime input that passes each to `onSkip`. */
export function toToldSkipListener(onSkip: (skip: ToldSkip) => void): Partial<CreateInboundTestRuntimeInput> {
    return {
        onOrderingSkip: (skip) =>
            onSkip({
                orderingKey: skip.orderingKey,
                senderId: skip.senderId,
                fromSeq: skip.fromSeq,
                throughSeq: skip.throughSeq,
                reason: skip.reason
            })
    };
}
