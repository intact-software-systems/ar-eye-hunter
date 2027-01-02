import type { RallarValidationIssue } from '@shared/api/rallar-validation.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { RallarBlackBoxDistributedGroupRef } from '../../../distributed-run.ts';
import type {
    RallarBlackBoxTestBarrierCommand,
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestRecipe
} from '../../../rallar-black-box-test-contracts.ts';

import { computeRtcConnectOwnTimeoutMs } from '../../../fixtures/live-rtc-setup.ts';
import { RESPONSE_MARGIN_MS, STATS_TIMEOUT_MS } from '../alm-conformance-budgets.ts';
import { computeCommandsTimeoutMs } from '../cell/compute-commands-timeout-ms.ts';
import { createAlmCohortBarrier } from '../cohort/create-alm-cohort-barrier.ts';
import {
    ALM_COHORT_ARRIVES_TOGETHER,
    computeAlmCohortGroupRequestTimeoutMs,
    computeAlmCohortQueuedTimeouts,
    createAlmCohortSetupCommands,
    type AlmCohortChannel,
    type AlmCohortQueuedTimeouts,
    type AlmCohortRole,
    type AlmCohortSetupInput
} from '../cohort/create-alm-cohort-setup-commands.ts';
import { toAlmCohortCommandPrefix } from '../cohort/to-alm-cohort-command-prefix.ts';
import { toPauseWait } from '../to-pause-command.ts';
import {
    computePublicationWorkloadArrivalWaves,
    type PublicationWorkloadArrivalWave
} from './arrival/validate-publication-workload-arrival.ts';
import {
    createPublicationWorkloadClockCommands,
    type PublicationWorkloadClockCommands
} from './clock/create-publication-workload-clock-commands.ts';
import { computePublicationWorkloadPlan, type PublicationWorkloadPlan } from './compute-publication-workload-plan.ts';
import {
    computePublicationWorkloadChurnerMinimumCount,
    createPublicationWorkloadChurnerCycles,
    toPublicationWorkloadLeavingConnect
} from './create-publication-workload-churner-commands.ts';
import { createPublicationWorkloadExclusionGates } from './create-publication-workload-exclusion-gates.ts';
import {
    createPublicationWorkloadDiagnosticsOnWait,
    createPublicationWorkloadGrantsAppliedCommands,
    createPublicationWorkloadOwnerGrants,
    createPublicationWorkloadSubscribeCommand,
    resolvePublicationWorkloadRoomPrincipals,
    type PublicationWorkloadGrant
} from './create-publication-workload-grant-commands.ts';
import {
    createPublicationWorkloadLossCommands,
    type PublicationWorkloadLossCommands
} from './create-publication-workload-loss-commands.ts';
import { createPublicationWorkloadPublisherGate } from './lateness/create-publication-workload-publisher-gate.ts';
import {
    PUBLICATION_WORKLOAD_COMMAND_TYPE_ID,
    PUBLICATION_WORKLOAD_FRAME_TYPE_ID,
    PUBLICATION_WORKLOAD_SENT_AT_FIELD
} from './to-publication-workload-payload.ts';
import {
    createPublicationWorkloadTopologyCommands,
    type PublicationWorkloadTopologyCommands
} from './topology/create-publication-workload-topology-commands.ts';
import {
    validatePublicationWorkloadParameters,
    type PublicationWorkloadParameters
} from './validate-publication-workload-parameters.ts';
import { toPublicationWorkloadTopicId } from './validate-publication-workload-topic.ts';
import {
    createPublicationWorkloadFramesLoop,
    createPublicationWorkloadObservedStreams
} from './window/create-publication-workload-publish-commands.ts';
import {
    validatePublicationWorkloadWindow,
    type PublicationWorkloadWindow
} from './window/validate-publication-workload-window.ts';

export interface PublicationWorkloadRecipes {
    /** One entry per group of the point, in the point's order. */
    readonly rooms: readonly PublicationWorkloadRoomRecipes[];
}

/**
 * A room's roles in the order a caller hands its agents out: the publisher that writes the group, the publishers that
 * join it where the point has more than one, the subscribers that stay, the subscribers that churn where the point
 * has churn, and on a granted topic the unsubscribed holders and the non-holders where the point has them.
 */
