import type { RallarValidationIssue } from '@shared/api/rallar-validation.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { RallarBlackBoxDistributedGroupRef } from '../../../distributed-run.ts';
import type {
    RallarBlackBoxTestBarrierCommand,
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestLoopCommand,
    RallarBlackBoxTestRecipe
} from '../../../rallar-black-box-test-contracts.ts';

import { NON_EXPIRING_SEND_TIMEOUT_MS, RESPONSE_MARGIN_MS, STATS_TIMEOUT_MS } from '../alm-conformance-budgets.ts';
import { computeCommandsTimeoutMs } from '../cell/compute-commands-timeout-ms.ts';
import { createAlmCohortBarrier } from '../cohort/create-alm-cohort-barrier.ts';
import {
    createAlmCohortSetupCommands,
    type AlmCohortRole,
    type AlmCohortSetupInput
} from '../cohort/create-alm-cohort-setup-commands.ts';
import { toAlmCohortCommandPrefix } from '../cohort/to-alm-cohort-command-prefix.ts';
import { toPauseWait } from '../to-pause-command.ts';
import { computePublicationWorkloadPlan, type PublicationWorkloadPlan } from './compute-publication-workload-plan.ts';
import {
    computePublicationWorkloadChurnerMinimumCount,
    createPublicationWorkloadChurnerCycles,
    toPublicationWorkloadChurnCycleCommandIds,
    toPublicationWorkloadLeavingConnect,
    type PublicationWorkloadChurnCycleCommandIds
} from './create-publication-workload-churner-commands.ts';
import {
    createPublicationWorkloadLossCommands,
    type PublicationWorkloadLossCommands
} from './create-publication-workload-loss-commands.ts';
import {
    PUBLICATION_WORKLOAD_FRAME_TYPE_ID,
    PUBLICATION_WORKLOAD_SENT_AT_FIELD,
    toPublicationWorkloadPayload
} from './to-publication-workload-payload.ts';
import {
    validatePublicationWorkloadParameters,
    type PublicationWorkloadParameters
} from './validate-publication-workload-parameters.ts';

export interface PublicationWorkloadRecipes {
    /** One entry per group of the point, in the point's order. */
    readonly rooms: readonly PublicationWorkloadRoomRecipes[];
}

/**
 * A room's roles in the order a caller hands its agents out: the publisher that writes the group, the publishers that
 * join it where the point has more than one, the subscribers that stay, and the subscribers that churn where the point
 * has churn.
 */
export interface PublicationWorkloadRoomRecipes {
    readonly group: RallarBlackBoxDistributedGroupRef;
    readonly roles: readonly PublicationWorkloadRoleRecipe[];
}

/** One role's recipe and how many agents of the room run it. */
export interface PublicationWorkloadRoleRecipe {
    readonly kind: PublicationWorkloadRoleKind;
    readonly role: PublicationWorkloadRecipeRole;
    readonly recipe: RallarBlackBoxTestRecipe;
    readonly agentCount: number;
}

/** What a role does in the window. Its commands and its connection are named by it, whichever recipe holds them. */
export type PublicationWorkloadRoleKind = 'publisher' | 'subscriber';

/**
 * A recipe of a room: one of the two kinds; for a publisher whether it writes the group or joins it, and for a
 * subscriber whether it stays or churns. A recipe's id ends in it.
 */
export type PublicationWorkloadRecipeRole = 'publisher' | 'joining-publisher' | 'subscriber' | 'churning-subscriber';

interface PublicationWorkloadRecipeRoleShape {
    readonly kind: PublicationWorkloadRoleKind;
    /** The owner writes the group and connects before any peer exists; a member joins it once a peer does. */
    readonly cohortRole: AlmCohortRole;
    readonly title: string;
}

/** One room of a point: the point and its plan, beside what tells the room from the point's others. */
interface PublicationWorkloadRoom {
    readonly parameters: PublicationWorkloadParameters;
    readonly plan: PublicationWorkloadPlan;
    readonly group: RallarBlackBoxDistributedGroupRef;
    /** The room's place among the point's groups, counted from 1. */
    readonly roomNumber: number;
}

/** What a role runs after the cohort's setup, and how many agents of the room run it. */
interface PublicationWorkloadRoleRecipeInput {
    readonly role: PublicationWorkloadRecipeRole;
    readonly agentCount: number;
    readonly windowCommands: readonly RallarBlackBoxTestCommand[];
}

