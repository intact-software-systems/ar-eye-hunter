import { jsonEquals } from '../../repository/state-utils.ts';
import { isApiJsonObject, type ApiJsonObject } from '../api-json-value.ts';
import { RALLAR_GROUP_DIRECTOR_METADATA_KEY } from '../group-director.ts';
import { ROOM_DIRECTOR_SUCCESSION_METADATA_KEY } from './room-director-succession-record.ts';

/**
 * The director's lease end is liveness, as a presence session's lease is: a renewal stores a later end and raises no
 * room revision, so two snapshots at one revision can differ in it. At one revision the stored end only grows.
 */
function readRoomDirectorLeaseEnd(metadata: ApiJsonObject): number | null {
    const succession = metadata[ROOM_DIRECTOR_SUCCESSION_METADATA_KEY];
    const end = isApiJsonObject(succession) ? succession.directorLeaseExpiresAtEpochMs : null;
    return typeof end === 'number' ? end : null;
}

/** The metadata with any stored director lease end blanked; no lease stays distinct from a lease. */
export function toLeaseInsensitiveDirectorMetadata(metadata: ApiJsonObject): ApiJsonObject {
    return readRoomDirectorLeaseEnd(metadata) === null ? metadata : toMetadataWithDirectorLeaseEnd(metadata, 0);
}

/** Nothing but the director's lease end differs, and it is later. */
export function isRoomDirectorLeaseRenewal(previous: ApiJsonObject, next: ApiJsonObject): boolean {
    return hasLaterDirectorLease(previous, next) &&
        jsonEquals(toLeaseInsensitiveDirectorMetadata(previous), toLeaseInsensitiveDirectorMetadata(next));
}

/** The held metadata with the answer's later lease end, where both name the same appointment and succession. */
export function toMetadataWithLaterDirectorLease(held: ApiJsonObject, answer: ApiJsonObject): ApiJsonObject {
    const end = readRoomDirectorLeaseEnd(answer);
    return end !== null && isRoomDirectorLeaseRenewal(toDirectorMetadata(held), toDirectorMetadata(answer))
        ? toMetadataWithDirectorLeaseEnd(held, end)
        : held;
}

function hasLaterDirectorLease(previous: ApiJsonObject, next: ApiJsonObject): boolean {
    const previousEnd = readRoomDirectorLeaseEnd(previous);
    const nextEnd = readRoomDirectorLeaseEnd(next);
    return previousEnd !== null && nextEnd !== null && nextEnd > previousEnd;
}

function toDirectorMetadata(metadata: ApiJsonObject): ApiJsonObject {
    return {
        [RALLAR_GROUP_DIRECTOR_METADATA_KEY]: metadata[RALLAR_GROUP_DIRECTOR_METADATA_KEY] ?? null,
        [ROOM_DIRECTOR_SUCCESSION_METADATA_KEY]: metadata[ROOM_DIRECTOR_SUCCESSION_METADATA_KEY] ?? null
    };
}

function toMetadataWithDirectorLeaseEnd(metadata: ApiJsonObject, directorLeaseExpiresAtEpochMs: number): ApiJsonObject {
    const succession = metadata[ROOM_DIRECTOR_SUCCESSION_METADATA_KEY];
    return isApiJsonObject(succession)
        ? { ...metadata, [ROOM_DIRECTOR_SUCCESSION_METADATA_KEY]: { ...succession, directorLeaseExpiresAtEpochMs } }
        : metadata;
}
