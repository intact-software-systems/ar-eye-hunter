import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestRtcConnectCommand
} from '../../../rallar-black-box-test-contracts.ts';

import { RESPONSE_MARGIN_MS } from '../alm-conformance-budgets.ts';
import { createAlmCohortSetupCommands, type AlmCohortSetupInput } from '../cohort/create-alm-cohort-setup-commands.ts';
import { toAlmCohortCommandPrefix } from '../cohort/to-alm-cohort-command-prefix.ts';
import { SUBSCRIPTION_COMMAND_TIMEOUT_MS } from '../granted-topic/subscription-phase-budgets.ts';
import { toPauseWait } from '../to-pause-command.ts';
import { computePublicationWorkloadLostFrameCount } from './compute-publication-workload-lost-frame-count.ts';
import { computePublicationWorkloadMinimumCount } from './compute-publication-workload-plan.ts';
import {
    createPublicationWorkloadSubscribeCommand,
    PUBLICATION_WORKLOAD_SUBSCRIPTION_ID
} from './create-publication-workload-grant-commands.ts';
import type {
    PublicationWorkloadChurnCycles,
    PublicationWorkloadChurnOf
} from './validate-publication-workload-churn.ts';
import type { PublicationWorkloadParameters } from './validate-publication-workload-parameters.ts';

/**
 * The commands of one cycle whose results time it: the leave's start and end, the return's start, and the end of the
 * command after which the churner is back. Of membership the return is the cycle's connect and the churner is back once
 * its accepted-layout gate passes; of subscription both are the subscribe, which ends once the election is active.
 */
export interface PublicationWorkloadChurnCycleCommandIds {
    readonly leave: string;
    readonly rejoin: string;
    readonly ready: string;
}

export interface PublicationWorkloadChurnerCyclesInput {
    /** The room's cohort as a subscriber's setup names it: the member is the subscriber. */
    readonly cohort: AlmCohortSetupInput;
    readonly churn: PublicationWorkloadChurnCycles;
}

/**
 * Each cycle stays, leaves, stays away and joins again under the setup's own member connect, then waits for an audience
 * of every agent and for an accepted layout, whose end is the cycle's ready point. It waits for no stable layout: that
 * wait sits out a re-plan, which can take over 15 s, and would push the next cycle out of the window. The cohort's
 * commands run under the cycle's own command ids, `<subscriber>-cycle-<k>-`, so each cycle's results stay readable: the
 * accepted-layout gate reads its own loop's child results, which a loop of cycles would rename. No barrier stands in a
 * cycle, so the cycles hold no other agent.
 */
export function createPublicationWorkloadChurnerCycles(
    input: PublicationWorkloadChurnerCyclesInput
): readonly RallarBlackBoxTestCommand[] {
    const toCycle = input.churn.of === 'membership' ? createCycle : createSubscriptionCycle;
    return Array.from({ length: input.churn.cycleCount }, (_, index) => toCycle(input, index + 1)).flat();
}

/**
 * Cycle `cycle`'s command ids, counted from 1, under the prefix of the churner's commands: `<prefix>-cycle-<k>-...`. The
 * rejoin and the gate are named as the cohort's setup names a member's connect and accepted-layout gate under the
 * cycle's role name, `<member>-cycle-<k>`, whose prefix this is.
 */
export function toPublicationWorkloadChurnerCycleCommandIds(
    churnerPrefix: string,
    cycle: number,
    of: PublicationWorkloadChurnOf
): PublicationWorkloadChurnCycleCommandIds {
    const prefix = `${churnerPrefix}-cycle-${cycle}`;
    return of === 'membership'
        ? { leave: `${prefix}-leave`, rejoin: `${prefix}-connect`, ready: `${prefix}-layout-accepted` }
        : { leave: `${prefix}-leave`, rejoin: `${prefix}-subscribe`, ready: `${prefix}-subscribe` };
}

/**
 * A close leaves the room only where the connection says so, and a headless worker's page says it stays: the churner's
 * connects say it leaves, so its close writes a departure the room's other members hear.
 */
export function toPublicationWorkloadLeavingConnect(
    connect: RallarBlackBoxTestRtcConnectCommand
): RallarBlackBoxTestRtcConnectCommand {
    return { ...connect, rallar: { ...connect.rallar, leaveRoomOnClose: true } };
}