export interface PublicationWorkloadRoomRecipes {
    readonly group: RallarBlackBoxDistributedGroupRef;
    readonly roles: readonly PublicationWorkloadRoleRecipe[];
}

/** One role's recipe, or one wave's of it, and how many agents of the room run it. */
export interface PublicationWorkloadRoleRecipe {
    readonly kind: PublicationWorkloadRoleKind;
    readonly role: PublicationWorkloadRecipeRole;
    readonly recipe: RallarBlackBoxTestRecipe;
    readonly agentCount: number;
}

/**
 * What a role does in the window: publish, subscribe, or, as a member a granted topic excludes, deliver nothing. Its
 * commands and its connection are named by it, whichever recipe holds them.
 */
export type PublicationWorkloadRoleKind = 'publisher' | 'subscriber' | 'excluded';

/**
 * A recipe of a room: one of the three kinds; for a publisher whether it writes the group or joins it, for a
 * subscriber whether it stays or churns, and for an excluded member whether it holds `subscribe` or nothing. A recipe's
 * id ends in it, followed by its wave where the point's subscribers connect in waves.
 */
export type PublicationWorkloadRecipeRole =
    | 'publisher'
    | 'joining-publisher'
    | 'subscriber'
    | 'churning-subscriber'
    | 'unsubscribed-holder'
    | 'non-holder';

interface PublicationWorkloadRecipeRoleShape {
    readonly kind: PublicationWorkloadRoleKind;
    /** The owner writes the group and connects before any peer exists; a member joins it once a peer does. */
    readonly cohortRole: AlmCohortRole;
    readonly title: string;
    /** What the owner grants each of its agents on a granted topic. */
    readonly grant: PublicationWorkloadGrant;
}

/** One room of a point: the point, its window and its plan, beside what tells the room from the point's others. */
interface PublicationWorkloadRoom {
    readonly parameters: PublicationWorkloadParameters;
    readonly window: PublicationWorkloadWindow;
    readonly plan: PublicationWorkloadPlan;
    readonly group: RallarBlackBoxDistributedGroupRef;
    /** The room's place among the point's groups, counted from 1. */
    readonly roomNumber: number;
    /** The owner's reads of a stated topology, each under one group request's allowance. */
    readonly topologyCommands: PublicationWorkloadTopologyCommands;
}

/** What a role runs inside and after the cohort's setup, and how many agents of the room run it. */
interface PublicationWorkloadRoleRecipeInput {
    readonly role: PublicationWorkloadRecipeRole;
    /** Counted from 1; absent for a role whose agents all run one recipe. */
    readonly waveNumber: number | undefined;
    readonly agentCount: number;
    /** What its agents wait between the group's creation and their connect. */
    readonly arrivalDelayMs: number;
    /** Between the cohort's entry and its gathering: the owner's read of the room's topology config, where stated. */
    readonly entrySetupCommands: readonly RallarBlackBoxTestCommand[];
    /**
     * Between the cohort's gathering and its settling: on a granted topic the role's grants and election, and for a
     * publisher of a point that measures its lateness the proof that its page records ALM diagnostics.
     */
    readonly middleSetupCommands: readonly RallarBlackBoxTestCommand[];
    readonly windowCommands: readonly RallarBlackBoxTestCommand[];
}

const SCOPE = 'publication-workload';
/**
 * The agents of all a point's rooms start at once over one API, so each wait that would grow past its limit there counts all of them
 * (D1416). A request gets two minutes at the 50 agents of the stretch rung. The other two get for each agent what a
 * room of 15 has: 54.75 s for the first peer and 5 s for the first layout.
 */
