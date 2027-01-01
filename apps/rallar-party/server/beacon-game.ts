import type { TemporaryGame, TemporaryGameTurn } from '@shared-server/game/temporary-game.ts';
import type { JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { isApiJsonObject, type ApiJsonObject } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';
import { setRallarGameRematchReady } from '@shared/rallar-game/rematch.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    beaconCountdownMs,
    beaconHeatMs,
    matchesBeaconWord
} from '../beacon-course.ts';
import { beaconCapacity, beaconScope } from '../beacon-protocol.ts';
import { toBeaconPublication, toBeaconView } from './beacon-projection.ts';
import { computeBeaconRoster, resolveBeaconSetup, type BeaconRoster } from './beacon-roster.ts';
import {
    closeBeaconHeat,
    decodeBeaconState,
    type BeaconPlayer,
    type BeaconRace,
    type BeaconState
} from './beacon-state.ts';
import { computeBeaconHeat } from './compute-beacon-heat.ts';

export const beaconGame: TemporaryGame<BeaconState> = {
    binding: { ...beaconScope, namespace: 'rallar-party', storeName: 'beacon-dash' },
    clock: {
        deadline: (state) =>
            !state.matchId || state.closed ? null : {
                groupId: state.roomRef.groupId,
                occurrence: JSON.stringify([state.courtOccurrence, state.matchId, state.position]),
                due: state.closes
            },
        close: (state, snapshot) =>
            state.matchId && !state.closed && resolveBeaconSetup(snapshot.group, state) ? closeBeaconHeat(state) : null
    },
    decode: decodeBeaconState,
    materialize: (action) =>
        isApiJsonObject(action) && action.kind === 'start'
            ? { matchId: crypto.randomUUID(), seed: crypto.randomUUID() }
            : null,
    acceptConcurrent: (action) => isApiJsonObject(action) && (action.kind === 'words' || action.kind === 'ready'),
    compute: computeBeaconTurn,
    view: toBeaconView,
    publication: toBeaconPublication
};

interface BeaconSubmission {
    readonly player: BeaconPlayer | undefined;
    readonly now: number;
}

const controlKeys = ['kind', 'course', 'pack', 'matchId', 'position'];

function computeBeaconTurn(
    turn: TemporaryGameTurn<BeaconState>,
    action: JsonWireValue,
    facts: JsonWireValue
): Either<string, BeaconState> {
    const setup = resolveBeaconSetup(turn.snapshot.group, turn.state);
    if (!setup || !isApiJsonObject(action) || action.course !== setup.course || action.pack !== setup.pack) {
        return Either.ofLeft('This course is unavailable.');
    }
    const roster = computeBeaconRoster(turn, setup);
    const { actor, race, host } = roster;
    if (!actor || action.matchId !== (race?.matchId ?? null) || action.position !== (race?.position ?? 0)) {
        return Either.ofLeft('This seat or heat is unavailable.');
    }
    if (action.kind === 'words' && race) {
        return submitWords(race, { player: actor.player, now: turn.now }, action);
    }
    if (!hasExactKeys(action, controlKeys)) {
        return Either.ofLeft('Invalid race action.');
    }
    if (action.kind === 'ready') {
        return confirmSeat(roster, actor.sessionId);
    }
    if (action.kind === 'start' && roster.canStart) {
        return startRace(roster, turn.now, facts);
    }
    if (
        action.kind === 'advance' && race?.closed && !race.result && (host || setup.destination) &&
        turn.now >= race.closes
    ) {
        const opens = turn.now + beaconCountdownMs;
        const players = race.players.map((player) => ({ ...player, counts: [...player.counts, 0] }));
        return Either.ofRight({
            ...race,
            players,
            position: race.position + 1,
            opens,
            closes: opens + beaconHeatMs,
            closed: false,
            standings: []
        });
    }
    return Either.ofLeft('This race action is unavailable.');
}

function confirmSeat({ race, seats, setup }: BeaconRoster, sessionId: string): Either<string, BeaconState> {
    const labels = seats.map(({ sessionId, alias }) => ({ sessionId, alias }));
    if (!race) {
        const ready = seats.filter((seat) => seat.ready || seat.sessionId === sessionId).map((
            { sessionId, participationKey }
        ) => ({ sessionId, participationKey }));
        return Either.ofRight({ ...setup, matchId: null, ready, labels });
    }
    if (!race.rematch) {
        return Either.ofLeft('No rematch is open.');
    }
    const { participationKey } = seats.find((seat) => seat.sessionId === sessionId)!;
    const assignment = {
        sessionId,
        participationKey,
        ready: true,
        completedGameId: race.matchId,
        settingsKey: race.rematch.preparation.settingsKey
    };
    const updated = setRallarGameRematchReady({
        preparation: race.rematch.preparation,
        assignment,
        participants: seats,
        capacity: beaconCapacity
    });
    return updated.mapBoth((error) => error.message, (preparation) => ({ ...race, rematch: { preparation, labels } }));
}

function startRace({ setup, seats }: BeaconRoster, now: number, facts: JsonWireValue): Either<string, BeaconState> {
    if (
        !isApiJsonObject(facts) || typeof facts.matchId !== 'string' || !facts.matchId ||
        typeof facts.seed !== 'string' || !facts.seed
    ) {
        return Either.ofLeft('Missing race identity.');
    }
    const { destination } = setup;
    const opens = now + beaconCountdownMs;
    return Either.ofRight({
        ...setup,
        matchId: destination?.matchId ?? facts.matchId,
        courtOccurrence: destination?.occurrence ?? null,
        seed: facts.seed,
        started: now,
        opens,
        closes: opens + beaconHeatMs,
        position: 1,
        closed: false,
        players: seats.map(({ sessionId, principalId, alias }) => ({ sessionId, principalId, alias, counts: [0] })),
        standings: [],
        result: null,
        rematch: null
    });
}

function submitWords(
    race: BeaconRace,
    { player, now }: BeaconSubmission,
    action: ApiJsonObject
): Either<string, BeaconState> {
    const { words, index } = action;
    if (
        !hasExactKeys(action, [...controlKeys, 'index', 'words']) || !Array.isArray(words) || words.length < 1 ||
        words.length > 4 ||
        race.closed || now < race.opens || now >= race.closes
    ) {
        return Either.ofLeft('The heat is closed or the batch is invalid.');
    }
    if (!player || index !== player.counts[race.position - 1] || index + words.length > 0xffffffff) {
        return Either.ofLeft('Check the confirmed word count.');
    }
    const targets = computeBeaconHeat(race.course, race.seed, race.position);
    if (
        !words.every((word, offset) =>
            typeof word === 'string' && matchesBeaconWord(race.course, targets[(index + offset) % targets.length], word)
        )
    ) {
        return Either.ofLeft('One or more words do not match.');
    }
    const counts = [...player.counts.slice(0, -1), index + words.length];
    const players = race.players.map((row) => row === player ? { ...row, counts } : row);
    return Either.ofRight({ ...race, players });
}
