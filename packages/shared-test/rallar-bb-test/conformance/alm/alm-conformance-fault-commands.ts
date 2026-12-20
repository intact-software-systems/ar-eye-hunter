import type { AlmFaultRewrite } from '../../alm/decode-alm-fault-rewrite.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestStorageFaultInjectCommand,
    RallarBlackBoxTestTransportFaultInjectCommand
} from '../../rallar-black-box-test-contracts.ts';

import { toBudgetMs } from './alm-conformance-budgets.ts';
import type { AlmConformanceCarrier } from './alm-conformance-carriers.ts';
import type { AlmConformanceMessageStepInput, AlmConformanceStepInput } from './alm-conformance-scenario-definition.ts';
import { toCommandId, toScenarioTypeId } from './alm-conformance-step-identities.ts';

export type AlmConformanceFaultCarrier = 'ws' | 'rtc';

export const FAULT_TIMEOUT_MS = 3_000;

interface AlmConformanceFaultCommandInput {
    readonly step: AlmConformanceStepInput;
    readonly name: string;
    /** Prefixes the scenario's type id: one fault id per carrier and purpose. */
    readonly faultName: string;
    readonly carrier: AlmConformanceFaultCarrier;
    /** The frames the fault meets: every frame of the scenario's type, or the one message a send returned. */
    readonly match: RallarBlackBoxTestTransportFaultInjectCommand['match'];
    readonly action: RallarBlackBoxTestTransportFaultInjectCommand['action'];
    readonly remaining: 'until-cleared' | 0;
}

interface AlmConformanceRewriteFaultInput {
    readonly name: string;
    readonly rewrite: AlmFaultRewrite;
    readonly remaining: 'until-cleared' | 0;
}

/** A hold of the scenario's frames on `carriers`: each carrier the cell can hold, or the RTC leg alone. */
interface AlmConformanceHoldInput<Step extends AlmConformanceStepInput> {
    readonly step: Step;
    readonly name: string;
    readonly remaining: 'until-cleared' | 0;
    readonly carriers: readonly AlmConformanceFaultCarrier[];
}

export function toHeldFaultCommands(
    step: AlmConformanceStepInput,
    name: string,
    remaining: 'until-cleared' | 0
): readonly RallarBlackBoxTestCommand[] {
    return toTypeHoldCommands({ step, name, remaining, carriers: toFaultCarriers(step.input.carrier) });
}

/**
 * Holds one message of the scenario on each carrier the cell can hold, by the message id its send returned: a
 * frame of the type whose id differs passes. The same ids with `remaining: 0` release it. Over WS the frame is never
 * submitted; over RTC each attempt settles `not-ready` and its owner resubmits it, as {@link toHeldFaultCommands}.
 */
export function toHeldMessageFaultCommands(
    step: AlmConformanceMessageStepInput,
    name: string,
    remaining: 'until-cleared' | 0
): readonly RallarBlackBoxTestCommand[] {
    return toMessageHoldCommands({ step, name, remaining, carriers: toFaultCarriers(step.input.carrier) });
}

/**
 * The message of `step.index`, sent by `send`, leaves held while later sends pass: the hold of the scenario's type
 * covers it until its message id is known, then the message hold takes over and the type's is released. The message
 * hold keeps it held across every retransmission until the same ids with `remaining: 0` release it.
 */
export function toHeldSendCommands(
    step: AlmConformanceMessageStepInput,
    send: readonly RallarBlackBoxTestCommand[]
): readonly RallarBlackBoxTestCommand[] {
    return [
        ...toHeldFaultCommands(step, 'hold', 'until-cleared'),
        ...send,
        ...toHeldMessageFaultCommands(step, `hold-message-${step.index}`, 'until-cleared'),
        ...toHeldFaultCommands(step, 'release', 0)
    ];
}

/** Sends whose RTC leg is held: the sends under their hold, and the release of each message hold for later. */
export interface AlmConformanceRtcHeldSends {
    readonly held: readonly RallarBlackBoxTestCommand[];
    readonly release: readonly RallarBlackBoxTestCommand[];
}

/**
 * {@link toHeldSendCommands} on the RTC leg alone, for the consecutive sends `indexes` that `toSend` sends: one hold of
 * the scenario's type, named for the sends, covers each until its message id is known and its message hold took over.
 * Over `rtc-with-ws-fallback` each held message hands over to WS after its third `not-ready` attempt (D56) and its WS
 * copy flows, while every send outside the hold stays on RTC. `release` lifts each message hold under its own id.
 */