const QUEUED_TIMEOUTS_PER_RUN_AGENT: AlmCohortQueuedTimeouts = {
    requestMs: 2_400,
    memberReadinessMs: 3_650,
    acceptedLayoutMs: 330
};
const RECIPE_ROLES: Readonly<Record<PublicationWorkloadRecipeRole, PublicationWorkloadRecipeRoleShape>> = {
    publisher: { kind: 'publisher', cohortRole: 'owner', title: 'publisher', grant: 'publish' },
    'joining-publisher': { kind: 'publisher', cohortRole: 'member', title: 'joining publisher', grant: 'publish' },
    subscriber: { kind: 'subscriber', cohortRole: 'member', title: 'subscriber', grant: 'subscribe' },
    'churning-subscriber': {
        kind: 'subscriber',
        cohortRole: 'member',
        title: 'churning subscriber',
        grant: 'subscribe'
    },
    'unsubscribed-holder': {
        kind: 'excluded',
        cohortRole: 'member',
        title: 'unsubscribed holder',
        grant: 'subscribe'
    },
    'non-holder': { kind: 'excluded', cohortRole: 'member', title: 'non-holder', grant: 'none' }
};
/**
 * A subscriber's count reads its page's whole inbound log, an excluded member's gates its whole history of copies and
 * diagnostics, and the record of a publisher that measures its lateness its whole history of staging and opportunity
 * diagnostics, so those pages keep all of it. So does every page of an observed window, which nothing but its events
 * describes.
 */
const FULL_EVENT_HISTORY = { mode: 'full' } as const;

/** The recipes of the point's own run: its live frames, held to its gates. */
export function createPublicationWorkloadRecipes(
    parameters: PublicationWorkloadParameters
): Either<readonly RallarValidationIssue[], PublicationWorkloadRecipes> {
    return createPublicationWorkloadWindowRecipes(parameters, { kind: 'gated' });
}

/**
 * The left holds every issue of `validatePublicationWorkloadParameters`, since a point with one has no plan and no
 * payload, and for a point with none every issue of `validatePublicationWorkloadWindow`.
 */
export function createPublicationWorkloadWindowRecipes(
    parameters: PublicationWorkloadParameters,
    window: PublicationWorkloadWindow
): Either<readonly RallarValidationIssue[], PublicationWorkloadRecipes> {
    const pointIssues = validatePublicationWorkloadParameters(parameters);
    const issues = pointIssues.length > 0 ? pointIssues : validatePublicationWorkloadWindow(window, parameters);
    if (issues.length > 0) {
        return Either.ofLeft(issues);
    }
    const plan = computePublicationWorkloadPlan(parameters);
    return Either.ofRight({
        rooms: parameters.groups.map((group, index) => ({
            group,
            roles: createRoomRoles({
                parameters,
                window,
                plan,
                group,
                roomNumber: index + 1,
                topologyCommands: createPublicationWorkloadTopologyCommands({
                    group,
                    topology: parameters.topology,
                    commandPrefix: toPublicationWorkloadCommandPrefix('publisher'),
                    readTimeoutMs: computeAlmCohortGroupRequestTimeoutMs(parameters)
                })
            })
        }))
    });
}

/** The roles in the order a caller hands its agents out. */
const ROOM_ROLE_ORDER: readonly PublicationWorkloadRecipeRole[] = [
    'publisher',
    'joining-publisher',
    'subscriber',
    'churning-subscriber',
    'unsubscribed-holder',
    'non-holder'
];

/**
 * Each room's recipes with every agent its owner grants resolved to the principal it signed in as:
 * `principalIdsByRoom[r]` holds room `r`'s, one for each of its agents in the order the family hands them out. A point
 * on the room topic grants nothing, so its recipes come back as they are. A run of a granted point can start only once
 * it knows every principal, so a caller that cannot name them cannot run one.
 */
export function resolvePublicationWorkloadPrincipals(
    recipes: PublicationWorkloadRecipes,
    principalIdsByRoom: readonly (readonly string[])[]
): PublicationWorkloadRecipes {
    assertPublicationWorkloadPrincipalCounts(recipes, principalIdsByRoom);
    return {
        rooms: recipes.rooms.map((room, index) => ({
            ...room,
            roles: room.roles.map((role) => ({
                ...role,
                recipe: resolvePublicationWorkloadRoomPrincipals(role.recipe, principalIdsByRoom[index])
            }))
        }))
    };
}

