import type { RallarBlackBoxDistributedGroupRef } from '../../../distributed-run.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestHttpRequestCommand,
    RallarBlackBoxTestRecipe
} from '../../../rallar-black-box-test-contracts.ts';

import { toAlmDiagnosticsAppliedWait } from '../alm-conformance-cell-parts.ts';
import { toGroupAppliedHeadCommands } from '../cell/to-applied-head-wait-commands.ts';
import { computeAlmCohortGroupRequestTimeoutMs } from '../cohort/create-alm-cohort-setup-commands.ts';
import { toSubscribeUntilActiveCommand } from '../granted-topic/to-subscribe-until-active-command.ts';
import { toPublicationGrantRequest } from '../granted-topic/to-topic-grant-command.ts';
import { resolveAlmConformancePrincipals, toPrincipalPlaceholder } from '../resolve-alm-conformance-principals.ts';
import { PUBLICATION_WORKLOAD_GRANTED_TOPIC_ID } from './validate-publication-workload-topic.ts';

/** What the room's owner grants the agents of a role on the granted topic: a publisher publishes, a holder subscribes. */
export type PublicationWorkloadGrant = 'publish' | 'subscribe' | 'none';

/** One role of a room, in the order the family hands its agents out, by the grant each of its agents holds. */
export interface PublicationWorkloadGrantedRole {
    readonly grant: PublicationWorkloadGrant;
    readonly agentCount: number;
}

export interface PublicationWorkloadOwnerGrantsInput {
    readonly group: RallarBlackBoxDistributedGroupRef;
    /** The owner's commands and connection carry it. */
    readonly commandPrefix: string;
    /** Every role of the room; the first agent of the first is the owner itself. */
    readonly roles: readonly PublicationWorkloadGrantedRole[];
}

export interface PublicationWorkloadGrantsAppliedInput {
    readonly group: RallarBlackBoxDistributedGroupRef;
    readonly commandPrefix: string;
    readonly participantCount: number;
    readonly readyTimeoutMs: number;
}

/** A subscriber's election on the granted topic, one per page, which a subscription churner ends and takes again. */
export const PUBLICATION_WORKLOAD_SUBSCRIPTION_ID = 'publication-workload';

/**
 * The owner's grant of each agent of the room that holds one, in hand-out order, each one request: every member is
 * active once the connected barrier passed, so a refusal is a failure. The owner names its own principal as its page
 * resolves it; every other agent by its place in the room, a placeholder a run resolves before it starts
 * (`resolvePublicationWorkloadPrincipals`), since a principal exists only once its agent signed in. A non-holder is
 * granted nothing: the room is new to the point, so nothing earlier granted it either.
 */
export function createPublicationWorkloadOwnerGrants(
    input: PublicationWorkloadOwnerGrantsInput
): readonly RallarBlackBoxTestHttpRequestCommand[] {
    const grants = input.roles.flatMap(({ grant, agentCount }) => Array.from({ length: agentCount }, () => grant));
    return grants.flatMap((grant, index) => {
        const slot = index + 1;
        return grant === 'none' ? [] : [toPublicationGrantRequest({
            group: input.group,
            commandId: `${input.commandPrefix}-grant-agent-${slot}`,
            requestId: `publication-workload-grant-{runtimeIdentity}-agent-${slot}`,
            principalId: slot === 1 ? '{auth.clientId}' : toPrincipalPlaceholder(toPrincipalKey(slot)),
            operation: 'grant',
            permissions: {
                topicId: PUBLICATION_WORKLOAD_GRANTED_TOPIC_ID,
                publish: grant === 'publish',
                subscribe: grant === 'subscribe'
            },
            purpose: `The room owner grants agent ${slot} of the room on the granted topic.`
        })];
    });
}

/**
 * The page reads the room's head after the grants-written barrier, which the owner reaches once every grant answered,
 * and waits until it applied that head: its snapshot then holds every grant. A publisher's page signs and freezes its
 * audience from that snapshot, and a subscriber's delivers only a frame its snapshot grants it.
 */
export function createPublicationWorkloadGrantsAppliedCommands(
    input: PublicationWorkloadGrantsAppliedInput
): readonly RallarBlackBoxTestCommand[] {
    return toGroupAppliedHeadCommands({
        group: input.group,
        readCommandId: `${input.commandPrefix}-grants-read`,
        waitCommandId: `${input.commandPrefix}-grants-applied`,
        purpose: 'Read the room head this page must apply once every grant of the room committed.',
        readTimeoutMs: computeAlmCohortGroupRequestTimeoutMs(input),
        waitTimeoutMs: input.readyTimeoutMs
    });
}

/**
 * A subscriber elects its connection to receive the granted topic, until the election is active: its commands carry
 * `commandPrefix`, which is the connection's own name but in a subscription churner's cycle.
 */
export function createPublicationWorkloadSubscribeCommand(
    commandPrefix: string,
    connection: string
): RallarBlackBoxTestCommand {
    return toSubscribeUntilActiveCommand({
        pollCommandId: `${commandPrefix}-subscribe`,
        subscribeCommandId: `${commandPrefix}-subscribe-election`,
        assertCommandId: `${commandPrefix}-assert-subscribed`,
        connection,
        subscriptionId: PUBLICATION_WORKLOAD_SUBSCRIPTION_ID
    });
}

/**
 * The connect of an excluded member applied ALM diagnostics: its page records an inbound diagnostic for each frame it
 * admits and each dispatch it decides, which its exclusion gates read. A page without them would pass those gates
 * having recorded nothing.
 */
export function createPublicationWorkloadDiagnosticsOnWait(commandPrefix: string): RallarBlackBoxTestCommand {
    return toAlmDiagnosticsAppliedWait({
        commandId: `${commandPrefix}-diagnostics-on`,
        connection: commandPrefix,
        almDiagnostics: true
    });
}

/**
 * One room's recipe with each agent named by its place in the room resolved to the principal it signed in as,
 * `principalIds` in the order the family hands the room's agents out. A recipe that names none comes back as it is.
 */
export function resolvePublicationWorkloadRoomPrincipals(
    recipe: RallarBlackBoxTestRecipe,
    principalIds: readonly string[]
): RallarBlackBoxTestRecipe {
    return resolveAlmConformancePrincipals(
        recipe,
        Object.fromEntries(principalIds.map((principalId, index) => [toPrincipalKey(index + 1), principalId]))
    );
}

function toPrincipalKey(slot: number): string {
    return `agent-${slot}`;
}
