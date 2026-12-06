import { AL_CONTROL_NACK_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import type { ALDurabilityAlgo } from '@shared/al-contracts/al-policy.ts';

import type { BlackBoxRallarRecipientPeer } from '../../../black-box-runner/browser/rallar-browser-runtime/black-box-rallar-operation-contracts.ts';

import type { RallarBlackBoxTestCommand } from '../../rallar-black-box-test-contracts.ts';

import { toControlAdmissionWait } from './alm-conformance-diagnostic-waits.ts';
import { toHeldSendCommands } from './alm-conformance-fault-commands.ts';
import {
    toAdmissionCommands,
    toObserveCommand,
    toResultAssertion,
    toSendCommand
} from './alm-conformance-message-commands.ts';
import type { AlmConformanceMessageStepInput, AlmConformanceStepInput } from './alm-conformance-scenario-definition.ts';
import { toAlmCellCommandPrefix } from './cell/to-alm-cell-command-prefix.ts';

/** What an ordered send states beside its sequence. */
export interface AlmConformanceOrderedSendOptions {
    /** Absent, the channel's purpose decides the receipt. */
    readonly ack?: 'receiver' | 'none';
    /** Absent, the product's repair budget. */
    readonly maxRepairs?: number;
    /** Absent, the scenario's track (`toOrderingKey`); a cell whose pages each originate a track names each its own. */
    readonly orderingKey?: string;
    /** Absent, the browser's default lifetime. */
    readonly ttlMs?: number;
    /** Absent, the send stays volatile. */
    readonly durability?: Exclude<ALDurabilityAlgo, 'volatile'>;
    /** Absent, at least once; a best-effort send is the one a congested carrier refuses at admission (D185). */
    readonly reliability?: 'best-effort';
    /** Absent, the send's lifetime bounds its command, or the non-expiring send budget when it states none. */
    readonly commandTimeoutMs?: number;
    /** The room's lane roles the send skips; absent, it addresses the whole room. */
    readonly exceptPeers?: readonly BlackBoxRallarRecipientPeer[];
}

/** One at-least-once send on the scenario's ordering key, admitted; the sequence names the send and its payload. */
export function toOrderedSendCommands(
    sender: AlmConformanceStepInput,
    seq: number,
    options?: AlmConformanceOrderedSendOptions
): readonly RallarBlackBoxTestCommand[] {
    return [toOrderedSendCommand(sender, seq, options), ...toAdmissionCommands({ ...sender, index: seq })];
}

/** The send of {@link toOrderedSendCommands} alone, for a cell whose next step must follow it at once. */
export function toOrderedSendCommand(
    sender: AlmConformanceStepInput,
    seq: number,
    options?: AlmConformanceOrderedSendOptions
): RallarBlackBoxTestCommand {
    return toSendCommand({
        ...sender,
        index: seq,
        payload: { marker: sender.scenarioId, seq },
        delivery: {
            reliability: 'at-least-once',
            orderingKey: toOrderingKey(sender),
            seq,
            ...options
        }
    });
}

/**
 * The receipted send of `step.index` reached every expected recipient: its handle ended `acknowledged`. A room may give
 * the sender more than one next hop, and a carrier's acceptance settles at the first, so only the receipt says every
 * expected recipient holds the send.
 */
export function toReachedCommands(step: AlmConformanceMessageStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        toObserveCommand({ ...step, state: 'acknowledged' }),
        toResultAssertion({
            step,
            name: `assert-reached-${step.index}`,
            resultName: `observe-acknowledged-${step.index}`,
            field: 'state',
            operator: 'equals',
            expected: 'acknowledged'
        })
    ];
}

/**
 * The send of `step.index` left the page: its carrier took it, or its recipients already answered it. The carrier's
 * acceptance settles at its first next hop, so it orders a later step only where the sender has one next hop: a room of
 * two pages, where the sender's one peer, or over ws the server, is its only next hop.
 */
export function toSentCommands(step: AlmConformanceMessageStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        toObserveCommand({ ...step, state: 'transport-accepted' }),
        toResultAssertion({
            step,
            name: `assert-sent-${step.index}`,
            resultName: `observe-transport-accepted-${step.index}`,
            field: 'state',
            operator: 'matches',
            expected: '^(transport-accepted|acknowledged)$'
        })
    ];
}

export function toOrderingKey(sender: AlmConformanceStepInput): string {
    return toAlmCellCommandPrefix(sender.input.carrier, sender.scenarioKey);
}

/**
 * Three ordered sends whose second frame alone is held, then the range NACK the third reveals, admitted at the
 * sender. The third send passes while the second stays held across every retransmission. Over `ws` the relay is the
 * hop that NACKs; over the RTC carriers the receiver is; the sender admits either as `committed`.
 */
export function toHeldSecondSendCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        ...toOrderedSendCommands(sender, 1),
        ...toSentCommands({ ...sender, index: 1 }),
        ...toHeldGapCommands(sender)
    ];
}

/** The second ordered send held, the third sent past it, and the range NACK the third reveals admitted. */
export function toHeldGapCommands(
    sender: AlmConformanceStepInput,
    options?: AlmConformanceOrderedSendOptions
): readonly RallarBlackBoxTestCommand[] {
    return [
        ...toHeldSendCommands({ ...sender, index: 2 }, toOrderedSendCommands(sender, 2, options)),
        ...toOrderedSendCommands(sender, 3, options),
        toControlAdmissionWait({
            step: { ...sender, index: 3 },
            name: 'gap-nack',
            controlTypeId: AL_CONTROL_NACK_TYPE_ID,
            outcome: 'committed'
        })
    ];
}