/** A caller names each agent of each room once: a principal too few or too many would grant the wrong agent. */
function assertPublicationWorkloadPrincipalCounts(
    recipes: PublicationWorkloadRecipes,
    principalIdsByRoom: readonly (readonly string[])[]
): void {
    // Every room holds the same point, so every room has the first room's agents.
    const agentCount = recipes.rooms[0].roles.reduce((sum, role) => sum + role.agentCount, 0);
    if (
        principalIdsByRoom.length !== recipes.rooms.length ||
        principalIdsByRoom.some((principalIds) => principalIds.length !== agentCount)
    ) {
        throw new Error(
            `Expected the principal ids of each of the ${recipes.rooms.length} rooms, one for each of its ` +
                `${agentCount} agents.`
        );
    }
}

/**
 * A room's roles that have agents: one publisher writes the group, and a point has joining publishers, churners, or on
 * a granted topic members it excludes.
 */
function createRoomRoles(room: PublicationWorkloadRoom): readonly PublicationWorkloadRoleRecipe[] {
    const agentCounts = toRoleAgentCounts(room);
    const windowCommands = createRoleWindowCommands(room);
    const grantedSetup = createGrantedSetupCommands(room, agentCounts);
    const latenessSetup = createLatenessSetupCommands(room.parameters);
    const subscriberWaves = computeSubscriberWaves(room);
    return ROOM_ROLE_ORDER
        .filter((role) => agentCounts[role] > 0)
        .flatMap((role) =>
            (role === 'subscriber' ? subscriberWaves : [{ agentCount: agentCounts[role], delayMs: 0 }])
                .map((wave, index, waves) => ({ role, wave, waveNumber: waves.length === 1 ? undefined : index + 1 }))
        )
        .map(({ role, wave, waveNumber }) =>
            createRoleRecipe(room, {
                role,
                waveNumber,
                agentCount: wave.agentCount,
                arrivalDelayMs: wave.delayMs,
                entrySetupCommands: role === 'publisher' ? room.topologyCommands.config : [],
                middleSetupCommands: [...grantedSetup[role], ...latenessSetup[RECIPE_ROLES[role].kind]],
                windowCommands: windowCommands[role]
            })
        );
}

function computeSubscriberWaves(
    { parameters, plan }: PublicationWorkloadRoom
): readonly PublicationWorkloadArrivalWave[] {
    return computePublicationWorkloadArrivalWaves(parameters.arrival, plan.stableSubscriberCount);
}

function toRoleAgentCounts(room: PublicationWorkloadRoom): Readonly<Record<PublicationWorkloadRecipeRole, number>> {
    const { parameters, plan } = room;
    return {
        publisher: 1,
        'joining-publisher': parameters.publisherCount - 1,
        subscriber: plan.stableSubscriberCount,
        'churning-subscriber': plan.churningSubscriberCount,
        'unsubscribed-holder': plan.unsubscribedHolderCount,
        'non-holder': plan.nonHolderCount
    };
}

const NO_GRANTED_SETUP: Readonly<Record<PublicationWorkloadRecipeRole, readonly RallarBlackBoxTestCommand[]>> = {
    publisher: [],
    'joining-publisher': [],
    subscriber: [],
    'churning-subscriber': [],
    'unsubscribed-holder': [],
    'non-holder': []
};

/**
 * On a granted topic, what each role runs between the cohort's gathering and its settling: the owner grants every
 * agent that holds a grant, every role meets at the grants-written barrier and then waits until its page applied the
 * grants, a subscriber subscribes until its election is active, and an excluded member proves its page records the
 * diagnostics its gates read. The setup-complete barrier that follows then opens the window only once every
 * subscriber's election is active. A grant replans nothing, so the settling that follows sees the layout the gathering
 * left. On the room topic every role runs none of it.
 */
