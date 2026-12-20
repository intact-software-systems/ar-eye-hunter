import type { RallarBlackBoxTestCommand } from '../../../rallar-black-box-test-contracts.ts';

import { ALM_CONFORMANCE_CARRIERS } from '../alm-conformance-carriers.ts';
import { ALM_STORAGE_DIAGNOSTICS_TOPIC } from '../alm-conformance-diagnostic-waits.ts';
import { toResultAssertion, toSendCommand, toStorageCountersCommand } from '../alm-conformance-message-commands.ts';
import { toReceivedCommand } from '../alm-conformance-receiver-commands.ts';
import {
    SMOKE_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../alm-conformance-scenario-definition.ts';
import { RECOVERED_STORE_PREFIXES } from '../alm-conformance-session-commands.ts';
import { toCommandId } from '../alm-conformance-step-identities.ts';
import { isAlmToldSkipRecorded } from '../cell/alm-cell-told-skip-waits.ts';
import { toSettledStateCommands } from '../to-settled-state-commands.ts';

/**
 * D2 and D55: a send with no options is receipted and leaves nothing in IndexedDB on either page. The
 * window opens with a reset; the durable owners' idle probes (`work-page`, `work-probe`) are reported
 * beside the zero, never inside it (I2 owns a literal zero). The zero holds while the memory lanes hold
 * the message's surface: a late or unresolved control would still cost one IndexedDB read. Each page opens its window
 * only once its inbound lanes finished their start-up look, whose list of the session's conversations is a read of
 * the connect, not of the send.
 */
export const volatileDefault: AlmConformanceScenarioDefinition = {
    scenarioId: 'volatile-default',
    scenarioKey: 'volatile-default',
    tags: SMOKE_TAGS,
    carriers: ALM_CONFORMANCE_CARRIERS,
    roles: ['sender', 'receiver'],
    laneFamily: 'two-agent',
    toSenderCommands: toVolatileDefaultSenderCommands,
    toRecipientCommands: toVolatileDefaultReceiverCommands
};

function toVolatileDefaultSenderCommands(
    sender: AlmConformanceStepInput
): readonly RallarBlackBoxTestCommand[] {
    return [
        ...toInboundStartUpWaits(sender),
        toStorageCountersCommand(sender, 'storage-window-open', true),
        toSendCommand({
            ...sender,
            index: 1,
            payload: { marker: sender.scenarioId },
            delivery: {}
        }),
        ...toSettledStateCommands({ ...sender, index: 1 }, 'acknowledged'),
        toStorageCountersCommand(sender, 'storage-window', false),
        ...toVolatileStorageWindowAssertions(sender)
    ];
}

/**
 * A reset after the arrival could only under-count; the sender's own window is the one that cannot. The
 * trailing absence window keeps the receiver inside the scenario until its acknowledgement has left.
 */
function toVolatileDefaultReceiverCommands(
    receiver: AlmConformanceStepInput
): readonly RallarBlackBoxTestCommand[] {
    return [
        ...toInboundStartUpWaits(receiver),
        toStorageCountersCommand(receiver, 'storage-window-open', true),
        toReceivedCommand({ ...receiver, index: 1, count: 1, absent: false }),
        toStorageCountersCommand(receiver, 'storage-window', false),
        ...toVolatileStorageWindowAssertions(receiver),
        toReceivedCommand({ ...receiver, index: 2, count: 2, absent: true })
    ];
}

function toVolatileStorageWindowAssertions(
    step: AlmConformanceStepInput
): readonly RallarBlackBoxTestCommand[] {
    return [
        toResultAssertion({
            step,
            name: 'assert-storage-window-admission',
            resultName: 'storage-window',
            field: 'byOwner.al-admission',
            operator: 'equals',
            expected: 0
        }),
        toResultAssertion({
            step,
            name: 'assert-storage-window-non-probe-work',
            resultName: 'storage-window',
            field: 'workNonProbeCount',
            operator: 'equals',
            expected: 0
        })
    ];
}

/** Both inbound lanes of the session store: every connect starts the RTC transport beside the socket, on any carrier. */
const SESSION_INBOUND_LANES = ['/ws', '/rtc'] as const;

/** Bounds the wait for a lane's first conversation list, which follows the connect by about one engine round once its page owns it. */
const INBOUND_START_UP_TIMEOUT_MS = 30_000;

/**
 * The page's inbound lanes finished their start-up look. Each lane of the session store states `conversations-listed`
 * once its first list of its session's conversations ended, whether or not it then runs any work: an idle lane runs no
 * batch, so it never states its `recovery`. A storage window opened after these waits holds no start-up read. A lane
 * lists nothing before its page owns its work: where another tab holds that, the wait ends the cell at its timeout,
 * before any window opens. Only a run whose cells each connect their own page waits, which the lane marks by recording
 * told skips on those connects: the hosted combined recipe connects once, long before the cell, names no connect of the
 * cell's own, and records none (`trackBreakListener`).
 */
function toInboundStartUpWaits(step: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    if (!isAlmToldSkipRecorded(step)) {
        return [];
    }
    const sessionId = `{resultCache.${toCommandId(step, 'connect')}.value.sessionId}`;
    return SESSION_INBOUND_LANES.map((lane) => ({
        kind: 'wait',
        commandId: toCommandId(step, `inbound-started${lane.replace('/', '-')}`),
        match: {
            kind: 'diagnostic',
            topic: ALM_STORAGE_DIAGNOSTICS_TOPIC,
            payloadPath: 'data',
            contains:
                `"kind":"conversations-listed","storeId":"${RECOVERED_STORE_PREFIXES.sessionInbound}:${sessionId}${lane}"`
        },
        timeoutMs: INBOUND_START_UP_TIMEOUT_MS
    }));
}
