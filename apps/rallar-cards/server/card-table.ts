import { randomInt, randomUUID } from 'node:crypto';

import { createRallarServerValidatedMatchResult } from '@shared-server/game/match-result.ts';
import { encodeJsonWireValue, type JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { isApiJsonObject, type ApiJsonObject } from '@shared/api/api-json-value.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef, GroupScope, GroupSnapshot } from '@shared/api/group-types.ts';
import { decodeRallarParticipantPrincipalId } from '@shared/rallar-game/read-rallar-game-participants.ts';
import type { RallarGameParticipant } from '@shared/rallar-game/rematch.ts';
import { deriveRallarMatchStandings } from '@shared/rallar-match/standings.ts';

import { computeDeckOrder, isCard, isDeck, type Card } from '../src/card-deck.ts';

export interface CardTable {
    readonly groupId: string;
    readonly id: string;
    readonly started: number;
    readonly order: readonly Card[];
    readonly results: readonly JsonWireValue[];
    readonly roster: readonly RallarGameParticipant[];
    readonly interruptAtEpochMs: number | null;
}

interface CardResultInput {
    readonly now: number;
    readonly state: CardTable;
    readonly scope: GroupScope;
    readonly protocol: string;
    readonly points: readonly number[];
    readonly hands: number;
}

export function materializeDeal(action: JsonWireValue) {
    return isApiJsonObject(action) && action.kind === 'deal'
        ? { id: randomUUID(), order: computeDeckOrder(() => randomInt(2 ** 32) / 2 ** 32) }
        : null;
}

export function computeCardResult({ now, state, scope, protocol, points, hands }: CardResultInput) {
    const roomRef = { ...scope, groupId: state.groupId };
    const rows = state.roster.map((player, seat) => ({
        participantId: player.sessionId,
        principalId: decodeRallarParticipantPrincipalId(player, roomRef),
        sessionIds: [player.sessionId],
        metrics: { points: points[seat] }
    }));
    const result = createRallarServerValidatedMatchResult({
        roomRef,
        protocol,
        matchId: state.id,
        resultId: state.id,
        authority: { kind: 'server', id: scope.applicationId, epoch: 1 },
        startedAtEpochMs: state.started,
        finishedAtEpochMs: now,
        standings: deriveRallarMatchStandings({ rows, compare: (a, b) => a.metrics.points - b.metrics.points }),
        summary: { hands }
    });

    return encodeJsonWireValue(result);
}

export function isOnline(player: RallarGameParticipant, active: readonly RallarGameParticipant[]) {
    return active.some((other) =>
        other.sessionId === player.sessionId && other.participationKey === player.participationKey
    );
}

export function onlineCount(roster: readonly RallarGameParticipant[], active: readonly RallarGameParticipant[]) {
    return new Set(
        roster.filter((player) => isOnline(player, active)).map((player) => player.participationKey)
    ).size;
}

// The room can be removed before another action arrives. Commit its no-winner
// deadline with the deal, then cancel it in the same write as a winning result.

export function interruptionDeadline(snapshot: GroupSnapshot) {
    const deadlines = snapshot.members.flatMap((member) =>
        member.role !== 'spectator' && member.status === 'active' && member.guestLease
            ? [member.guestLease.expiresAtEpochMs]
            : []
    );
    if (snapshot.group.expiresAtEpochMs !== null) {
        deadlines.push(snapshot.group.expiresAtEpochMs);
    }
    return deadlines.length ? Math.min(...deadlines) : null;
}

export function interrupted(state: CardTable | null, now: number) {
    return state !== null && state.interruptAtEpochMs !== null && now >= state.interruptAtEpochMs;
}

export function decodeCardTable(value: unknown, scope: GroupScope, room: GroupRef): ApiJsonObject {
    const valid = isApiJsonObject(value) && typeof value.groupId === 'string' &&
        isSameGroupRef({ ...scope, groupId: value.groupId }, room) &&
        typeof value.id === 'string' && Number.isSafeInteger(value.started) &&
        (value.interruptAtEpochMs === null || Number.isSafeInteger(value.interruptAtEpochMs)) &&
        Array.isArray(value.roster) && value.roster.length === 4 &&
        value.roster.every((player) =>
            player && typeof player.sessionId === 'string' && typeof player.participationKey === 'string'
        ) &&
        new Set(value.roster.map((player) => player.sessionId)).size === 4 &&
        new Set(value.roster.map((player) => player.participationKey)).size === 4 &&
        Array.isArray(value.order) && value.order.every(isCard) && isDeck(value.order);
    if (!valid) {
        throw new TypeError('Invalid card table');
    }
    return value;
}