function createGrantedSetupCommands(
    room: PublicationWorkloadRoom,
    agentCounts: Readonly<Record<PublicationWorkloadRecipeRole, number>>
): Readonly<Record<PublicationWorkloadRecipeRole, readonly RallarBlackBoxTestCommand[]>> {
    const { parameters, group } = room;
    if (parameters.topic.kind === 'room') {
        return NO_GRANTED_SETUP;
    }
    const grants = createPublicationWorkloadOwnerGrants({
        group,
        commandPrefix: toPublicationWorkloadCommandPrefix('publisher'),
        roles: ROOM_ROLE_ORDER.map((role) => ({ grant: RECIPE_ROLES[role].grant, agentCount: agentCounts[role] }))
    });
    const grantsWrittenTimeoutMs = computeCommandsTimeoutMs(grants, 'the grants-written barrier');
    const toApplied = (kind: PublicationWorkloadRoleKind): readonly RallarBlackBoxTestCommand[] => [
        createBarrier(kind, 'grants-written', grantsWrittenTimeoutMs),
        ...createPublicationWorkloadGrantsAppliedCommands({
            group,
            commandPrefix: toPublicationWorkloadCommandPrefix(kind),
            participantCount: parameters.participantCount,
            readyTimeoutMs: parameters.readyTimeoutMs
        })
    ];
    const excluded = [
        ...toApplied('excluded'),
        createPublicationWorkloadDiagnosticsOnWait(toPublicationWorkloadCommandPrefix('excluded'))
    ];
    const subscriberPrefix = toPublicationWorkloadCommandPrefix('subscriber');
    // A churner of a granted topic churns its election: before its cycles it subscribes as a stable subscriber does.
    const subscriber = [
        ...toApplied('subscriber'),
        createPublicationWorkloadSubscribeCommand(subscriberPrefix, subscriberPrefix)
    ];
    return {
        publisher: [...grants, ...toApplied('publisher')],
        'joining-publisher': toApplied('publisher'),
        subscriber,
        'churning-subscriber': subscriber,
        'unsubscribed-holder': excluded,
        'non-holder': excluded
    };
}

/**
 * A publisher of a point that measures its lateness proves, once its page applied any grants and before the settling,
 * that its page records the ALM diagnostics the record reads its boundaries from. Its connect turned them on, so the
 * wait reads its connect's phase at once. No other role runs anything for it.
 */
function createLatenessSetupCommands(
    parameters: PublicationWorkloadParameters
): Readonly<Record<PublicationWorkloadRoleKind, readonly RallarBlackBoxTestCommand[]>> {
    return {
        publisher: parameters.lateness.kind === 'measured'
            ? [createPublicationWorkloadDiagnosticsOnWait(toPublicationWorkloadCommandPrefix('publisher'))]
            : [],
        subscriber: [],
        excluded: []
    };
}

/**
 * Every publisher runs the same window, meets the subscribers at the complete barrier and then answers its own gates,
 * under a loss the loss's too, and in an observed window none; a subscriber that stays waits at that barrier through a
 * publisher's whole window and then counts, and one that churns runs its cycles before it waits there. The owner of a
 * point that states its topology reads the settled room's layout before its window. The barrier's timeout holds the
 * longer of that read with the publisher's window and the churner's cycles.
 */
function createRoleWindowCommands(
    room: PublicationWorkloadRoom
): Readonly<Record<PublicationWorkloadRecipeRole, readonly RallarBlackBoxTestCommand[]>> {
    const { parameters, plan, topologyCommands } = room;
    const lossCommands = createPublicationWorkloadLossCommands({
        parameters,
        commandPrefix: toPublicationWorkloadCommandPrefix('publisher'),
        typeId: PUBLICATION_WORKLOAD_FRAME_TYPE_ID
    });
    const publisherWindow = createPublisherWindowCommands(room, lossCommands);
    const churnerCycles = parameters.churn.kind === 'cycles'
        ? createPublicationWorkloadChurnerCycles({
            cohort: toCohortInput(room, 'subscriber', 0),
            churn: parameters.churn
        })
        : [];
    const completeTimeoutMs = Math.max(
        topologyCommands.readTimeoutMs + computeCommandsTimeoutMs(publisherWindow, 'the complete barrier'),
        computeCommandsTimeoutMs(churnerCycles, 'the complete barrier')
    );
    const complete = createBarrier('subscriber', 'complete', completeTimeoutMs);
    const publisherCommands = [
        ...publisherWindow,
        createBarrier('publisher', 'complete', completeTimeoutMs),
        ...toClockCommands(parameters, 'publisher').measureAgain,
        ...(room.window.kind === 'observed' ? [] : [
            createPublicationWorkloadPublisherGate(plan, toPublicationWorkloadCommandPrefix('publisher')),
            ...lossCommands.asserts
        ])
    ];
    return {
        publisher: [...topologyCommands.layout, ...publisherCommands],
        'joining-publisher': publisherCommands,
        subscriber: [complete, ...createSubscriberCountCommands(room, plan.minExpectedInboundMessages)],
        'churning-subscriber': [...churnerCycles, complete, ...createChurnerCountCommands(room)],
        'unsubscribed-holder': createExcludedWindowCommands(completeTimeoutMs),
        'non-holder': createExcludedWindowCommands(completeTimeoutMs)
    };
}