const SCOPE = 'publication-workload';
const RECIPE_ROLES: Readonly<Record<PublicationWorkloadRecipeRole, PublicationWorkloadRecipeRoleShape>> = {
    publisher: { kind: 'publisher', cohortRole: 'owner', title: 'publisher' },
    'joining-publisher': { kind: 'publisher', cohortRole: 'member', title: 'joining publisher' },
    subscriber: { kind: 'subscriber', cohortRole: 'member', title: 'subscriber' },
    'churning-subscriber': { kind: 'subscriber', cohortRole: 'member', title: 'churning subscriber' }
};
/** A subscriber's count reads its page's whole inbound log, so the page keeps all of it. */
const SUBSCRIBER_EVENT_HISTORY = { mode: 'full' } as const;
const TOPIC_ID = 'room.publication-workload';
/** A live send names its stream. Every publisher names this one: a stream's key holds its sender, so each has its own. */
const STREAM_RESOURCE_ID = 'publication-workload';
/**
 * A page's ALM diagnostics put an event per send and per arrival on the page whose load a point measures, so the
 * family's pages connect without them.
 */
const ALM_DIAGNOSTICS = false;
/**
 * A loop pauses one interval after each send returns, so the sends' own durations stretch its window. A loop still
 * running at twice its window has sent at under half the configured rate, and ends there instead of holding the cohort.
 */
const LOOP_TIMEOUT_WINDOWS = 2;

/** The left holds every issue of `validatePublicationWorkloadParameters`; a point with one has no plan and no payload. */
export function createPublicationWorkloadRecipes(
    parameters: PublicationWorkloadParameters
): Either<readonly RallarValidationIssue[], PublicationWorkloadRecipes> {
    const issues = validatePublicationWorkloadParameters(parameters);
    if (issues.length > 0) {
        return Either.ofLeft(issues);
    }
    const plan = computePublicationWorkloadPlan(parameters);
    return Either.ofRight({
        rooms: parameters.groups.map((group, index) => ({
            group,
            roles: createRoomRoles({ parameters, plan, group, roomNumber: index + 1 })
        }))
    });
}

/** The ids of a churner's cycle `cycle`, counted from 1: a caller reads the cycle's timing from their results. */
export function toPublicationWorkloadChurnerCycleCommandIds(cycle: number): PublicationWorkloadChurnCycleCommandIds {
    return toPublicationWorkloadChurnCycleCommandIds(toCohortRoleNames('subscriber'), cycle);
}

/**
 * Every publisher runs the same window, meets the subscribers at the complete barrier and then answers its own gates,
 * under a loss the loss's too; a subscriber that stays waits at that barrier through a publisher's whole window and
 * then counts, and one that churns runs its cycles before it waits there. The barrier's timeout holds the longer of the
 * publisher's window and the churner's cycles.
 */
function createRoomRoles(room: PublicationWorkloadRoom): readonly PublicationWorkloadRoleRecipe[] {
    const { parameters, plan } = room;
    const lossCommands = createPublicationWorkloadLossCommands({
        parameters,
        commandPrefix: toCommandPrefix('publisher'),
        typeId: PUBLICATION_WORKLOAD_FRAME_TYPE_ID
    });
    const window = createPublisherWindowCommands(room, lossCommands);
    const churnerCycles = parameters.churn.kind === 'cycles'
        ? createPublicationWorkloadChurnerCycles({ cohort: toCohortInput(room, 'subscriber'), churn: parameters.churn })
        : [];
    const completeTimeoutMs = Math.max(
        computeCommandsTimeoutMs(window, 'the complete barrier'),
        computeCommandsTimeoutMs(churnerCycles, 'the complete barrier')
    );
    const publisherCommands = [
        ...window,
        createBarrier('publisher', 'complete', completeTimeoutMs),
        createAcceptedSendsAssert(plan),
        ...lossCommands.asserts
    ];
    const subscriberCommands = [
        createBarrier('subscriber', 'complete', completeTimeoutMs),
        ...createSubscriberCountCommands(parameters, plan, plan.minExpectedInboundMessages)
    ];
    const churningSubscriberCommands = parameters.churn.kind === 'cycles'
        ? [
            ...churnerCycles,
            createBarrier('subscriber', 'complete', completeTimeoutMs),
            ...createSubscriberCountCommands(
                parameters,
                plan,
                computePublicationWorkloadChurnerMinimumCount(parameters, parameters.churn)
            )
        ]
        : [];
    const joiningPublisherCount = parameters.publisherCount - 1;
    return [
        createRoleRecipe(room, { role: 'publisher', agentCount: 1, windowCommands: publisherCommands }),
        ...(joiningPublisherCount > 0
            ? [createRoleRecipe(room, {
                role: 'joining-publisher',
                agentCount: joiningPublisherCount,
                windowCommands: publisherCommands
            })]
            : []),
        createRoleRecipe(room, {
            role: 'subscriber',
            agentCount: plan.stableSubscriberCount,
            windowCommands: subscriberCommands
        }),
        ...(plan.churningSubscriberCount > 0
            ? [createRoleRecipe(room, {
                role: 'churning-subscriber',
                agentCount: plan.churningSubscriberCount,
                windowCommands: churningSubscriberCommands
            })]
            : [])
    ];
}

