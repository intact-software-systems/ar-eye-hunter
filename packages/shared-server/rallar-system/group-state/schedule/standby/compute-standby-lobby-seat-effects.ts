import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { changeRoomLobby, type RoomLobbyAccountView } from '@shared/api/room-lobbies/room-lobby.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { RuntimeStateWriteConflictError } from '../../../../runtime-state/optimistic-runtime-state-write.ts';
import { computeSha256CanonicalJson } from '../../../protocol/compute-sha256-canonical-json.ts';
import {
    computeViewInvalidationPublication,
    type ViewInvalidationPublication
} from '../../../websocket/outbox/compute-view-invalidation-publication.ts';
import { computeGroupLobbyPublication } from '../../lobby/compute-group-lobby-publication.ts';
import {
    computeGroupLobbyEffects,
    GROUP_LOBBY_COMMITMENTS_NAMESPACE,
    lobbyCommitmentKey
} from '../../lobby/group-lobby-storage.ts';
import type { GroupSessionReservationWrite } from '../../mutation/group-mutation-contracts.ts';
import type { GroupMutationWriteInput } from '../../mutation/group-mutation-result.ts';
import { denyGroupPolicy, GroupPolicyDeniedError } from '../../policy/group-policy-result.ts';
import type { SessionWaiter } from '../reservations/group-session-waitlist.ts';

import { priorLobbySeatGroup, type StandbyLobbySeatsRead } from './read-standby-lobby-seats.ts';

function acceptedSeats(rows: readonly SessionWaiter[] | undefined) {
    return new Map(
        (rows ?? []).flatMap((row) =>
            row.state === 'standby-accepted' ? [[row.principalId, row.expiresAtEpochMs] as const] : []
        )
    );
}

interface StandbyLobbyEffects extends ViewInvalidationPublication {
    readonly effects: RuntimeStateGuardedBatchEffect[];
}

