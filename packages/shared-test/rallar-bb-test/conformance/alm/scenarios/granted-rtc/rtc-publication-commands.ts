import type { AlmFaultRewrite } from '../../../../alm/decode-alm-fault-rewrite.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestMessagesSendCommand,
    RallarBlackBoxTestWaitCommand
} from '../../../../rallar-black-box-test-contracts.ts';

import { toRtcRewriteFaultCommand } from '../../alm-conformance-fault-commands.ts';
import { toSendCommand } from '../../alm-conformance-message-commands.ts';
import { toAdmissionOutcomeWait } from '../../alm-conformance-receiver-commands.ts';
import type { AlmConformanceRole } from '../../alm-conformance-roles.ts';
import type { AlmConformanceStepInput } from '../../alm-conformance-scenario-definition.ts';
import { toCommandId, toLoopIterationSendHandleId } from '../../alm-conformance-step-identities.ts';
import {
    SUBSCRIPTION_COMMAND_TIMEOUT_MS,
    SUBSCRIPTION_PHASE_MS
} from '../../granted-topic/subscription-phase-budgets.ts';
import { toPollCommand } from '../../poll/alm-conformance-poll-commands.ts';
import { toPrincipalPlaceholder } from '../../resolve-alm-conformance-principals.ts';
import {
    toCueListenCommands,
    toCueSendCommands,
    toCueWait,
    toPublicationPayload,
    toPublicationWait
} from '../topic-subscription/topic-subscription-publications.ts';

/** The one publication every RTC publication cell sends, so a payload wait or its absence names it. */
export const RTC_CELL_PUBLICATION = 'publication';

/** How long one publish attempt listens for its cue before it publishes again. */
const CUE_ATTEMPT_WAIT_MS = 1_500;

/** Why a page drops a rewritten room frame `unauthorized`. */
export type RtcInboundRefusal = 'invalid-signature' | 'missing-proof';

/** Every send of an RTC cell states its receipt, so no cell leans on a channel default. */
export interface RtcPublicationDelivery {
    readonly ack: NonNullable<RallarBlackBoxTestMessagesSendCommand['ack']>;
    readonly reliability: NonNullable<RallarBlackBoxTestMessagesSendCommand['reliability']>;
    /** Absent, the send rides no track; present, each send mints the next sequence of this track. */
    readonly orderingKey?: string;
}

/** A publication asking no receipt, which only the receiver's cue confirms. */
export const UNRECEIPTED_DELIVERY: RtcPublicationDelivery = { ack: 'none', reliability: 'best-effort' };

/**
 * An `ack: 'none'` publication confirms nothing to its sender, so the sender publishes until the receiver's `cue`
 * says it saw the outcome. An attempt before the sender's snapshot holds its grant and key is refused, and one before
 * the receiver's snapshot names them is dropped there; both only make the loop publish again.
 */
export function toPublishUntilCueCommand(
    step: AlmConformanceStepInput,
    cue: string,
    delivery: RtcPublicationDelivery
): RallarBlackBoxTestCommand {
    const name = 'publish';
    return toPollCommand({
        step,
        name,
        phaseMs: SUBSCRIPTION_PHASE_MS,
        commands: [
            toRtcPublicationSend(step, name, delivery),
            { ...toCueWait(step, cue), timeoutMs: CUE_ATTEMPT_WAIT_MS }
        ]
    });
}

/** The publication reached the page as an RTC copy: only the receiver's own election records one. */
export function toRtcArrivalWait(receiver: AlmConformanceStepInput): RallarBlackBoxTestWaitCommand {
    const wait = toPublicationWait(receiver, RTC_CELL_PUBLICATION, false);
    return { ...wait, match: { ...wait.match, payloadFields: { 'data.transport': 'rtc' } } };
}

/** A page that publishes the cell's signed frames rewritten, and the members whose absence windows its hold must outlast. */
export interface RewritingPublisherInput {
    /** Its role is among the scenario's `principalRoles`. */
    readonly publisher: AlmConformanceStepInput;
    readonly rewrite: AlmFaultRewrite;
    readonly delivery: RtcPublicationDelivery;
    /** Each member that claims the publication never reached its application, by `toUndeliveredCommands`. */
    readonly watchers: readonly AlmConformanceRole[];
}

/**
 * The publisher signs each `delivery` publication once its snapshot names its own key, and this page rewrites each
 * signed frame it writes until the cue. A publication still queued when the cue arrives writes its frames after it,
 * one per next hop, and its handle settles at the first; so the page keeps the hold until every watcher closed its
 * absence window, and no frame a watcher could deliver inside it leaves the page unrewritten.
 */