/**
 * Only a recipe's id and its name carry the room's number. Every room's commands, connections and barriers are named
 * alike, so all rooms meet at the same barriers and a caller reads each room's results by the same command ids.
 */
function createRoleRecipe(
    room: PublicationWorkloadRoom,
    input: PublicationWorkloadRoleRecipeInput
): PublicationWorkloadRoleRecipe {
    const { kind, title } = RECIPE_ROLES[input.role];
    return {
        kind,
        role: input.role,
        agentCount: input.agentCount,
        recipe: {
            schemaVersion: 1,
            recipeId: `${SCOPE}-room-${room.roomNumber}-${input.role}`,
            name: `Publication workload room ${room.roomNumber} ${title}`,
            continueOnFailure: false,
            ...(kind === 'subscriber' ? { eventHistory: SUBSCRIBER_EVENT_HISTORY } : {}),
            commands: [...createSetupCommands(room, input.role), ...input.windowCommands]
        }
    };
}

/** A kind's commands and its connection carry the prefix the cohort's setup gives a role of that name. */
function toCommandPrefix(kind: PublicationWorkloadRoleKind): string {
    return toAlmCohortCommandPrefix(SCOPE, kind);
}

function createBarrier(
    kind: PublicationWorkloadRoleKind,
    phase: string,
    timeoutMs: number
): RallarBlackBoxTestBarrierCommand {
    return createAlmCohortBarrier({ scope: SCOPE, roleName: kind, phase, timeoutMs });
}

/**
 * The cohort settles on one layout whatever the carrier, and its setup-complete barrier is the one gate before the
 * window: a publisher's first send and a subscriber's wait both follow it directly. Each role's connect opens the one
 * typed channel of the frame, under the connection its send or its count names. The cohort names only a role's own
 * commands, a member's by its kind: a joining publisher's commands and its connection are a publisher's, and a
 * churner's a subscriber's. A churner's connect also leaves the room when its page closes.
 */
function createSetupCommands(
    room: PublicationWorkloadRoom,
    role: PublicationWorkloadRecipeRole
): readonly RallarBlackBoxTestCommand[] {
    const { kind, cohortRole } = RECIPE_ROLES[role];
    const setup = createAlmCohortSetupCommands(toCohortInput(room, kind), cohortRole);
    const commands = [...setup.entry, ...setup.gathering, ...setup.settling];
    return role === 'churning-subscriber'
        ? commands.map((command) =>
            command.kind === 'rtc.connect' ? toPublicationWorkloadLeavingConnect(command) : command
        )
        : commands;
}

/** The room's cohort, its member named by the kind whose commands and connection it runs. */
function toCohortInput(room: PublicationWorkloadRoom, memberKind: PublicationWorkloadRoleKind): AlmCohortSetupInput {
    return {
        group: room.group,
        participantCount: room.parameters.participantCount,
        readyTimeoutMs: room.parameters.readyTimeoutMs,
        almDiagnostics: ALM_DIAGNOSTICS,
        ...toCohortRoleNames(memberKind),
        channel: { typeId: PUBLICATION_WORKLOAD_FRAME_TYPE_ID, topicId: TOPIC_ID }
    };
}

function toCohortRoleNames(memberKind: PublicationWorkloadRoleKind): Pick<AlmCohortSetupInput, 'scope' | 'roleNames'> {
    return { scope: SCOPE, roleNames: { owner: 'publisher', member: memberKind } };
}

/**
 * The sends, and the stats once the stage holds nothing of the window. A staged value leaves the stage at an
 * opportunity, admitted or, past its lifetime, expired, and the next opportunity is at most one cadence away: one
 * lifetime and one cadence after the last send, the stage's counters are final. A loss stands from before the first
 * send to that point, when no frame of the window is still resubmitted either.
 */
function createPublisherWindowCommands(
    room: PublicationWorkloadRoom,
    lossCommands: PublicationWorkloadLossCommands
): readonly RallarBlackBoxTestCommand[] {
    const { parameters } = room;
    const prefix = toCommandPrefix('publisher');
    return [
        ...lossCommands.arm,
        createPublishLoop(room),
        toPauseWait(`${prefix}-drain`, parameters.publication.cadenceMs + parameters.ttlMs),
        ...lossCommands.release,
        { kind: 'stats', commandId: `${prefix}-stats`, timeoutMs: STATS_TIMEOUT_MS }
    ];
}

