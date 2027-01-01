import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';

import {
    beaconHeatCount,
    beaconHeatMs,
    isBeaconCourse,
    type BeaconCourse,
    type BeaconWord
} from './beacon-course.ts';
import { beaconDescription } from './public-description.ts';

export const beaconScope = { applicationId: 'rallar-party-beacon', workspaceId: 'default' };
export const beaconProtocol = 'beacon-dash-v1';
export const beaconAuthority = 'beacon-dash';
export const beaconCapacity = beaconDescription.capacity;

export interface BeaconStanding {
    readonly alias: string;
    readonly points: number;
    readonly heatPoints: number;
    readonly rank: number;
}

interface BeaconOccurrence {
    readonly matchId: string;
    readonly position: number;
}

export interface BeaconRound extends BeaconOccurrence {
    readonly opens: number;
    readonly closes: number;
    readonly closed: boolean;
    readonly final: boolean;
    readonly standings: readonly BeaconStanding[];
    readonly progress: readonly { readonly alias: string; readonly count: number; }[];
    readonly words: readonly BeaconWord[];
    readonly confirmed: number;
}

export interface BeaconView {
    readonly course: BeaconCourse;
    readonly court: boolean;
    readonly host: boolean;
    readonly roster: readonly { readonly alias: string; readonly ready: boolean; }[];
    readonly alias: string | null;
    readonly ready: boolean;
    readonly canStart: boolean;
    readonly waiting: boolean;
    readonly spectator: boolean;
    readonly round: BeaconRound | null;
    readonly invitation: BeaconOccurrence | null;
}

export interface PublicBeaconView {
    readonly course: BeaconCourse;
    readonly position: number;
    readonly closed: boolean;
    readonly opens: number;
    readonly closes: number;
    readonly target: string;
    readonly completed: number;
}

export function beaconRoomName(course: BeaconCourse) {
    return 'Beacon Dash · ' + course;
}

export function isPublicBeaconView(value: unknown): value is PublicBeaconView {
    return isApiJsonObject(value) &&
        hasExactKeys(value, ['course', 'position', 'closed', 'opens', 'closes', 'target', 'completed']) &&
        typeof value.course === 'string' && isBeaconCourse(value.course) && validHeat(value) &&
        typeof value.target === 'string' && (!value.closed || !value.target) && isCount(value.completed);
}

export function decodeBeaconView(value: ApiJsonValue): BeaconView {
    if (
        !isApiJsonObject(value) ||
        !hasExactKeys(value, [
            'course',
            'court',
            'host',
            'roster',
            'alias',
            'ready',
            'canStart',
            'waiting',
            'spectator',
            'round',
            'invitation'
        ]) ||
        typeof value.course !== 'string' || !isBeaconCourse(value.course) ||
        typeof value.court !== 'boolean' || typeof value.host !== 'boolean' || typeof value.ready !== 'boolean' ||
        typeof value.canStart !== 'boolean' || typeof value.waiting !== 'boolean' ||
        typeof value.spectator !== 'boolean' ||
        (value.alias !== null && typeof value.alias !== 'string') ||
        !Array.isArray(value.roster) || value.roster.length > beaconCapacity ||
        !value.roster.every((row) =>
            isApiJsonObject(row) && hasExactKeys(row, ['alias', 'ready']) && typeof row.alias === 'string' &&
            typeof row.ready === 'boolean'
        )
    ) {
        throw new TypeError('Invalid Beacon Dash lobby');
    }
    const { invitation, round, waiting, spectator, court } = value;
    if (
        (round !== null && (waiting || !validRound(round, spectator))) ||
        (spectator &&
            (court || value.host || value.ready || value.canStart || waiting || value.alias !== null ||
                value.roster.length)) ||
        (invitation !== null &&
            (court || !waiting || !isApiJsonObject(invitation) || !hasExactKeys(invitation, ['position', 'matchId']) ||
                invitation.position !== beaconHeatCount || typeof invitation.matchId !== 'string' ||
                !invitation.matchId))
    ) {
        throw new TypeError('Invalid Beacon Dash race');
    }
    return value as typeof value & BeaconView;
}

export function receivedBeaconAction(view: BeaconView, action: object) {
    if (!('kind' in action) || !('matchId' in action) || !('position' in action)) {
        return false;
    }
    const current = view.round ?? view.invitation;
    if ((current?.matchId ?? null) !== action.matchId || (current?.position ?? 0) !== action.position) {
        return true;
    }
    if (action.kind === 'ready') {
        return view.ready;
    }
    return action.kind === 'words' && !!view.round &&
        (view.round.closed || 'index' in action && typeof action.index === 'number' && 'words' in action &&
                Array.isArray(action.words) && view.round.confirmed >= action.index + action.words.length);
}

function isCount(value: ApiJsonValue): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validHeat(value: ApiJsonValue) {
    return isApiJsonObject(value) && isCount(value.position) && value.position > 0 &&
        value.position <= beaconHeatCount &&
        isCount(value.opens) && isCount(value.closes) && value.closes === value.opens + beaconHeatMs &&
        typeof value.closed === 'boolean';
}

function validRound(round: ApiJsonValue, spectator: boolean) {
    if (
        !isApiJsonObject(round) || !validHeat(round) ||
        !hasExactKeys(round, [
            'matchId',
            'position',
            'opens',
            'closes',
            'closed',
            'final',
            'standings',
            'progress',
            'words',
            'confirmed'
        ]) ||
        typeof round.matchId !== 'string' || (round.matchId === '') !== spectator || !isCount(round.confirmed) ||
        round.final !== (round.closed && round.position === beaconHeatCount) || !Array.isArray(round.words) ||
        (spectator && (round.confirmed !== 0 || round.words.length > 0))
    ) {
        return false;
    }
    return Array.isArray(round.standings) &&
        round.standings.every((row) =>
            isApiJsonObject(row) && hasExactKeys(row, ['alias', 'points', 'rank', 'heatPoints']) &&
            typeof row.alias === 'string' &&
            isCount(row.rank) && row.rank > 0 && isCount(row.points) && isCount(row.heatPoints)
        ) && Array.isArray(round.progress) &&
        round.progress.every((row) =>
            isApiJsonObject(row) && hasExactKeys(row, ['alias', 'count']) && typeof row.alias === 'string' &&
            isCount(row.count)
        ) &&
        round.words.every((word) =>
            isApiJsonObject(word) && hasExactKeys(word, ['display', 'reading', 'target', 'points', 'accepted']) &&
            typeof word.display === 'string' && typeof word.reading === 'string' && typeof word.target === 'string' &&
            isCount(word.points) && Array.isArray(word.accepted) && word.accepted.includes(word.target) &&
            word.accepted.every((text) => typeof text === 'string')
        );
}
