import type { Group } from '@shared/api/group-types.ts';

import type { JsonWireValue } from '../../protocol/json-wire-identity.ts';

const RALLAR_GROUP_JOIN_CODE_METADATA_KEY = 'rallarJoinCode';

/** The length of a stored room code: what the server generates, and the least a custom code may have. */
export const GROUP_JOIN_CODE_LENGTH = 12;

/** The letters and digits a stored code keeps; a room's verifier is made from these alone. */
export function toNormalizedJoinCode(joinCode: string): string {
    return joinCode
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/gu, '')
        .slice(0, GROUP_JOIN_CODE_LENGTH);
}

/** Measured on the letters and digits the stored code keeps; its absence or type is the field rule's issue. */
export function validateCustomJoinCode(joinCode: JsonWireValue | undefined): readonly TypeError[] {
    if (
        typeof joinCode !== 'string' || joinCode.length === 0 ||
        toNormalizedJoinCode(joinCode).length === GROUP_JOIN_CODE_LENGTH
    ) {
        return [];
    }
    return [
        new TypeError(
            `Group rotateGroupJoinCode joinCode must have at least ${GROUP_JOIN_CODE_LENGTH} letters A-Z or digits`
        )
    ];
}

export function readJoinCode(metadata: Group['metadata']): JoinCodeMetadata | undefined {
    const value = metadata[RALLAR_GROUP_JOIN_CODE_METADATA_KEY];
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return undefined;
    }
    const candidate = value as Group['metadata'];
    return typeof candidate.version === 'number' &&
            typeof candidate.verifier === 'string' &&
            typeof candidate.expiresAtEpochMs === 'number' &&
            typeof candidate.rotatedAtEpochMs === 'number'
        ? {
            version: candidate.version,
            verifier: candidate.verifier,
            expiresAtEpochMs: candidate.expiresAtEpochMs,
            rotatedAtEpochMs: candidate.rotatedAtEpochMs
        }
        : undefined;
}

interface JoinCodeMetadata {
    readonly version: number;
    readonly verifier: string;
    readonly expiresAtEpochMs: number;
    readonly rotatedAtEpochMs: number;
}

export function mergeJoinCode(metadata: Group['metadata'], joinCode: JoinCodeMetadata): Group['metadata'] {
    return { ...metadata, [RALLAR_GROUP_JOIN_CODE_METADATA_KEY]: { ...joinCode } };
}