/**
 * An excluded member waits at the complete barrier through the publishers' whole window and their drain, reads its
 * stats, and then answers its gates over its page's whole history: by then every frame that was to reach it has.
 */
function createExcludedWindowCommands(completeTimeoutMs: number): readonly RallarBlackBoxTestCommand[] {
    const prefix = toPublicationWorkloadCommandPrefix('excluded');
    return [
        createBarrier('excluded', 'complete', completeTimeoutMs),
        { kind: 'stats', commandId: `${prefix}-stats`, timeoutMs: STATS_TIMEOUT_MS },
        ...createPublicationWorkloadExclusionGates(prefix)
    ];
}

/** A churner's count after the complete barrier; a point with no churn has no churner to run it. */
function createChurnerCountCommands(room: PublicationWorkloadRoom): readonly RallarBlackBoxTestCommand[] {
    const { parameters } = room;
    return parameters.churn.kind === 'cycles'
        ? createSubscriberCountCommands(
            room,
            computePublicationWorkloadChurnerMinimumCount(parameters, parameters.churn)
        )
        : [];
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
    const { role, waveNumber } = input;
    return {
        kind,
        role,
        agentCount: input.agentCount,
        recipe: {
            schemaVersion: 1,
            recipeId: `${SCOPE}-room-${room.roomNumber}-${role}${
                waveNumber === undefined ? '' : `-wave-${waveNumber}`
            }`,
            name: `Publication workload room ${room.roomNumber} ${title}` +
                (waveNumber === undefined ? '' : ` wave ${waveNumber}`),
            continueOnFailure: false,
            ...(kind === 'publisher' && room.parameters.lateness.kind === 'not-measured' && room.window.kind === 'gated'
                ? {}
                : { eventHistory: FULL_EVENT_HISTORY }),
            commands: [...createSetupCommands(room, input), ...input.windowCommands]
        }
    };
}

/**
 * A kind's commands and its connection carry the prefix the cohort's setup gives a role of that name, by which a caller
 * reads that kind's results.
 */
export function toPublicationWorkloadCommandPrefix(kind: PublicationWorkloadRoleKind): string {
    return toAlmCohortCommandPrefix(SCOPE, kind);
}

