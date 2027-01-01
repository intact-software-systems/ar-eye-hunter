import type { TemporaryGameProjection, TemporaryGameTurn } from '@shared-server/game/temporary-game.ts';
import { readActiveGroupSessionRole } from '@shared/api/group-spectating.ts';

import type {
    BeaconRound,
    BeaconView,
    PublicBeaconView
} from '../beacon-protocol.ts';
import { computeBeaconRoster, resolveBeaconSetup } from './beacon-roster.ts';
import type {
    BeaconPlayer,
    BeaconRace,
    BeaconState
} from './beacon-state.ts';
import { computeBeaconHeat } from './compute-beacon-heat.ts';

export function toBeaconPublication(
    { state, snapshot, now }: TemporaryGameTurn<BeaconState>
): TemporaryGameProjection | null {
    if (!state?.matchId || state.result || state.destination || !resolveBeaconSetup(snapshot.group, state)) {
        return null;
    }
    const { course, position, opens, closes, closed } = state;
    const counts = state.players.map((player) => player.counts[position - 1]);
    const words = now >= opens && now < closes && !closed ? computeBeaconHeat(course, state.seed, position) : [];
    const view: PublicBeaconView = {
        course,
        position,
        opens,
        closes,
        closed,
        target: words.length ? words[Math.max(...counts) % words.length].display : '',
        completed: counts.reduce((total, count) => total + count, 0)
    };
    return {
        matchId: state.matchId,
        started: state.started,
        sessionIds: state.players.map((player) => player.sessionId),
        view
    };
}

export function toBeaconView(turn: TemporaryGameTurn<BeaconState>): BeaconView {
    const { snapshot, state, sessionId, now } = turn;
    const setup = resolveBeaconSetup(snapshot.group, state);
    if (!setup) {
        throw new TypeError('Beacon Dash assignment unavailable');
    }
    const { course, destination } = setup;
    const court = !!destination;
    const spectator = !court && readActiveGroupSessionRole(snapshot, sessionId, now) === 'spectator';
    const { actor, host, race, canStart, seats } = computeBeaconRoster(turn, setup);
    const player = actor?.player;
    const waiting = !spectator && (!actor || !!race && !player);
    const invitation = waiting && actor && race?.rematch ? { matchId: race.matchId, position: race.position } : null;
    const roster = spectator || waiting && !invitation
        ? []
        : race && !race.result
        ? race.players.map(({ alias }) => ({ alias, ready: false }))
        : seats.map(({ alias, ready }) => ({ alias, ready }));
    const round = spectator && state?.matchId
        ? toRound(state, now, undefined)
        : player && race
        ? toRound(race, now, player)
        : null;
    return {
        course,
        court,
        host,
        roster,
        alias: waiting ? null : player?.alias ?? actor?.alias ?? null,
        ready: actor?.ready ?? false,
        canStart,
        waiting,
        spectator,
        round,
        invitation
    };
}

function toRound(race: BeaconRace, now: number, player: BeaconPlayer | undefined): BeaconRound {
    const { position, opens, closes, closed, standings } = race;
    const words = player && !closed && now >= opens && now < closes
        ? computeBeaconHeat(race.course, race.seed, position)
        : [];
    return {
        matchId: player ? race.matchId : '',
        position,
        opens,
        closes,
        closed,
        standings,
        words,
        final: !!race.result,
        confirmed: player?.counts[position - 1] ?? 0,
        progress: race.players.map((row) => ({ alias: row.alias, count: row.counts[position - 1] }))
    };
}