export function toRtcHeldSends(
    step: AlmConformanceStepInput,
    indexes: readonly number[],
    toSend: (index: number) => readonly RallarBlackBoxTestCommand[]
): AlmConformanceRtcHeldSends {
    const rtc = { step, carriers: ['rtc'] } as const;
    const sends = indexes.join('-');
    const toMessageHold = (index: number, remaining: 'until-cleared' | 0) =>
        toMessageHoldCommands({
            step: { ...step, index },
            name: `${remaining === 0 ? 'release' : 'hold'}-message-${index}`,
            remaining,
            carriers: ['rtc']
        });
    return {
        held: [
            ...toTypeHoldCommands({ ...rtc, name: `hold-${sends}`, remaining: 'until-cleared' }),
            ...indexes.flatMap((index) => [...toSend(index), ...toMessageHold(index, 'until-cleared')]),
            ...toTypeHoldCommands({ ...rtc, name: `release-${sends}`, remaining: 0 })
        ],
        release: indexes.flatMap((index) => toMessageHold(index, 0))
    };
}

function toTypeHoldCommands(
    { step, name, remaining, carriers }: AlmConformanceHoldInput<AlmConformanceStepInput>
): readonly RallarBlackBoxTestCommand[] {
    return carriers.map((carrier) =>
        toFaultCommand({
            step,
            name: `${name}-${carrier}`,
            faultName: `hold-${carrier}`,
            carrier,
            match: { typeId: toScenarioTypeId(step) },
            action: toHoldAction(carrier),
            remaining
        })
    );
}

function toMessageHoldCommands(
    { step, name, remaining, carriers }: AlmConformanceHoldInput<AlmConformanceMessageStepInput>
): readonly RallarBlackBoxTestCommand[] {
    const msgId = toSentMessageId(step);
    return carriers.map((carrier) =>
        toFaultCommand({
            step,
            name: `${name}-${carrier}`,
            faultName: `hold-message-${step.index}-${carrier}`,
            carrier,
            match: { msgId },
            action: toHoldAction(carrier),
            remaining
        })
    );
}

/** The message id `step.index`'s send returned, read from its result when the fault command runs. */
function toSentMessageId(step: AlmConformanceMessageStepInput): string {
    return `{resultCache.${toCommandId(step, `send-${step.index}`)}.value.msgId}`;
}

function toHoldAction(carrier: AlmConformanceFaultCarrier): 'drop' | 'not-ready' {
    return carrier === 'ws' ? 'not-ready' : 'drop';
}

/**
 * Drops every RTC frame of the scenario's type this page sends: each attempt settles `not-ready` and its
 * owner resubmits it 50 ms later, so a hold yields the consecutive run D56 hands to WS.
 */
export function toRtcDropFaultCommand(
    step: AlmConformanceStepInput,
    name: string,
    remaining: 'until-cleared' | 0
): RallarBlackBoxTestCommand {
    return toFaultCommand({
        step,
        name,
        faultName: 'drop-rtc',
        carrier: 'rtc',
        match: { typeId: toScenarioTypeId(step) },
        action: 'drop',
        remaining
    });
}

/**
 * Rewrites every RTC frame of the scenario's type this page writes, after its origin signed it, until the same id with
 * `remaining: 0` releases it: a forged sender keeps the signature under another member's session and key, and a
 * stripped frame carries no proof. Only such a sender-side rewrite makes either frame.
 */
export function toRtcRewriteFaultCommand(
    step: AlmConformanceStepInput,
    { name, rewrite, remaining }: AlmConformanceRewriteFaultInput
): RallarBlackBoxTestTransportFaultInjectCommand {
    return toFaultCommand({
        step,
        name,
        faultName: 'rewrite-rtc',
        carrier: 'rtc',
        match: { typeId: toScenarioTypeId(step) },
        action: { rewrite },
        remaining
    });
}

/**
 * Rewrites every RTC frame of the one message `step.index`'s send returned, after its origin signed it, until the same id
 * with `remaining: 0` ends it: the receiver refuses each copy, so the message is lost on the wire while its attempts
 * complete. A resend carries the same message id, so it is lost too.
 */
export function toRtcMessageRewriteFaultCommand(
    step: AlmConformanceMessageStepInput,
    { name, rewrite, remaining }: AlmConformanceRewriteFaultInput
): RallarBlackBoxTestTransportFaultInjectCommand {
    return toFaultCommand({
        step,
        name,
        faultName: `lose-message-${step.index}-rtc`,
        carrier: 'rtc',
        match: { msgId: toSentMessageId(step) },
        action: { rewrite },
        remaining
    });
}

