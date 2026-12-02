import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import {
    ALM_INBOUND_DIAGNOSTICS_TOPIC,
    toDiagnosticWait,
    toOrderingPositionWait
} from '../../alm-conformance-diagnostic-waits.ts';
import { toResultAssertion } from '../../alm-conformance-message-commands.ts';
import { toOrderingKey, type AlmConformanceOrderedSendOptions } from '../../alm-conformance-ordering-commands.ts';
import { toReceivedCommand } from '../../alm-conformance-receiver-commands.ts';
import type {
    AlmConformanceMessageStepInput,
    AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { toScenarioTypeId } from '../../alm-conformance-step-identities.ts';

/** A hand-over cell's sends: ordered, receipted by every recipient, and durable, so the server records the WS copy. */
export const HAND_OVER_SEND_OPTIONS: AlmConformanceOrderedSendOptions = {
    ack: 'receiver',
    durability: 'local-outbox'
};

/** The detail a recipient's admission states for a copy below its position on the track (`al-policy.ts`). */
const STALE_DROP_REASON = 'Ordering runtime rejected message as stale';

const HANDED_OVER_FACTS = [['from', 'rtc'], ['to', 'ws'], ['reason', 'not-ready']] as const;

/**
 * The send of `step.index` was handed from its RTC leg to WS on `not-ready` attempts (D56), read on the acknowledged
 * observation `toReachedCommands` made of it.
 */
export function toHandedOverToWsAssertions(step: AlmConformanceMessageStepInput): readonly RallarBlackBoxTestCommand[] {
    return HANDED_OVER_FACTS.map(([field, expected]) =>
        toResultAssertion({
            step,
            name: `assert-fallback-${field}-${step.index}`,
            resultName: `observe-acknowledged-${step.index}`,
            field: `carrierFallback.${field}`,
            operator: 'equals',
            expected
        })
    );
}

/**
 * The recipient reads the track's `count` sends in sequence order, none twice, and states no omission, no refused entry
 * and no stale copy on it: a copy the hand-over moved to WS neither skips a send RTC carries nor lands behind one.
 */
export function toInOrderOnceRecipientCommands(
    recipient: AlmConformanceStepInput,
    count: number
): readonly RallarBlackBoxTestCommand[] {
    const track = toOrderingKey(recipient);
    return [
        toReceivedCommand({ ...recipient, index: count, count, absent: false, ascendingBy: 'seq' }),
        toReceivedCommand({ ...recipient, index: count + 1, count: count + 1, absent: true }),
        toOrderingPositionWait(recipient, { name: 'no-omitted', status: 'omitted', track, absent: true }),
        toOrderingPositionWait(recipient, { name: 'no-before-entry', status: 'before-entry', track, absent: true }),
        toDiagnosticWait({
            step: recipient,
            name: 'no-stale',
            topic: ALM_INBOUND_DIAGNOSTICS_TOPIC,
            historyFrom: 'cell',
            payloadFields: {
                'data.kind': 'admission-outcome',
                'data.typeId': toScenarioTypeId(recipient),
                'data.reason': STALE_DROP_REASON
            },
            absent: true
        })
    ];
}