function toClockCommands(
    parameters: PublicationWorkloadParameters,
    kind: PublicationWorkloadRoleKind
): PublicationWorkloadClockCommands {
    return createPublicationWorkloadClockCommands(parameters.clock, toPublicationWorkloadCommandPrefix(kind));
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
 * churner's a subscriber's. A churner's connect also leaves the room when its page closes. On the API's clock every
 * publisher and subscriber measures its own first; an excluded member stamps no frame and ages none, so it measures none.
 */
function createSetupCommands(
    room: PublicationWorkloadRoom,
    { role, arrivalDelayMs, entrySetupCommands, middleSetupCommands }: PublicationWorkloadRoleRecipeInput
): readonly RallarBlackBoxTestCommand[] {
    const { kind, cohortRole } = RECIPE_ROLES[role];
    const setup = createAlmCohortSetupCommands(toCohortInput(room, kind, arrivalDelayMs), cohortRole);
    const commands = [
        ...(kind === 'excluded' ? [] : toClockCommands(room.parameters, kind).measure),
        ...setup.entry,
        ...entrySetupCommands,
        ...setup.gathering,
        ...middleSetupCommands,
        ...setup.settling
    ];
    return role === 'churning-subscriber' && room.parameters.churn.kind === 'cycles' &&
            room.parameters.churn.of === 'membership'
        ? commands.map((command) =>
            command.kind === 'rtc.connect' ? toPublicationWorkloadLeavingConnect(command) : command
        )
        : commands;
}

/**
 * What the last owner may need beside its sign-in. The wait opens at the run's first arrival. A run large enough to
 * raise the limit of a request also covers the owner's two group requests and its connect (D1416); a smaller one leaves
 * those uncovered.
 */
function computeGroupCreatedExtraWaitMs(
    room: PublicationWorkloadRoom,
    memberKind: PublicationWorkloadRoleKind
): number {
    const { parameters } = room;
    const { requestMs } = computeRunQueuedTimeouts(room);
    const setupStepsMs = room.topologyCommands.readTimeoutMs +
        toClockCommands(parameters, memberKind).measureTimeoutMs;
    return requestMs === parameters.readyTimeoutMs
        ? setupStepsMs
        : setupStepsMs + 2 * computeAlmCohortGroupRequestTimeoutMs(parameters) +
            computeRtcConnectOwnTimeoutMs({ sdkTimeoutMs: requestMs, joinsRoom: true });
}

/** Never less than what the room would have alone. */
function computeRunQueuedTimeouts({ parameters, plan }: PublicationWorkloadRoom): AlmCohortQueuedTimeouts {
    const alone = computeAlmCohortQueuedTimeouts(parameters);
    const perAgent = QUEUED_TIMEOUTS_PER_RUN_AGENT;
    return {
        requestMs: Math.max(alone.requestMs, perAgent.requestMs * plan.agentCount),
        memberReadinessMs: Math.max(alone.memberReadinessMs, perAgent.memberReadinessMs * plan.agentCount),
        acceptedLayoutMs: Math.max(alone.acceptedLayoutMs, perAgent.acceptedLayoutMs * plan.agentCount)
    };
}

/**
 * The room's cohort, its member named by the kind whose commands and connection it runs. A page's ALM diagnostics put
 * several events per send and per arrival on the page, so only a page whose diagnostics are read records them: an
 * excluded member's, which its gates read, a publisher's of a point that measures its lateness, which the record reads,
 * and a subscriber's as the point states, which the verdict reads.
 */
function toCohortInput(
    room: PublicationWorkloadRoom,
    memberKind: PublicationWorkloadRoleKind,
    arrivalDelayMs: number
): AlmCohortSetupInput {
    return {
        group: room.group,
        participantCount: room.parameters.participantCount,
        readyTimeoutMs: room.parameters.readyTimeoutMs,
        queuedTimeouts: computeRunQueuedTimeouts(room),
        groupCreatedExtraWaitMs: computeGroupCreatedExtraWaitMs(room, memberKind),
        memberArrival: room.parameters.arrival.kind === 'together' ? ALM_COHORT_ARRIVES_TOGETHER : {
            delayMs: arrivalDelayMs,
            lastDelayMs: Math.max(...computeSubscriberWaves(room).map(({ delayMs }) => delayMs)),
            roomJoinAttempts: room.parameters.arrival.roomJoinAttempts
        },
        almDiagnostics: memberKind === 'subscriber'
            ? room.parameters.subscriberAlmDiagnostics
            : memberKind === 'excluded' || room.parameters.lateness.kind === 'measured',
        scope: SCOPE,
        roleNames: { owner: 'publisher', member: memberKind },
        channel: toCohortChannel(room)
    };
}

/**
 * On a granted topic every connect hears the topic as granted. In an observed window every connect, a publisher's too,
 * hears the commands beside the frames: over WS its selector takes every type of the topic, over RTC the types it names.
 */
function toCohortChannel({ parameters, window }: PublicationWorkloadRoom): AlmCohortChannel {
    const topicId = toPublicationWorkloadTopicId(parameters.topic);
    const channel = { typeId: PUBLICATION_WORKLOAD_FRAME_TYPE_ID, topicId };
    if (parameters.topic.kind === 'granted') {
        return { ...channel, messageSelector: { topicId, access: 'granted' } };
    }
    return window.kind === 'observed'
        ? { ...channel, messageSelector: { topicId }, messageTypeIds: [PUBLICATION_WORKLOAD_COMMAND_TYPE_ID] }
        : channel;
}

/**
 * The sends, and the stats once the stage holds nothing of the window. A staged value leaves the stage at an
 * opportunity, admitted or, past its lifetime, expired, and the next opportunity is at most one cadence away: one
 * lifetime and one cadence after the last send, the stage's counters are final. A loss stands from before the first
 * send to that point, when no frame of the window is still resubmitted either. In an observed window the drain also
 * outlasts the last command, which is receipted or expired by its end.
 */
function createPublisherWindowCommands(
    room: PublicationWorkloadRoom,
    lossCommands: PublicationWorkloadLossCommands
): readonly RallarBlackBoxTestCommand[] {
    const { parameters, window, group } = room;
    const prefix = toPublicationWorkloadCommandPrefix('publisher');
    const publishInput = {
        parameters,
        group,
        commandPrefix: prefix,
        clockReference: toClockCommands(parameters, 'publisher').reference
    };
    const longestTtlMs = window.kind === 'observed'
        ? Math.max(parameters.ttlMs, window.commandTtlMs)
        : parameters.ttlMs;
    return [
        ...lossCommands.arm,
        window.kind === 'observed'
            ? createPublicationWorkloadObservedStreams(publishInput, window)
            : createPublicationWorkloadFramesLoop(publishInput),
        toPauseWait(`${prefix}-drain`, parameters.publication.cadenceMs + longestTtlMs),
        ...lossCommands.release,
        { kind: 'stats', commandId: `${prefix}-stats`, timeoutMs: STATS_TIMEOUT_MS }
    ];
}

/**
 * The count starts once the publishers have drained and settles at once when `count` messages are on the log; short of
 * them it waits one more lifetime, the longest a message still on its way is worth waiting for. A churner's guards are
 * a stable subscriber's: no frame reaches it twice, whenever it was present. In an observed window the count asks for
 * no message, so it reads what the log holds, passes on any number, and no guard follows it.
 */
function createSubscriberCountCommands(
    { parameters, plan, window }: PublicationWorkloadRoom,
    count: number
): readonly RallarBlackBoxTestCommand[] {
    const prefix = toPublicationWorkloadCommandPrefix('subscriber');
    const clockCommands = toClockCommands(parameters, 'subscriber');
    return [
        {
            kind: 'messages.received',
            commandId: `${prefix}-received`,
            connection: prefix,
            typeId: PUBLICATION_WORKLOAD_FRAME_TYPE_ID,
            count: window.kind === 'observed' ? 0 : count,
            ageFrom: PUBLICATION_WORKLOAD_SENT_AT_FIELD,
            ...clockCommands.reference,
            windowMs: parameters.ttlMs,
            timeoutMs: parameters.ttlMs + RESPONSE_MARGIN_MS
        },
        ...clockCommands.measureAgain,
        ...(window.kind === 'observed' ? [] : createSubscriberCountGuards(plan.maxInboundMessages)),
        { kind: 'stats', commandId: `${prefix}-stats`, timeoutMs: STATS_TIMEOUT_MS }
    ];
}

/**
 * The count's three guards need no arithmetic: no message without an age, as many ages as messages, and no more
 * messages than `maxInboundMessages`: below the cadence the frames of the room's publishers together less those a `ws`
 * loss drops, at or above it every frame they offered. A page's one inbound store delivers a message once whichever
 * carriers brought it, so a count above them holds another sender's messages or another run's. A `ws` publisher that
 * wrote fewer frames meets no more passing draws among them.
 */
function createSubscriberCountGuards(maxInboundMessages: number): readonly RallarBlackBoxTestCommand[] {
    const prefix = toPublicationWorkloadCommandPrefix('subscriber');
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
            expected: maxInboundMessages
        }
    ];
}