/** One scoped commitment CAS serializes live acceptance with ordinary lobby arrivals, including when the slot was absent. */
export function computeStandbyLobbySeatEffects(
    input: GroupMutationWriteInput,
    reservations: GroupSessionReservationWrite | null,
    targetLobbyEffects: readonly RuntimeStateGuardedBatchEffect[]
): StandbyLobbyEffects {
    const { command, read, facts } = input;
    const captured = read.standbyLobbySeats;
    const effects: RuntimeStateGuardedBatchEffect[] = [];
    const outbox: ViewInvalidationPublication['outbox'][number][] = [];
    const provenance: ViewInvalidationPublication['provenance'][number][] = [];
    if (!captured || !reservations) {
        return { effects, outbox, provenance };
    }
    const targetGroup = command.aggregateRef;
    const scope = { applicationId: targetGroup.applicationId, workspaceId: targetGroup.workspaceId };
    const before = acceptedSeats(read.sessionReservations?.value.waitlist);
    const after = acceptedSeats(reservations.value.waitlist);
    const changed: string[] = [];
    for (const principalId of new Set([...before.keys(), ...after.keys()])) {
        const deadline = after.get(principalId);
        if (deadline === before.get(principalId)) {
            continue;
        }
        const account = captured.accounts.find((row) => row.principalId === principalId);
        if (!account) {
            throw new RuntimeStateWriteConflictError();
        }
        const key = lobbyCommitmentKey(targetGroup, principalId);
        // Entering a managed lobby already exchanges this same slot for the roster's admitted seat.
        if (
            targetLobbyEffects.some((effect) =>
                effect.namespace === GROUP_LOBBY_COMMITMENTS_NAMESPACE && effect.key === key
            )
        ) {
            continue;
        }
        const prior = account.stored;
        const identity = {
            effectId: 'standby-lobby-seat:' + principalId,
            key,
            namespace: GROUP_LOBBY_COMMITMENTS_NAMESPACE
        };
        if (deadline === undefined) {
            if (
                prior?.value.seat?.status !== 'standby-accepted' ||
                !isSameGroupRef(prior.value.seat.roomRef, targetGroup)
            ) {
                continue;
            }
            // An exact retirement cannot delete a new incarnation of this account slot.
            effects.push({
                ...identity,
                operation: 'update-exact',
                expectedRevision: prior.entry.revision,
                expectedValue: prior.entry.value,
                value: prior.entry.value,
                expireAtTimestamp: 0
            });
        }
        else {
            const retired = read.standbySwitch?.retiredSource && read.standbySwitch.expiredPrior?.previousSeatRoom;
            const source = retired && prior?.value.seat?.status === 'standby-accepted' &&
                    isSameGroupRef(prior.value.seat.roomRef, retired)
                ? undefined
                : priorLobbySeatGroup(prior?.value, targetGroup, facts.attemptAtEpochMs);
            const reviewed = command.operation === 'changeGroupSession' && command.input.action === 'accept-standby'
                ? command.input.previousSeatRoom
                : undefined;
            if (source ? !reviewed || !isSameGroupRef(source, reviewed) : reviewed !== undefined) {
                throw new GroupPolicyDeniedError(
                    denyGroupPolicy('group-policy-denied', 'Review the current seat before replacing it.')
                );
            }
            if (captured.source && command.input.actorPrincipalId === principalId) {
                const release = releasePriorLobbySeat({ source: captured.source, principalId, facts, key });
                effects.push(...release.effects);
                outbox.push(...release.outbox);
                provenance.push(...release.provenance);
            }
            const value: RoomLobbyAccountView = {
                scope,
                principalId,
                seat: { roomRef: targetGroup, status: 'standby-accepted', deadlineEpochMs: deadline }
            };
            effects.push({
                ...identity,
                ...(prior
                    ? {
                        operation: 'update-exact',
                        expectedRevision: prior.entry.revision,
                        expectedValue: prior.entry.value
                    } as const
                    : { operation: 'insert' } as const),
                value: JSON.stringify(value),
                expireAtTimestamp: deadline
            });
        }
        changed.push(principalId);
    }
    if (changed.length) {
        const notice = computeViewInvalidationPublication({
            scope,
            resource: 'room-lobby',
            principalIds: changed,
            changeId: computeSha256CanonicalJson({ room: targetGroup, standby: command.commandId }),
            createdAtEpochMs: facts.nowEpochMs,
            serviceId: facts.serviceId,
            traceId: facts.traceId,
            retentionMs: facts.expireAtEpochMs - facts.nowEpochMs
        });
        outbox.push(...notice.outbox);
        provenance.push(...notice.provenance);
    }
    return { effects, outbox, provenance };
}

interface ReleasePriorLobbySeatInput {
    readonly source: NonNullable<StandbyLobbySeatsRead['source']>;
    readonly facts: GroupMutationWriteInput['facts'];
    readonly key: string;
    readonly principalId: string;
}

function releasePriorLobbySeat({ source, facts, key, principalId }: ReleasePriorLobbySeatInput): StandbyLobbyEffects {
    const { roster, groupCreatedAtEpochMs } = source;
    const lobby = roster.lobby!.value;
    const released = changeRoomLobby(lobby, { kind: 'release', principalId }, facts.attemptAtEpochMs).lobby;
    const release = computeGroupLobbyEffects({ read: roster, after: released, roomRef: lobby.roomRef });
    // The departing player's slot is exchanged below. Other promoted waiters keep their own guarded effects.
    const effects = release.filter((effect) =>
        effect.namespace !== GROUP_LOBBY_COMMITMENTS_NAMESPACE || effect.key !== key
    )
        .map((effect) => ({ ...effect, effectId: 'prior:' + effect.effectId }));
    const notice = computeGroupLobbyPublication({
        roomRef: lobby.roomRef,
        groupCreatedAtEpochMs,
        before: lobby,
        after: released,
        createdAtEpochMs: facts.nowEpochMs,
        serviceId: facts.serviceId,
        traceId: facts.traceId,
        retentionMs: facts.expireAtEpochMs - facts.nowEpochMs
    });
    return { ...notice, effects };
}