/**
 * Holds the first carrier of the cell's strategy at its high watermark for the frames of the scenario's type (D184):
 * the RTC leg under `rtc-with-ws-fallback`, so its WS leg stays free. The same id with `remaining: 0` releases it.
 */
export function toBackpressureFaultCommand(
    step: AlmConformanceStepInput,
    name: string,
    remaining: 'until-cleared' | 0
): RallarBlackBoxTestTransportFaultInjectCommand {
    const carrier = step.input.carrier === 'ws' ? 'ws' : 'rtc';
    return toFaultCommand({
        step,
        name,
        faultName: `backpressure-${carrier}`,
        carrier,
        match: { typeId: toScenarioTypeId(step) },
        action: 'backpressure',
        remaining
    });
}

/**
 * Fails every admission write and every work-queue write of this page with `QuotaExceededError` while held, each owner
 * under its own fault id; the same ids with `remaining: 0` release them. Reads go through. Both ids start with
 * {@link toStorageQuotaFaultIdPrefix}, so a store's last failure names this cell whichever owner failed last.
 */
export function toStorageQuotaFaultCommands(
    step: AlmConformanceStepInput,
    phase: 'hold' | 'release'
): readonly RallarBlackBoxTestStorageFaultInjectCommand[] {
    const remaining = phase === 'hold' ? 'until-cleared' : 0;
    return [
        toStorageQuotaFaultCommand(step, {
            name: `quota-admission-${phase}`,
            faultId: `${toStorageQuotaFaultIdPrefix(step)}admission`,
            match: { owner: 'al-admission', kind: 'write' },
            remaining
        }),
        toStorageQuotaFaultCommand(step, {
            name: `quota-work-${phase}`,
            faultId: `${toStorageQuotaFaultIdPrefix(step)}work`,
            match: { owner: 'al-work' },
            remaining
        })
    ];
}

/** The cell's type id first: no type id followed by `.quota-` is a prefix of another. */
export function toStorageQuotaFaultIdPrefix(step: AlmConformanceStepInput): string {
    return `${toScenarioTypeId(step)}.quota-`;
}

interface StorageQuotaFault {
    readonly name: string;
    readonly faultId: string;
    readonly match: RallarBlackBoxTestStorageFaultInjectCommand['match'];
    readonly remaining: 'until-cleared' | 0;
}

function toStorageQuotaFaultCommand(
    step: AlmConformanceStepInput,
    fault: StorageQuotaFault
): RallarBlackBoxTestStorageFaultInjectCommand {
    return {
        kind: 'fault.inject',
        commandId: toCommandId(step, fault.name),
        faultId: fault.faultId,
        carrier: 'storage',
        match: fault.match,
        action: 'quota',
        remaining: fault.remaining,
        timeoutMs: toBudgetMs(FAULT_TIMEOUT_MS, step.input.deadlineMs)
    };
}

function toFaultCommand(
    input: AlmConformanceFaultCommandInput
): RallarBlackBoxTestTransportFaultInjectCommand {
    return {
        kind: 'fault.inject',
        commandId: toCommandId(input.step, input.name),
        faultId: `${input.faultName}-${toScenarioTypeId(input.step)}`,
        carrier: input.carrier,
        match: input.match,
        action: input.action,
        remaining: input.remaining,
        timeoutMs: toBudgetMs(FAULT_TIMEOUT_MS, input.step.input.deadlineMs)
    };
}

/**
 * Drops every frame of the scenario's type this page sends on each carrier the cell can hold, until the same ids with
 * `remaining: 0` release it. A hold, not a frame count: an RTC drop is retried every 50 ms, so a count runs out before
 * a message's lifetime ends.
 */
export function toTypeDropFaultCommands(
    step: AlmConformanceStepInput,
    name: 'fault' | 'release',
    remaining: 'until-cleared' | 0
): readonly RallarBlackBoxTestTransportFaultInjectCommand[] {
    const typeId = toScenarioTypeId(step);
    return toFaultCarriers(step.input.carrier).map((carrier) => ({
        kind: 'fault.inject',
        commandId: toCommandId(step, `${name}-${carrier}`),
        faultId: `drop-${carrier}-${typeId}`,
        carrier,
        match: { typeId },
        action: 'drop',
        remaining,
        timeoutMs: toBudgetMs(FAULT_TIMEOUT_MS, step.input.deadlineMs)
    }));
}

function toFaultCarriers(
    carrier: AlmConformanceCarrier
): readonly AlmConformanceFaultCarrier[] {
    return carrier === 'rtc-with-ws-fallback' ? ['rtc', 'ws'] : [carrier];
}
