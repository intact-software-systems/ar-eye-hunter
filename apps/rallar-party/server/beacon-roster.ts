import type { TemporaryGameTurn } from '@shared-server/game/temporary-game.ts';
import { isSameGroupRef, isSameGroupScope } from '@shared/api/api-type-utils.ts';
import type { Group } from '@shared/api/group-types.ts';
import { evaluateRallarGameRematchStart } from '@shared/rallar-game/rematch.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';

import { beaconCourses, beaconPackVersion } from '../beacon-course.ts';
import {
    beaconCapacity,
    beaconRoomName,
    beaconScope
} from '../beacon-protocol.ts';
import { beaconActivity } from '../public-description.ts';
import {
    type BeaconRace,
    type BeaconSetup,
    type BeaconState
} from './beacon-state.ts';
import { computeBeaconSeats, type BeaconSeat } from './compute-beacon-seats.ts';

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
    const seats = computeBeaconSeats(turn, setup);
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