/**
 * The gate on a publisher: its stage's `admitted`, the values its opportunities handed to a carrier, counted over
 * the connect, which sends nothing but the window's frames. The loop's `passed` is no such count: a live send returns
 * as soon as its value is staged or refused, so a frame the stage refused, displaced or let expire still passed. The
 * gate comes after the complete barrier: a publisher that fails it has already met the subscribers there, so they
 * still count what did arrive.
 */
function createAcceptedSendsAssert(plan: PublicationWorkloadPlan): RallarBlackBoxTestCommand {
    const prefix = toCommandPrefix('publisher');
    return {
        kind: 'assert',
        commandId: `${prefix}-assert-accepted-sends`,
        source: `resultCache.${prefix}-stats.value.rallar.alm.publication.counters.admitted`,
        operator: 'gte',
        expected: plan.minAcceptedSends
    };
}

/**
 * One child, so each iteration is one frame. The loop stays at the top level of its recipe: inside another loop, that
 * loop would resolve the payload's placeholders with its own position. A send's budget is the harness's own, as a live
 * send of the conformance lane has: the command returns once its value is staged, and a budget of the frame's lifetime
 * would have the harness abort, under a short lifetime, sends the product still publishes.
 */
function createPublishLoop(room: PublicationWorkloadRoom): RallarBlackBoxTestLoopCommand {
    const { parameters, plan, group } = room;
    const prefix = toCommandPrefix('publisher');
    return {
        kind: 'loop',
        commandId: `${prefix}-frames`,
        count: plan.frameCount,
        intervalMs: parameters.publishIntervalMs,
        continueOnFailure: true,
        timeoutMs: LOOP_TIMEOUT_WINDOWS * parameters.windowMs,
        commands: [{
            kind: 'messages.send',
            commandId: `${prefix}-send`,
            connection: prefix,
            carrier: parameters.carrier,
            roomRef: { ...group },
            topicId: TOPIC_ID,
            typeId: PUBLICATION_WORKLOAD_FRAME_TYPE_ID,
            purpose: 'live',
            publication: parameters.publication,
            resourceId: STREAM_RESOURCE_ID,
            ttlMs: parameters.ttlMs,
            payload: toPublicationWorkloadPayload(parameters),
            timeoutMs: NON_EXPIRING_SEND_TIMEOUT_MS
        }]
    };
}

/**
 * The count starts once the publishers have drained and settles at once when `count` messages are on the log; short of
 * them it waits one more lifetime, the longest a message still on its way is worth waiting for. A churner's guards are
 * a stable subscriber's: no frame reaches it twice, whenever it was present.
 */
function createSubscriberCountCommands(
    parameters: PublicationWorkloadParameters,
    plan: PublicationWorkloadPlan,
    count: number
): readonly RallarBlackBoxTestCommand[] {
    const prefix = toCommandPrefix('subscriber');
    return [
        {
            kind: 'messages.received',
            commandId: `${prefix}-received`,
            connection: prefix,
            typeId: PUBLICATION_WORKLOAD_FRAME_TYPE_ID,
            count,
            ageFrom: PUBLICATION_WORKLOAD_SENT_AT_FIELD,
            windowMs: parameters.ttlMs,
            timeoutMs: parameters.ttlMs + RESPONSE_MARGIN_MS
        },
        ...createSubscriberCountGuards(plan.expectedInboundMessages),
        { kind: 'stats', commandId: `${prefix}-stats`, timeoutMs: STATS_TIMEOUT_MS }
    ];
}

/**
 * The count's three guards need no arithmetic: no message without an age, as many ages as messages, and no more
 * messages than `expectedInboundMessages`, the frames of the room's publishers together less those a `ws` loss drops.
 * A page's one inbound store delivers a message once whichever carriers brought it, so a count above them holds another
 * sender's messages or another run's. A `ws` publisher that wrote fewer frames meets no more passing draws among them.
 */
function createSubscriberCountGuards(expectedInboundMessages: number): readonly RallarBlackBoxTestCommand[] {
    const prefix = toCommandPrefix('subscriber');
    const received = `resultCache.${prefix}-received.value`;
    return [
        {
            kind: 'assert',
            commandId: `${prefix}-assert-every-copy-aged`,
            source: `${received}.sampleAge.unrecordedSamples`,
            operator: 'equals',
            expected: 0
        },
        {
            kind: 'assert',
            commandId: `${prefix}-assert-ages-cover-copies`,
            source: `${received}.sampleAge.ageMs.count`,
            operator: 'equals',
            comparisonSource: `${received}.observed`
        },
        {
            kind: 'assert',
            commandId: `${prefix}-assert-copies-within-frames`,
            source: `${received}.observed`,
            operator: 'lte',
            expected: expectedInboundMessages
        }
    ];
}
