import type {
    GroupJoinCodeWritten,
    GroupStateWritten
} from '@shared-server/rallar-system/group-state/group-state-service-contracts.ts';
import {
    type GroupJoinCodeMutationWritten,
    type GroupMutationWritten
} from '@shared-server/rallar-system/group-state/group-state-service-contracts.ts';
import {
    requireGroupJoinCodeWritten,
    requireGroupReceiptInboxDurableResult,
    requireGroupStateWritten
} from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-result-codec.ts';
import type {
    GroupReceiptInboxDurableResult,
    GroupStateInboxDurableResult
} from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-result.ts';
import {
    GroupMutationRejectedError
} from '@shared-server/rallar-system/group-state/mutation/group-mutation-contracts.ts';
import { toMembershipScopedGroupSnapshot } from '@shared-server/rallar-system/group-state/policy/group-snapshot-visibility-policy.ts';
import type { GroupTopicSubscriptionResult } from '@shared/api/group-publication/group-topic-subscriptions.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';

import { assertCanReadGroupSnapshot } from './group-state-route-authorization.ts';
import type { GroupStateRouteService } from './group-state-route-contracts.ts';

type GroupJoinCodeResponse = Omit<GroupJoinCodeMutationWritten, 'event'>;

export type GroupStateResponseInput =
    | Readonly<{
        kind: 'mutation';
        principalId: string;
        written: GroupStateInboxDurableResult;
    }>
    | Readonly<{
        kind: 'join-code';
        principalId: string;
        written: GroupStateInboxDurableResult;
    }>
    | Readonly<{
        /** A disconnect departs, so a caller who may not read the room is answered; other presence is refused. */
        kind: 'presence' | 'presence-disconnect';
        principalId: string;
        receipt: GroupStateInboxDurableResult;
        ref: GroupRef;
        service: Pick<GroupStateRouteService, 'readCurrentSnapshot'>;
    }>
    | Readonly<{
        kind: 'subscription';
        receipt: GroupStateInboxDurableResult;
    }>;

export type GroupPresenceResponseInput = Extract<GroupStateResponseInput, { ref: GroupRef; }>;

/** `principalId` is the authenticated caller: every snapshot answer shows the caller only what it may read. */
export function toGroupStateResponse(
    input: Extract<GroupStateResponseInput, { kind: 'mutation'; }>
): GroupMutationWritten;

export function toGroupStateResponse(
    input: Extract<GroupStateResponseInput, { kind: 'join-code'; }>
): GroupJoinCodeResponse;

export function toGroupStateResponse(
    input: GroupPresenceResponseInput
): Promise<GroupSnapshot>;

export function toGroupStateResponse(
    input: Extract<GroupStateResponseInput, { kind: 'subscription'; }>
): GroupTopicSubscriptionResult;

export function toGroupStateResponse(
    input: GroupStateResponseInput
): GroupMutationWritten | GroupJoinCodeResponse | Promise<GroupSnapshot> | GroupTopicSubscriptionResult {
    switch (input.kind) {
        case 'mutation':
            return toGroupMutationResponse(requireGroupStateWritten(input.written), input.principalId);
        case 'join-code':
            return toGroupJoinCodeResponse(requireGroupJoinCodeWritten(input.written), input.principalId);
        case 'presence':
        case 'presence-disconnect':
            return toGroupPresenceResponse({
                ...input,
                receipt: requireGroupReceiptInboxDurableResult(input.receipt)
            });
        case 'subscription':
            return toGroupTopicSubscriptionResponse(requireGroupReceiptInboxDurableResult(input.receipt));
    }
}

function toGroupMutationResponse(written: GroupStateWritten, principalId: string): GroupMutationWritten {
    return {
        ...written.result,
        snapshot: toMembershipScopedGroupSnapshot(written.result.snapshot, principalId)
    };
}

function toGroupJoinCodeResponse(written: GroupJoinCodeWritten, principalId: string): GroupJoinCodeResponse {
    const { event: _event, ...response } = written.result;
    return { ...response, snapshot: toMembershipScopedGroupSnapshot(response.snapshot, principalId) };
}

function toGroupTopicSubscriptionResponse(receipt: GroupReceiptInboxDurableResult): GroupTopicSubscriptionResult {
    if ('commandId' in receipt && receipt.outcome === 'rejected') {
        throw new GroupMutationRejectedError(receipt.rejection ?? 'Group topic subscription rejected');
    }
    if (!('commandId' in receipt) || receipt.subscriptionOutcome === null) {
        throw new TypeError('A topic subscription receipt carries its outcome');
    }
    return { outcome: receipt.subscriptionOutcome };
}

async function toGroupPresenceResponse(
    input: Omit<GroupPresenceResponseInput, 'receipt'> & {
        readonly receipt: GroupReceiptInboxDurableResult;
    }
): Promise<GroupSnapshot> {
    if ('commandId' in input.receipt && input.receipt.outcome === 'rejected') {
        throw new GroupMutationRejectedError(
            input.receipt.rejection ?? 'Group presence mutation rejected'
        );
    }

    const snapshot = await input.service.readCurrentSnapshot(input.ref);
    if (!snapshot) {
        throw new Error(`Group snapshot not found after mutation: ${input.ref.groupId}`);
    }

    if (input.kind === 'presence-disconnect') {
        return toMembershipScopedGroupSnapshot(snapshot, input.principalId);
    }
    assertCanReadGroupSnapshot(input.principalId, snapshot);
    return snapshot;
}
