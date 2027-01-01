import { createRallarServerValidatedMatchResult } from '@shared-server/game/match-result.ts';
import type { JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { isSameGroupRef, isSameGroupScope } from '@shared/api/api-type-utils.ts';
import {
    requireEpoch,
    requireExactKeys,
    requireOneOf,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { decodeCourtDestination, type CourtDestination } from '@shared/api/room-events/court-destination.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import { decodeRallarParticipantPrincipalId } from '@shared/rallar-game/read-rallar-game-participants.ts';
import {
    createRallarGameRematch,
    isRallarGameRematch,
    type RallarGameParticipant,
    type RallarGameRematch
} from '@shared/rallar-game/rematch.ts';
import { deriveRallarMatchStandings } from '@shared/rallar-match/standings.ts';
import type { RallarServerValidatedMatchResult } from '@shared/rallar-match/types.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';

import {
    beaconCountdownMs,
    beaconCourses,
    beaconHeatCount,
    beaconHeatMs,
    beaconPackVersion,
    computeBeaconPoints,
    type BeaconCourse
} from '../beacon-course.ts';
import {
    beaconAuthority,
    beaconCapacity,
    beaconProtocol,
    beaconScope,
    type BeaconStanding
} from '../beacon-protocol.ts';
import { beaconActivity } from '../public-description.ts';
import { computeBeaconHeat } from './compute-beacon-heat.ts';

export const beaconAliases = ['Alba', 'Dawn', 'Echo', 'Finn', 'Luna', 'Reef'] as const;

export interface BeaconSetup {
    readonly roomRef: GroupRef;
    readonly destination: CourtDestination | null;
    readonly course: BeaconCourse;
    readonly pack: typeof beaconPackVersion;
}

interface BeaconLabel {
    readonly sessionId: string;
    readonly alias: string;
}

interface BeaconLobby extends BeaconSetup {
    readonly matchId: null;
    readonly ready: readonly RallarGameParticipant[];
    readonly labels: readonly BeaconLabel[];
}

export interface BeaconPlayer extends BeaconLabel {
    readonly principalId: string;
    readonly counts: readonly number[];
}

export interface BeaconRace extends BeaconSetup {
    readonly matchId: string;
    readonly courtOccurrence: number | null;
    readonly seed: string;
    readonly started: number;
    readonly position: number;
    readonly opens: number;
    readonly closes: number;
    readonly players: readonly BeaconPlayer[];
    readonly closed: boolean;
    readonly standings: readonly BeaconStanding[];
    readonly result: RallarServerValidatedMatchResult<string> | null;
    readonly rematch: {
        readonly preparation: RallarGameRematch;
        readonly labels: readonly BeaconLabel[];
    } | null;
}

export type BeaconState = BeaconRace | BeaconLobby;

const setupKeys = ['roomRef', 'destination', 'course', 'pack', 'matchId'];
const raceKeys = [
    ...setupKeys,
    'courtOccurrence',
    'seed',
    'started',
    'position',
    'opens',
    'closes',
    'players',
    'closed',
    'standings',
    'result',
    'rematch'
];

export function closeBeaconHeat(race: BeaconRace): BeaconRace {
    const { players, position, course, seed, pack, matchId, roomRef } = race;
    const heats = Array.from({ length: position }, (_, index) => computeBeaconHeat(course, seed, index + 1));
    const rows = players.map(({ sessionId, principalId, counts }) => {
        const scores = counts.map((count, index) => computeBeaconPoints(heats[index], count));
        const points = scores.reduce((total, current) => total + current, 0);
        return {
            participantId: sessionId,
            sessionIds: [sessionId],
            principalId,
            metrics: { points, heatPoints: scores[position - 1] }
        };
    });
    const ranked = deriveRallarMatchStandings({ rows });
    const standings = ranked.map(({ participantId, rank, metrics }) => ({
        alias: players.find((player) => player.sessionId === participantId)!.alias,
        rank,
        points: metrics.points,
        heatPoints: metrics.heatPoints
    }));
    const closed = { ...race, closed: true, standings };
    if (position < beaconHeatCount) {
        return closed;
    }
    const summary = JSON.stringify([beaconProtocol, course, pack]);
    const result = createRallarServerValidatedMatchResult({
        authority: { kind: 'server', id: beaconAuthority, epoch: 1 },
        protocol: beaconProtocol,
        matchId,
        resultId: matchId,
        roomRef,
        startedAtEpochMs: race.started,
        finishedAtEpochMs: race.closes,
        summary,
        standings: ranked
    });
    if (race.destination) {
        return { ...closed, result };
    }
    const rematch = createRallarGameRematch({
        completedGameId: matchId,
        settingsKey: summary,
        participantSessionIds: players.map((player) => player.sessionId),
        capacity: beaconCapacity
    });
    if (!rematch.right) {
        throw new TypeError('Invalid Beacon Dash rematch roster');
    }
    const labels = players.map(({ sessionId, alias }) => ({ sessionId, alias }));
    return { ...closed, result, rematch: { preparation: rematch.right, labels } };
}

export function decodeBeaconState(raw: JsonWireValue, expectedRoom: GroupRef): BeaconState {
    const value = requireRecord(raw, 'Beacon Dash');
    const roomRef = decodeExactGroupRef(value.roomRef, 'Room');
    const course = requireOneOf(value.course, beaconCourses, 'Course');
    const destination = value.destination === null ? null : decodeCourtDestination(value.destination);
    if (
        !isSameGroupScope(roomRef, beaconScope) || !isSameGroupRef(roomRef, expectedRoom) ||
        destination && (!isSameGroupRef(destination.room, roomRef) || destination.activity !== beaconActivity(course))
    ) {
        throw new TypeError('Invalid Beacon Dash room');
    }
    if (value.pack !== beaconPackVersion) {
        throw new TypeError('Unsupported Beacon Dash pack');
    }
    const setup: BeaconSetup = { roomRef, destination, course, pack: beaconPackVersion };
    if (value.matchId === null) {
        requireExactKeys(value, [...setupKeys, 'ready', 'labels'], 'Keyboard check');
        if (!Array.isArray(value.ready) || value.ready.length > beaconCapacity) {
            throw new TypeError('Invalid ready list');
        }
        const ready = value.ready.map((row) => decodeReadyPlayer(row, roomRef));
        const labels = decodeLabels(value.labels);
        if (
            new Set(ready.map((player) => player.sessionId)).size !== ready.length ||
            ready.some((player) => !labels.some((label) => label.sessionId === player.sessionId))
        ) {
            throw new TypeError('Invalid ready player');
        }
        return { ...setup, matchId: null, ready, labels };
    }
    return decodeRace(value, setup);
}

function decodeReadyPlayer(raw: JsonWireValue, roomRef: GroupRef): RallarGameParticipant {
    const player = requireRecord(raw, 'Ready player');
    requireExactKeys(player, ['sessionId', 'participationKey'], 'Ready player');
    const { sessionId, participationKey } = player;
    requireString(sessionId, 'Session');
    requireString(participationKey, 'Membership');
    const participant = { sessionId, participationKey };
    decodeRallarParticipantPrincipalId(participant, roomRef);
    return participant;
}

function decodeRace(value: ReturnType<typeof requireRecord>, setup: BeaconSetup): BeaconRace {
    requireExactKeys(value, raceKeys, 'Race');
    const { matchId, seed, started, position, opens, closes, closed } = value;
    requireString(matchId, 'Match');
    requireString(seed, 'Seed');
    requireEpoch(started, 'Start');
    requirePositiveInteger(position, 'Heat');
    requireEpoch(opens, 'Opening');
    requireEpoch(closes, 'Cutoff');
    const courtOccurrence = setup.destination?.occurrence ?? null;
    const earliest = started + beaconCountdownMs + (position - 1) * (beaconCountdownMs + beaconHeatMs);
    if (
        value.courtOccurrence !== courtOccurrence || (setup.destination && setup.destination.matchId !== matchId) ||
        position > beaconHeatCount || typeof closed !== 'boolean' || opens < earliest ||
        (position === 1 && opens !== earliest) ||
        closes !== opens + beaconHeatMs
    ) {
        throw new TypeError('Invalid Beacon Dash timing or assignment');
    }
    const players = decodePlayers(value.players, position);
    const race: BeaconRace = {
        ...setup,
        matchId,
        courtOccurrence,
        seed,
        started,
        position,
        opens,
        closes,
        players,
        closed,
        standings: [],
        result: null,
        rematch: null
    };
    const expected = closed ? closeBeaconHeat(race) : race;
    if (!jsonEquals(value.standings, expected.standings) || !jsonEquals(value.result, expected.result)) {
        throw new TypeError('Invalid Beacon Dash score');
    }
    return decodeRematch(value.rematch, expected);
}

function decodeRematch(raw: unknown, expected: BeaconRace): BeaconRace {
    if (raw === null && !expected.rematch) {
        return expected;
    }
    const rematch = requireRecord(raw, 'Rematch');
    requireExactKeys(rematch, ['preparation', 'labels'], 'Rematch');
    const { preparation } = rematch;
    if (
        !expected.rematch || !isRallarGameRematch(preparation, beaconCapacity) ||
        preparation.settingsKey !== expected.rematch.preparation.settingsKey ||
        preparation.completedGameId !== expected.matchId
    ) {
        throw new TypeError('Invalid Beacon Dash rematch');
    }
    for (const player of preparation.players) {
        if (player.ready) {
            decodeRallarParticipantPrincipalId(player, expected.roomRef);
        }
    }
    return { ...expected, rematch: { preparation, labels: decodeLabels(rematch.labels) } };
}

function decodeLabels(raw: unknown): readonly BeaconLabel[] {
    if (!Array.isArray(raw) || !raw.length || raw.length > beaconCapacity) {
        throw new TypeError('Invalid Beacon Dash seat labels');
    }
    const labels = raw.map((row) => {
        const label = requireRecord(row, 'Seat label');
        requireExactKeys(label, ['sessionId', 'alias'], 'Seat label');
        const { sessionId } = label;
        requireString(sessionId, 'Session');
        return { sessionId, alias: requireOneOf(label.alias, beaconAliases, 'Alias') };
    });
    assertUniqueLabels(labels);
    return labels;
}

function assertUniqueLabels(labels: readonly BeaconLabel[]) {
    if (
        labels.some((row, index) => index > 0 && row.sessionId <= labels[index - 1].sessionId) ||
        new Set(labels.map((row) => row.alias)).size !== labels.length
    ) {
        throw new TypeError('Invalid Beacon Dash seat order or name');
    }
}

function decodePlayers(raw: unknown, position: number): readonly BeaconPlayer[] {
    if (!Array.isArray(raw) || raw.length < 2 || raw.length > beaconCapacity) {
        throw new TypeError('Invalid Beacon Dash player count');
    }
    const players = raw.map((value) => {
        const player = requireRecord(value, 'Player');
        requireExactKeys(player, ['sessionId', 'principalId', 'alias', 'counts'], 'Player');
        const { sessionId, principalId, counts } = player;
        const alias = requireOneOf(player.alias, beaconAliases, 'Alias');
        requireString(sessionId, 'Session');
        requireString(principalId, 'Player');
        if (
            !Array.isArray(counts) || counts.length !== position ||
            !counts.every((count) => Number.isSafeInteger(count) && count >= 0 && count <= 0xffffffff)
        ) {
            throw new TypeError('Invalid Beacon Dash progress');
        }
        return { sessionId, principalId, alias, counts };
    });
    assertUniqueLabels(players);
    if (new Set(players.map((player) => player.principalId)).size !== players.length) {
        throw new TypeError('Invalid Beacon Dash roster');
    }
    return players;
}
