import type {
    GroupStateMutationExactEntries,
    GroupStateMutationExactReadInput
} from '../../persistence/read-exact-group-state-mutation.ts';
import { groupStateTopicSubscriptionStorageKey } from '../../persistence/subscription/group-topic-subscription-storage-key.ts';
import type {
    GroupMutationCommand,
    GroupMutationRead,
    GroupTopicSubscriptionOperation
} from '../group-mutation-contracts.ts';
import { resolveGroupMutationTargetPrincipalId } from '../orchestration/resolve-group-mutation-target-identity.ts';

export type GroupMutationSubscriptionReadInput = Pick<
    GroupStateMutationExactReadInput,
    'topicSubscriptions' | 'clientSessions' | 'subscriptionPrincipalIds'
>;

export type GroupMutationSubscriptionRead = Pick<
    GroupMutationRead,
    'targetTopicSubscription' | 'targetClientSessions' | 'targetPrincipalSubscriptions'
>;

/** The subscription identities the command's read scope names; empty lists for every other command. */
export function toGroupMutationSubscriptionReadInput(
    command: GroupMutationCommand
): GroupMutationSubscriptionReadInput {
    const targetPrincipalId = resolveGroupMutationTargetPrincipalId(command);
    const subscriptionTarget = readsTopicSubscriptionTarget(command)
        ? { sessionId: command.sessionId, topicId: command.input.topicId }
        : null;
    return {
        topicSubscriptions: subscriptionTarget === null ? [] : [subscriptionTarget],
        clientSessions: !readsTargetClientSessions(command) || targetPrincipalId === null
            ? []
            : [{ principalId: targetPrincipalId, sessionId: command.sessionId }],
        subscriptionPrincipalIds: readsTargetPrincipalSubscriptions(command) && targetPrincipalId !== null
            ? [targetPrincipalId]
            : []
    };
}

export function toGroupMutationSubscriptionRead(
    command: GroupMutationCommand,
    read: Pick<GroupStateMutationExactEntries, 'topicSubscriptions' | 'clientSessions' | 'principalSubscriptions'>
): GroupMutationSubscriptionRead {
    const input = toGroupMutationSubscriptionReadInput(command);
    const [subscriptionTarget] = input.topicSubscriptions;
    const subscriptionKey = subscriptionTarget === undefined
        ? undefined
        : groupStateTopicSubscriptionStorageKey(
            command.aggregateRef,
            subscriptionTarget.sessionId,
            subscriptionTarget.topicId
        );
    const [clientSession] = read.clientSessions;
    const [principalSubscriptions] = read.principalSubscriptions;
    return {
        targetTopicSubscription: read.topicSubscriptions.find(({ identity }) => identity === subscriptionKey)?.entry ??
            null,
        targetClientSessions: readsTargetClientSessions(command) ? (clientSession?.entries ?? []) : null,
        targetPrincipalSubscriptions: input.subscriptionPrincipalIds.length === 0
            ? null
            : principalSubscriptions?.entries ?? []
    };
}

/** Subscribe and unsubscribe read their own (session, topic) row. */
export function readsTopicSubscriptionTarget(
    command: GroupMutationCommand
): command is Extract<GroupMutationCommand, { operation: GroupTopicSubscriptionOperation; }> {
    return command.operation === 'subscribeGroupTopic' || command.operation === 'unsubscribeGroupTopic';
}

/**
 * The commands that assert a connection generation read the session's live client-state rows to compare it: subscribe,
 * unsubscribe and a presence connect.
 */
export function readsTargetClientSessions(
    command: GroupMutationCommand
): command is Extract<GroupMutationCommand, { operation: GroupTopicSubscriptionOperation | 'connectPresence'; }> {
    return readsTopicSubscriptionTarget(command) || command.operation === 'connectPresence';
}

/**
 * Every subscription row of the target is read exactly by the group-row writes that may delete them in their own
 * batch: a grant or revoke naming subscribe, every departure, and every activation (a join or an upsert). Those are the
 * writes after which an orphan row a cross-server race left behind must not survive.
 */
export function readsTargetPrincipalSubscriptions(command: GroupMutationCommand): boolean {
    return ((command.operation === 'grantGroupPublication' || command.operation === 'revokeGroupPublication') &&
        command.input.subscribe) ||
        command.operation === 'removeGroupMember' ||
        command.operation === 'banGroupMember' ||
        command.operation === 'joinGroup' ||
        command.operation === 'acceptGroupInvite' ||
        command.operation === 'upsertMember';
}
