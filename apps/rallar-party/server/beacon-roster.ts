import type { TemporaryGameTurn } from '@shared-server/game/temporary-game.ts';
import { isSameGroupRef, isSameGroupScope } from '@shared/api/api-type-utils.ts';
import type { Group } from '@shared/api/group-types.ts';
import { readRallarGameParticipants } from '@shared/rallar-game/read-rallar-game-participants.ts';
import { evaluateRallarGameRematchStart, type RallarGameParticipant } from '@shared/rallar-game/rematch.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';

import { beaconCourses, beaconPackVersion } from '../beacon-course.ts';
import {
    beaconCapacity,
    beaconRoomName,
    beaconScope
} from '../beacon-protocol.ts';
import { beaconActivity } from '../public-description.ts';
import {
    beaconAliases,
    type BeaconPlayer,
    type BeaconRace,
    type BeaconSetup,
    type BeaconState
} from './beacon-state.ts';

interface BeaconSeat extends RallarGameParticipant {
    readonly principalId: string;
    readonly alias: string;
    readonly ready: boolean;
    readonly player: BeaconPlayer | undefined;
}

export interface BeaconRoster {
    readonly setup: BeaconSetup;
    readonly seats: readonly BeaconSeat[];
    readonly actor: BeaconSeat | undefined;
    readonly host: boolean;
    readonly race: BeaconRace | null;
    readonly canStart: boolean;
}

export function resolveBeaconSetup(group: Group, state: BeaconState | null): BeaconSetup | undefined {
    const destination = group.eventRoom?.destination ?? null;
    if (
        !isSameGroupScope(group, beaconScope) || group.eventRoom && (
                !destination || !isSameGroupRef(destination.room, group) ||
                group.eventRoom.lobbyGroupId !== destination.lobby.groupId
            )
    ) {
        return undefined;
    }
    const course = beaconCourses.find((candidate) =>
        destination
            ? destination.activity === beaconActivity(candidate)
            : group.displayName === beaconRoomName(candidate)
    );
    if (
        !course ||
        state &&
            (!isSameGroupRef(state.roomRef, group) || !jsonEquals(state.destination, destination) ||
                state.course !== course)
    ) {
        return undefined;
    }
    return { roomRef: { ...beaconScope, groupId: group.groupId }, destination, course, pack: beaconPackVersion };
}

export function computeBeaconRoster(turn: TemporaryGameTurn<BeaconState>, setup: BeaconSetup): BeaconRoster {
    const { snapshot, state, sessionId } = turn;
    const { group } = snapshot;
    const started = state?.matchId ? state : null;
    const seats = computeSeats(turn, setup);
    const actor = seats.find((seat) => seat.sessionId === sessionId);
    const playing = seats.filter((seat) => seat.player);
    const race = started?.closed && !setup.destination && !playing.length ? null : started;
    const deciders = race && !race.result ? playing : seats;
    const host = !!actor && !setup.destination && deciders.includes(actor) &&
        (actor.principalId === group.ownerPrincipalId ||
            !deciders.some((seat) => seat.principalId === group.ownerPrincipalId));
    const roster = { setup, seats, actor, host, race };
    if (!actor || seats.length < 2 || seats.length > beaconCapacity || !seats.every((seat) => seat.ready)) {
        return { ...roster, canStart: false };
    }
    if (setup.destination) {
        return { ...roster, canStart: !race };
    }
    if (!host || !race?.rematch) {
        return { ...roster, canStart: host && !race };
    }
    const eligible = evaluateRallarGameRematchStart(race.rematch.preparation, {
        completedGameId: race.matchId,
        settingsKey: race.rematch.preparation.settingsKey,
        actorSessionId: sessionId,
        leaderSessionId: sessionId,
        participants: seats
    }).right;
    return { ...roster, canStart: !!eligible && eligible.length === seats.length };
}

function computeSeats(turn: TemporaryGameTurn<BeaconState>, setup: BeaconSetup): readonly BeaconSeat[] {
    const { snapshot, state, now } = turn;
    const participants = readRallarGameParticipants(snapshot, now).toSorted((a, b) =>
        a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0
    );
    const seen = new Set<string>();
    const seats: Omit<BeaconSeat, 'alias'>[] = [];
    for (const participant of participants) {
        const { sessionId, participationKey } = participant;
        const principalId = snapshot.activeSessions.find((session) => session.sessionId === sessionId)?.principalId;
        if (
            !principalId || seen.has(principalId) ||
            setup.destination && principalId === snapshot.group.ownerPrincipalId
        ) {
            continue;
        }
        const player = state?.matchId
            ? state.players.find((player) => player.sessionId === sessionId && player.principalId === principalId)
            : undefined;
        if (state?.matchId && setup.destination && !player) {
            continue;
        }
        const ready = state?.matchId === null
            ? state.ready.some((row) => row.sessionId === sessionId && row.participationKey === participationKey)
            : !!state?.rematch?.preparation.players.some((row) =>
                row.sessionId === sessionId && row.ready && row.participationKey === participationKey
            );
        seen.add(principalId);
        seats.push({ ...participant, principalId, ready, player });
    }
    return assignLabels(seats, turn);
}

function assignLabels(
    seats: readonly Omit<BeaconSeat, 'alias'>[],
    { state, snapshot }: TemporaryGameTurn<BeaconState>
): readonly BeaconSeat[] {
    const saved = state?.matchId === null ? state.labels : state?.rematch?.labels ?? [];
    const labels = new Map<string, string>();
    // Returning racers keep their result labels. Then reserve confirmed lobby seats before assigning newcomers.
    for (const seat of seats) {
        if (seat.player) {
            labels.set(seat.sessionId, seat.player.alias);
        }
    }
    const taken = new Set(labels.values());
    for (const { sessionId, alias } of saved) {
        if (!labels.has(sessionId) && !taken.has(alias) && seats.some((seat) => seat.sessionId === sessionId)) {
            labels.set(sessionId, alias);
            taken.add(alias);
        }
    }
    // Keep disconnected players' names free when there is room for them to return.
    const reserved = new Set((state?.matchId ? state.players : saved).map((row) => row.alias));
    const available = beaconAliases.filter((alias) => !taken.has(alias))
        .sort((a, b) => Number(reserved.has(a)) - Number(reserved.has(b)));
    const joined = new Map(snapshot.members.map((member) => [
        member.principalId,
        member.principalId === snapshot.group.ownerPrincipalId ? -1 : member.joined?.atEpochMs ?? 0
    ]));
    const newcomers = seats.filter((seat) => !labels.has(seat.sessionId))
        .sort((a, b) => joined.get(a.principalId)! - joined.get(b.principalId)!);
    for (const seat of newcomers) {
        const alias = available.shift();
        if (!alias) {
            throw new TypeError('Too many Beacon Dash players');
        }
        labels.set(seat.sessionId, alias);
    }
    return seats.map((seat) => ({ ...seat, alias: labels.get(seat.sessionId)! }));
}
