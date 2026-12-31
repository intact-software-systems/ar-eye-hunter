import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestWaitCommand
} from '../../../../rallar-black-box-test-contracts.ts';

import type { AlmConformanceCarrier } from '../../alm-conformance-carriers.ts';
import type { AlmConformanceVerdictFact } from '../../alm-conformance-message-commands.ts';
import { toAdmissionOutcomeWait } from '../../alm-conformance-receiver-commands.ts';
import type { AlmConformanceStepInput } from '../../alm-conformance-scenario-definition.ts';
import { toCommandId, toConnectionName, toRoomRef, toScenarioTypeId } from '../../alm-conformance-step-identities.ts';
import {
    SUBSCRIPTION_COMMAND_TIMEOUT_MS,
    SUBSCRIPTION_PHASE_MS
} from '../../granted-topic/subscription-phase-budgets.ts';
import { toPollCommand, toPollResult, toResultFact } from '../../poll/alm-conformance-poll-commands.ts';
import { ALM_CONFORMANCE_GRANTED_TOPIC_ID } from '../../topic/alm-conformance-topic-ids.ts';
import { toSubscribeCommand, toUnsubscribeCommands } from '../topic-subscription/topic-subscription-commands.ts';
import { toCueListenCommands, toPublicationPayload } from '../topic-subscription/topic-subscription-publications.ts';
import {
    RTC_CELL_PUBLICATION,
    toRefusedFrameCommands,
    type RtcInboundRefusal,
    type RtcPublicationDelivery
} from './rtc-publication-commands.ts';

/**
 * A granted cell proves what the RTC carrier itself decides, so it runs under the `rtc` strategy, where no refusal or
 * lost copy is handed to WS. A cell the carrier matrix names takes its carriers from the matrix instead, and runs over
 * the fallback carrier only where a cell of the matrix names it there as a proof.
 */
export const GRANTED_RTC_CARRIERS: readonly AlmConformanceCarrier[] = ['rtc'];

interface GrantedRtcRefusalPollInput {
    readonly step: AlmConformanceStepInput;
    readonly delivery: RtcPublicationDelivery;
    readonly facts: readonly AlmConformanceVerdictFact[];
}

/**
 * The receiver owns the room and hears the cell's cues, then elects itself to receive. Its permissions, and every
 * other role's, are the cell's declared start state, written before the cell's body starts.
 */
export function toGrantedRtcOwnerCommands(owner: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [...toCueListenCommands(owner), toSubscribeCommand(owner, 'receiver')];
}

/**
 * The receiver, granted and subscribed, drops the rewritten frame `unauthorized` for `refusal` and never delivers it,
 * while the sender keeps publishing until it hears so.
 */
export function toRefusedReceiverCommands(
    receiver: AlmConformanceStepInput,
    refusal: RtcInboundRefusal
): readonly RallarBlackBoxTestCommand[] {
    return [
        ...toGrantedRtcOwnerCommands(receiver),
        ...toRefusedFrameCommands(receiver, refusal),
        ...toUnsubscribeCommands(receiver, 'receiver')
    ];
}

/**
 * This page admitted the cell's frame over RTC: verified, and forwarded wherever its plan names a next hop. With an
 * absence wait beside it, the frame reached a member that delivers nothing.
 */
export function toRtcAdmittedWait(step: AlmConformanceStepInput): RallarBlackBoxTestWaitCommand {
    return toAdmissionOutcomeWait(step, {
        name: 'rtc-admitted',
        contains: '"carrier":"rtc","outcome":"committed","reason":"admitted"',
        timeoutMs: SUBSCRIPTION_PHASE_MS
    });
}

/**
 * Sends through the `rallar.messages.rtc.send` lane entry until one attempt's handle settles `rejected` with every
 * fact, which a refusal before admission does at once: the send observes `rejected`, so a rejected handle is its
 * value. Until the page's snapshot holds the grant the cell needs, an attempt ends another way, fails, and the poll
 * sends again.
 */
export function toGrantedRefusalPollCommand(
    { step, delivery, facts }: GrantedRtcRefusalPollInput
): RallarBlackBoxTestCommand {
    const name = 'refusal';
    const send = toCommandId(step, `${name}-send`);
    const verdict = toPollResult({ step, name, index: 1, childId: send });
    return toPollCommand({
        step,
        name,
        phaseMs: SUBSCRIPTION_PHASE_MS,
        commands: [
            {
                kind: 'rtc.send',
                commandId: send,
                connection: toConnectionName(step),
                transport: 'messages.rtc',
                observe: 'rejected',
                send: {
                    typeId: toScenarioTypeId(step),
                    topicId: ALM_CONFORMANCE_GRANTED_TOPIC_ID,
                    roomRef: toRoomRef(step.input.group),
                    payload: toPublicationPayload(step, RTC_CELL_PUBLICATION, 'publication'),
                    ...delivery
                },
                timeoutMs: SUBSCRIPTION_COMMAND_TIMEOUT_MS
            },
            ...facts.map(([fact, field, operator, expected]) =>
                toResultFact({
                    timeoutMs: SUBSCRIPTION_COMMAND_TIMEOUT_MS,
                    step,
                    name: `${name}-${fact}`,
                    source: `${verdict}.message.${field}`,
                    operator,
                    expected
                })
            )
        ]
    });
}

/**
 * The page's health, whose formation summary names its accepted overlay, topology and `nextHopSessionIds`: recorded for
 * the cell's evidence and asserted nowhere. Its RTC lane status lists every open connection, not the overlay's hops.
 */
export function toOverlayNextHopsCommand(step: AlmConformanceStepInput): RallarBlackBoxTestCommand {
    return {
        kind: 'health',
        commandId: toCommandId(step, 'overlay-next-hops'),
        timeoutMs: SUBSCRIPTION_COMMAND_TIMEOUT_MS
    };
}