/**
 * What a churner's own count asks for: the frames every publisher of its room is sure to have sent before its first
 * leave, `presentMs` after the window opened, less those a `ws` loss drops, at `minReceiveRatio`. Its later stretches
 * depend on how long each rejoin takes, which the record measures from the run.
 */
export function computePublicationWorkloadChurnerMinimumCount(
    parameters: PublicationWorkloadParameters,
    churn: PublicationWorkloadChurnCycles
): number {
    const firstStretchFrames = Math.floor(churn.presentMs / parameters.publishIntervalMs);
    const owedFrames = (firstStretchFrames - computePublicationWorkloadLostFrameCount(parameters, firstStretchFrames)) *
        parameters.publisherCount;
    return computePublicationWorkloadMinimumCount(owedFrames, parameters.minReceiveRatio);
}

function createCycle(
    input: PublicationWorkloadChurnerCyclesInput,
    cycle: number
): readonly RallarBlackBoxTestCommand[] {
    const { cohort, churn } = input;
    const cycleRoleName = `${cohort.roleNames.member}-cycle-${cycle}`;
    const prefix = toAlmCohortCommandPrefix(cohort.scope, cycleRoleName);
    const connection = toAlmCohortCommandPrefix(cohort.scope, cohort.roleNames.member);
    const ids = toPublicationWorkloadChurnerCycleCommandIds(connection, cycle, 'membership');
    const rejoin = createAlmCohortSetupCommands(
        { ...cohort, roleNames: { ...cohort.roleNames, member: cycleRoleName } },
        'member'
    );
    return [
        toPauseWait(`${prefix}-present`, churn.presentMs),
        // The page's leave runs under the SDK's timeout, and its disconnect after it.
        { kind: 'close', commandId: ids.leave, timeoutMs: cohort.readyTimeoutMs + RESPONSE_MARGIN_MS },
        toPauseWait(`${prefix}-absent`, churn.absentMs),
        ...[
            ...rejoin.gathering.filter((command) => command.kind !== 'barrier'),
            ...rejoin.settling.filter((command) => command.commandId === ids.ready)
        ].map((command) => toCycleCommand(command, { connection, rejoinCommandId: ids.rejoin }))
    ];
}

/**
 * A subscription cycle stays subscribed, ends its election, which the page's release ends `lapsed`, stays away and
 * subscribes again until the election is active, on the churner's own connection, which stays in the room throughout.
 * Its page's inbound log keeps every stretch, as a membership churner's does. No barrier stands in a cycle.
 */
function createSubscriptionCycle(
    input: PublicationWorkloadChurnerCyclesInput,
    cycle: number
): readonly RallarBlackBoxTestCommand[] {
    const { cohort, churn } = input;
    const connection = toAlmCohortCommandPrefix(cohort.scope, cohort.roleNames.member);
    const prefix = `${connection}-cycle-${cycle}`;
    const ids = toPublicationWorkloadChurnerCycleCommandIds(connection, cycle, 'subscription');
    return [
        toPauseWait(`${prefix}-present`, churn.presentMs),
        {
            kind: 'messages.unsubscribe',
            commandId: ids.leave,
            connection,
            subscriptionId: PUBLICATION_WORKLOAD_SUBSCRIPTION_ID,
            timeoutMs: SUBSCRIPTION_COMMAND_TIMEOUT_MS
        },
        {
            kind: 'assert',
            commandId: `${prefix}-assert-lapsed`,
            source: `resultCache.${ids.leave}.value.status`,
            operator: 'equals',
            expected: 'lapsed',
            timeoutMs: SUBSCRIPTION_COMMAND_TIMEOUT_MS
        },
        toPauseWait(`${prefix}-absent`, churn.absentMs),
        createPublicationWorkloadSubscribeCommand(prefix, connection)
    ];
}

/**
 * The connect keeps the churner's connection, so the page's one inbound log holds every stretch. The audience wait
 * reads only what follows the cycle's connect: the setup's audience is still on the log, and a full count logged
 * during the close is no rejoin.
 */
function toCycleCommand(
    command: RallarBlackBoxTestCommand,
    cycle: Readonly<{ connection: string; rejoinCommandId: string; }>
): RallarBlackBoxTestCommand {
    if (command.kind === 'rtc.connect') {
        return { ...toPublicationWorkloadLeavingConnect(command), connection: cycle.connection };
    }
    return command.kind === 'wait'
        ? { ...command, match: { ...command.match, sinceCommandIdPrefix: cycle.rejoinCommandId } }
        : command;
}
