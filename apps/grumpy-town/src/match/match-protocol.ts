import Ajv from 'ajv';

import type { RallarDirectorStatus } from '@shared-web/browser/director/rallar-director-facade.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { validateJsonMessageSize } from '@shared/api/json-message-validation.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { PracticeCloud } from '../practice-rules.ts';
import type { TownMatchIdentity } from './town-match.ts';

export const TOWN_MATCH_PROTOCOL = 'grumpy-town.match.v1';
export const TOWN_MATCH_BUILD = 'grumpy-town-v8';
export const TOWN_MATCH_CHANNEL = {
    topicId: 'room.fast.grumpy-town.match',
    typeId: 'grumpy-town.match.frame',
    purpose: 'notification',
    access: 'members'
} as const;
export const TOWN_MATCH_BUILD_MISMATCH =
    'Players are using different game versions. Reload Grumpy Town on every device to play together.';
export const TOWN_MATCH_OTHER_MATCH = 'The message does not belong to the current match.';
export interface TownMatchPose {
    readonly id: string;
    readonly x: number;
    readonly z: number;
    readonly vx: number;
    readonly vz: number;
    readonly elapsed: number;
    readonly facingX: number;
    readonly facingZ: number;
    readonly dashTime: number;
    readonly cooldown: number;
    readonly consumedDash: number;
    readonly pranks: number;
    readonly clouds: readonly PracticeCloud[];
}
export type TownMatchAction =
    | { readonly kind: 'poses'; readonly tick: number; readonly players: readonly TownMatchPose[]; }
    | { readonly kind: 'controls'; readonly x: number; readonly z: number; readonly dash: number; }
    | { readonly kind: 'ready'; readonly ready: boolean; readonly displayName: string; }
    | { readonly kind: 'extend'; readonly expectedDurationTicks: number; }
    | { readonly kind: 'start'; }
    | { readonly kind: 'rematch'; readonly nextMatchId: string; }
    | { readonly kind: 'proposal'; readonly digest: string; readonly snapshot: string; }
    | { readonly kind: 'ack' | 'commit'; readonly digest: string; readonly proposalSequence: number; }
    | {
        readonly kind: 'recover';
        readonly digest: string;
        readonly proposalSequence: number;
        readonly checkpointEpoch: number;
        readonly committed: boolean;
    }
    | {
        readonly kind: 'show';
        readonly digest: string;
        readonly snapshot: string;
        readonly proposalSequence: number;
        readonly checkpointEpoch: number;
    };
export interface TownMatchFrame {
    readonly protocol: typeof TOWN_MATCH_PROTOCOL;
    readonly build: string;
    readonly roomRef: GroupRef;
    readonly epoch: number;
    readonly matchId: string;
    readonly sequence: number;
    readonly action: TownMatchAction;
}
export interface TownMatchReception {
    readonly roomRef: GroupRef;
    readonly targetRoomRef: GroupRef | undefined;
    readonly director: RallarDirectorStatus;
    readonly members: readonly TownMatchIdentity[];
    readonly senderId: string;
    readonly matchId: string | undefined;
}

