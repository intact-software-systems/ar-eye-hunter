import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import {
    resignationReason,
    type Match,
    type Outcome,
    type Seat,
    type TableRules,
    type TurnState
} from '../table-match.ts';

export interface TableParticipant {
    readonly principalId: string;
    readonly sessionId: string;
    readonly generationId: string;
}

interface CommandHeader {
    readonly game: string;
    readonly version: number;
    readonly matchId: string;
    readonly id: string;
    readonly revision: number;
}

export type TableIntent<A> =
    & CommandHeader
    & (
        | { readonly kind: 'ready' | 'resign' | 'rematch'; }
        | { readonly kind: 'turn'; readonly action: A; }
    );

export interface TableAcknowledgement {
    readonly principalId: string;
    readonly matchId: string;
    readonly id: string;
    readonly kind: TableIntent<never>['kind'];
    readonly accepted: boolean;
    readonly reason: string;
}

interface SnapshotHeader {
    readonly game: string;
    readonly version: number;
    readonly epoch: number;
    readonly serial: number;
    readonly previousMatchId: string | null;
    readonly seats: readonly [TableParticipant | null, TableParticipant | null];
    readonly votes: readonly string[];
    readonly acknowledgements: readonly TableAcknowledgement[];
}

export type TableSnapshot<P extends TurnState> =
    & SnapshotHeader
    & (
        | { readonly phase: 'lobby' | 'active'; readonly match: Match<P>; }
        | { readonly phase: 'finished'; readonly match: Match<P> & { readonly result: Outcome; }; }
    );

export function sameParticipant(
    left: TableParticipant | null | undefined,
    right: TableParticipant | null | undefined
): boolean {
    return !!left && !!right && left.principalId === right.principalId && left.sessionId === right.sessionId &&
        left.generationId === right.generationId;
}

export function readTableParticipants(snapshot: GroupSnapshot | undefined, now: number): TableParticipant[] {
    if (!snapshot || snapshot.group.status !== 'active') {
        return [];
    }
    return snapshot.activeSessions.filter((session) =>
        session.status === 'active' && session.expiresAtEpochMs > now &&
        snapshot.members.some((member) =>
            member.principalId === session.principalId && member.status === 'active' && member.role !== 'spectator'
        )
    )
        .map(({ principalId, sessionId, generationId }) => ({ principalId, sessionId, generationId }));
}

export function seatOf(snapshot: TableSnapshot<TurnState>, principalId: string): Seat | undefined {
    if (snapshot.seats[0]?.principalId === principalId) {
        return 0;
    }
    if (snapshot.seats[1]?.principalId === principalId) {
        return 1;
    }
    return undefined;
}

function isIdentifier(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0;
}

function isRevision(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isCommandKind(value: unknown): value is TableIntent<never>['kind'] {
    return typeof value === 'string' &&
        (value === 'ready' || value === 'turn' || value === 'resign' || value === 'rematch');
}

export type TableDecoder<Value> = (value: unknown) => value is Value;
export type PositionDecoder<P> = (value: unknown, history: readonly string[]) => value is P;

export function isTableIntent<A>(value: unknown, isAction: TableDecoder<A>): value is TableIntent<A> {
    return isApiJsonObject(value) && isIdentifier(value.game) && isRevision(value.version) &&
        isIdentifier(value.matchId) &&
        isIdentifier(value.id) && isRevision(value.revision) && isCommandKind(value.kind) &&
        (value.kind !== 'turn' || isAction(value.action));
}

function isOutcome(value: unknown): value is Outcome {
    return isApiJsonObject(value) && (value.winner === 0 || value.winner === 1 || value.winner === 'draw') &&
        isIdentifier(value.reason);
}

function isParticipant(value: unknown): value is TableParticipant {
    return isApiJsonObject(value) && isIdentifier(value.principalId) && isIdentifier(value.sessionId) &&
        isIdentifier(value.generationId);
}

function isAcknowledgement(value: unknown): value is TableAcknowledgement {
    return isApiJsonObject(value) && isIdentifier(value.principalId) && isIdentifier(value.matchId) &&
        isIdentifier(value.id) &&
        isCommandKind(value.kind) && typeof value.accepted === 'boolean' && typeof value.reason === 'string';
}

function isMatch<P extends TurnState>(value: unknown, isPosition: PositionDecoder<P>): value is Match<P> {
    if (
        !isApiJsonObject(value) || !isIdentifier(value.id) || !isRevision(value.revision) ||
        !Array.isArray(value.history) ||
        !value.history.every((entry) => typeof entry === 'string') || !isPosition(value.position, value.history)
    ) {
        return false;
    }
    const boardResult = value.position.result;
    if (value.result === undefined) {
        return boardResult === undefined;
    }
    if (!isOutcome(value.result)) {
        return false;
    }
    if (boardResult) {
        return value.result.winner === boardResult.winner && value.result.reason === boardResult.reason;
    }
    return value.result.reason === resignationReason && value.result.winner !== 'draw';
}

export function isTableSnapshot<P extends TurnState, A>(
    value: unknown,
    rules: TableRules<P, A>,
    isPosition: PositionDecoder<P>
): value is TableSnapshot<P> {
    if (
        !isApiJsonObject(value) || value.game !== rules.id || value.version !== rules.version ||
        !isRevision(value.epoch) || !isRevision(value.serial) || !isMatch(value.match, isPosition)
    ) {
        return false;
    }
    if (
        !Array.isArray(value.seats) || value.seats.length !== 2 ||
        !value.seats.every((seat) => seat === null || isParticipant(seat)) ||
        !Array.isArray(value.votes) || !value.votes.every(isIdentifier) || !Array.isArray(value.acknowledgements) ||
        !value.acknowledgements.every(isAcknowledgement)
    ) {
        return false;
    }
    const [first, second] = value.seats;
    if (first && second && (first.principalId === second.principalId || first.sessionId === second.sessionId)) {
        return false;
    }
    return (value.previousMatchId === null || isIdentifier(value.previousMatchId)) &&
        (value.phase === 'lobby' ||
            (first !== null && second !== null &&
                (value.phase === 'active' && value.match.result === undefined ||
                    value.phase === 'finished' && value.match.result !== undefined)));
}

export function compareSnapshots(
    previous: TableSnapshot<TurnState> | undefined,
    snapshot: TableSnapshot<TurnState>,
    recovering: boolean
): 'accept' | 'stale' | 'lost' | 'sync' {
    if (!previous) {
        return 'accept';
    }
    if (previous.epoch !== snapshot.epoch) {
        return 'lost';
    }
    if (snapshot.serial < previous.serial) {
        return 'stale';
    }
    const sameMatch = snapshot.match.id === previous.match.id;
    if (sameMatch ? snapshot.match.revision < previous.match.revision : !isRematchTransition(previous, snapshot)) {
        return 'stale';
    }
    return snapshot.serial > previous.serial + 1 && !recovering ? 'sync' : 'accept';
}

function isRematchTransition(previous: TableSnapshot<TurnState>, snapshot: TableSnapshot<TurnState>): boolean {
    return previous.phase === 'finished' && snapshot.phase !== 'lobby' &&
        snapshot.previousMatchId === previous.match.id &&
        snapshot.seats[0]?.principalId === previous.seats[1]?.principalId &&
        snapshot.seats[1]?.principalId === previous.seats[0]?.principalId &&
        snapshot.acknowledgements.some((ack) =>
            ack.kind === 'rematch' && ack.accepted && ack.matchId === previous.match.id
        );
}