export function toRewritingPublisherCommands(
    { publisher, rewrite, delivery, watchers }: RewritingPublisherInput
): readonly RallarBlackBoxTestCommand[] {
    return [
        ...toCueListenCommands(publisher),
        ...toOwnKeyGateCommands(publisher),
        // A forged principal resolves only once the page's room snapshot names its live session and key.
        toRewriteHoldCommand(publisher, 'rewrite-hold', rewrite),
        toPublishUntilCueCommand(publisher, 'refused', delivery),
        ...watchers.map((watcher) => toCueWait(publisher, toUndeliveredCue(watcher))),
        toRtcRewriteFaultCommand(publisher, { name: 'rewrite-release', frames: 'type', rewrite, remaining: 0 })
    ];
}

/**
 * Holds every RTC frame of the cell's type this page writes under `rewrite` once the page's room snapshot resolves
 * it, polling until it does; the next hold or release under the same fault id replaces it.
 */
export function toRewriteHoldCommand(
    step: AlmConformanceStepInput,
    name: string,
    rewrite: AlmFaultRewrite
): RallarBlackBoxTestCommand {
    return toPollCommand({
        step,
        name,
        phaseMs: SUBSCRIPTION_PHASE_MS,
        commands: [
            toRtcRewriteFaultCommand(step, {
                name: `${name}-inject`,
                frames: 'type',
                rewrite,
                remaining: 'until-cleared'
            })
        ]
    });
}

/**
 * Holds until this page's room snapshot names its own live session and registered key, then releases. Before that the
 * page cannot sign a room send, so it refuses one `unsupported`, which `rtc-with-ws-fallback` hands to WS unrewritten.
 * The hold names the page's own principal, so it writes each frame's own sender and key back, and the release spends
 * it before the cell sends; the scenario declares the step's role among its `principalRoles`.
 */
export function toOwnKeyGateCommands(step: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const rewrite: AlmFaultRewrite = { forgeSender: { principal: toPrincipalPlaceholder(step.role) } };
    return [
        toRewriteHoldCommand(step, 'own-key-hold', rewrite),
        toRtcRewriteFaultCommand(step, { name: 'own-key-release', frames: 'type', rewrite, remaining: 0 })
    ];
}

/** This page drops the rewritten frame `unauthorized` for `refusal`, tells the publisher so, and never delivers it. */
export function toRefusedFrameCommands(
    step: AlmConformanceStepInput,
    refusal: RtcInboundRefusal
): readonly RallarBlackBoxTestCommand[] {
    return [toInboundRefusalWait(step, refusal), ...toCueSendCommands(step, 'refused'), ...toUndeliveredCommands(step)];
}

/** The cell's publication never reached this page's application, and a rewriting publisher hears the window closed. */
export function toUndeliveredCommands(step: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [toUndeliveredWait(step), ...toCueSendCommands(step, toUndeliveredCue(step.role))];
}

/** The cell's publication never reached this page's application. */
export function toUndeliveredWait(step: AlmConformanceStepInput): RallarBlackBoxTestWaitCommand {
    return toPublicationWait(step, RTC_CELL_PUBLICATION, true);
}

/** Names the watcher, since the cue's payload does not and a publisher may wait for two. */
function toUndeliveredCue(watcher: AlmConformanceRole): string {
    return `${watcher}-undelivered`;
}

/** This page dropped a rewritten frame `unauthorized` for `refusal`. */
export function toInboundRefusalWait(
    step: AlmConformanceStepInput,
    refusal: RtcInboundRefusal
): RallarBlackBoxTestWaitCommand {
    return toAdmissionOutcomeWait(step, {
        name: `${refusal}-outcome`,
        contains: `"carrier":"rtc","outcome":"unauthorized","reason":"unauthorized: ${refusal}"`,
        timeoutMs: SUBSCRIPTION_PHASE_MS
    });
}

/** One room publication on the cell's topic over the cell's carrier, its handle new on each attempt of the poll. */
function toRtcPublicationSend(
    step: AlmConformanceStepInput,
    name: string,
    delivery: RtcPublicationDelivery
): RallarBlackBoxTestMessagesSendCommand {
    const send = toSendCommand({
        ...step,
        index: 1,
        payload: toPublicationPayload(step, RTC_CELL_PUBLICATION, 'publication'),
        delivery: { ...delivery, commandTimeoutMs: SUBSCRIPTION_COMMAND_TIMEOUT_MS }
    });
    return {
        ...send,
        commandId: toCommandId(step, `${name}-send`),
        handleId: toLoopIterationSendHandleId(step)
    };
}