const identity = { type: 'string', minLength: 1, maxLength: 128 };
const sequence = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const digest = { type: 'string', pattern: '^[a-f0-9]{64}$' };
const matchesFrame = new Ajv({ strict: true }).compile<TownMatchFrame>({
    type: 'object',
    additionalProperties: false,
    required: ['protocol', 'build', 'roomRef', 'epoch', 'matchId', 'sequence', 'action'],
    properties: {
        protocol: { const: TOWN_MATCH_PROTOCOL },
        build: { type: 'string', pattern: '^grumpy-town-v[1-9][0-9]*$', maxLength: 32 },
        roomRef: {
            type: 'object',
            additionalProperties: false,
            required: ['applicationId', 'workspaceId', 'groupId'],
            properties: { applicationId: identity, workspaceId: identity, groupId: identity }
        },
        epoch: sequence,
        matchId: identity,
        sequence,
        action: {
            oneOf: [
                {
                    type: 'object',
                    additionalProperties: false,
                    required: ['kind', 'tick', 'players'],
                    properties: {
                        kind: { const: 'poses' },
                        tick: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
                        players: {
                            type: 'array',
                            minItems: 1,
                            maxItems: 4,
                            items: {
                                type: 'object',
                                additionalProperties: false,
                                required: [
                                    'id',
                                    'x',
                                    'z',
                                    'vx',
                                    'vz',
                                    'elapsed',
                                    'facingX',
                                    'facingZ',
                                    'dashTime',
                                    'cooldown',
                                    'consumedDash',
                                    'pranks',
                                    'clouds'
                                ],
                                properties: {
                                    id: identity,
                                    x: { type: 'number', minimum: -24, maximum: 24 },
                                    z: { type: 'number', minimum: -24, maximum: 24 },
                                    vx: { type: 'number', minimum: -50, maximum: 50 },
                                    vz: { type: 'number', minimum: -50, maximum: 50 },
                                    elapsed: { type: 'number', minimum: 0, maximum: 1000 },
                                    facingX: { type: 'number', minimum: -1, maximum: 1 },
                                    facingZ: { type: 'number', minimum: -1, maximum: 1 },
                                    dashTime: { type: 'number', minimum: 0, maximum: 1 },
                                    cooldown: { type: 'number', minimum: 0, maximum: 3 },
                                    consumedDash: { type: 'integer', minimum: 0, maximum: 1000000 },
                                    pranks: { type: 'integer', minimum: 0, maximum: 1000000 },
                                    clouds: {
                                        type: 'array',
                                        maxItems: 8,
                                        items: {
                                            type: 'object',
                                            additionalProperties: false,
                                            required: ['id', 'x', 'z', 'age'],
                                            properties: {
                                                id: { type: 'integer', minimum: 0, maximum: 1000000 },
                                                x: { type: 'number', minimum: -24, maximum: 24 },
                                                z: { type: 'number', minimum: -24, maximum: 24 },
                                                age: { type: 'number', minimum: 0, maximum: 2.4 }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                },
                {
                    type: 'object',
                    additionalProperties: false,
                    required: ['kind', 'x', 'z', 'dash'],
                    properties: {
                        kind: { const: 'controls' },
                        x: { type: 'number', minimum: -1, maximum: 1 },
                        z: { type: 'number', minimum: -1, maximum: 1 },
                        dash: { type: 'integer', minimum: 0, maximum: 1_000_000 }
                    }
                },
                {
                    type: 'object',
                    additionalProperties: false,
                    required: ['kind', 'ready', 'displayName'],
                    properties: { kind: { const: 'ready' }, ready: { type: 'boolean' }, displayName: identity }
                },
                {
                    type: 'object',
                    additionalProperties: false,
                    required: ['kind'],
                    properties: { kind: { const: 'start' } }
                },
                {
                    type: 'object',
                    additionalProperties: false,
                    required: ['kind', 'expectedDurationTicks'],
                    properties: {
                        kind: { const: 'extend' },
                        expectedDurationTicks: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER }
                    }
                },
                {
                    type: 'object',
                    additionalProperties: false,
                    required: ['kind', 'nextMatchId'],
                    properties: { kind: { const: 'rematch' }, nextMatchId: identity }
                },
                {
                    type: 'object',
                    additionalProperties: false,
                    required: ['kind', 'digest', 'snapshot'],
                    properties: {
                        kind: { const: 'proposal' },
                        digest,
                        snapshot: { type: 'string', maxLength: 196_608 }
                    }
                },
                {
                    type: 'object',
                    additionalProperties: false,
                    required: ['kind', 'digest', 'proposalSequence'],
                    properties: { kind: { enum: ['ack', 'commit'] }, digest, proposalSequence: sequence }
                },
                {
                    type: 'object',
                    additionalProperties: false,
                    required: ['kind', 'digest', 'proposalSequence', 'checkpointEpoch', 'committed'],
                    properties: {
                        kind: { const: 'recover' },
                        digest,
                        proposalSequence: sequence,
                        checkpointEpoch: sequence,
                        committed: { type: 'boolean' }
                    }
                },
                {
                    type: 'object',
                    additionalProperties: false,
                    required: ['kind', 'digest', 'snapshot', 'proposalSequence', 'checkpointEpoch'],
                    properties: {
                        kind: { const: 'show' },
                        digest,
                        snapshot: { type: 'string', maxLength: 196_608 },
                        // The host numbers on from here, so it needs room above it.
                        proposalSequence: { ...sequence, maximum: Math.floor(Number.MAX_SAFE_INTEGER / 2) },
                        checkpointEpoch: sequence
                    }
                }
            ]
        }
    }
});

export function decodeTownMatchFrame(serialized: unknown): Either<readonly string[], TownMatchFrame> {
    if (typeof serialized !== 'string' || validateJsonMessageSize(serialized, 262_144).left) {
        return Either.ofLeft(['The match message is not bounded wire text.']);
    }
    let value: ApiJsonValue;
    try {
        value = JSON.parse(serialized);
    }
    catch {
        return Either.ofLeft(['The match message is not JSON.']);
    }
    return matchesFrame(value)
        ? Either.ofRight(value)
        : Either.ofLeft(['The match message is invalid.']);
}

export function validateTownMatchFrame(frame: TownMatchFrame, reception: TownMatchReception): readonly string[] {
    const { director, senderId, roomRef, targetRoomRef } = reception;
    const issues: string[] = [];
    if (!targetRoomRef || !isSameGroupRef(roomRef, targetRoomRef) || !isSameGroupRef(roomRef, frame.roomRef)) {
        issues.push('The message does not target this complete room scope.');
    }
    if (
        !director.isFresh || !director.active || !director.roomRef || !isSameGroupRef(roomRef, director.roomRef) ||
        !director.appointment || director.appointment.epoch !== frame.epoch
    ) {
        issues.push('The server appointment is unavailable, stale or belongs to another epoch.');
    }
    if (!reception.members.some((member) => member.sessionId === senderId)) {
        issues.push('The authenticated sender is not a current player session.');
    }
    const directorOnly = ['proposal', 'commit', 'start', 'extend', 'rematch', 'poses'].includes(frame.action.kind);
    if (directorOnly && senderId !== director.appointment?.sessionId) {
        issues.push('Only the appointed session may send this match action.');
    }
    // A shown state may belong to a match that this director missed.
    const matches = frame.action.kind === 'show' ||
        (reception.matchId === undefined ? frame.action.kind === 'proposal' : frame.matchId === reception.matchId);
    if (!matches) {
        issues.push(TOWN_MATCH_OTHER_MATCH);
    }
    if (issues.length === 0 && frame.build !== TOWN_MATCH_BUILD) {
        issues.push(TOWN_MATCH_BUILD_MISMATCH);
    }
    return issues;
}
