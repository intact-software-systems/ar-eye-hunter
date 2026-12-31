import { jsonEquals } from '../../repository/state-utils.ts';
import { isApiJsonObject, type ApiJsonObject } from '../api-json-value.ts';
import { ROOM_DIRECTOR_SUCCESSION_METADATA_KEY } from './room-director-succession-record.ts';

/**
 * The director's lease end is liveness, as a presence session's lease is: a renewal stores a later end and raises no
 * room revision, so two snapshots at one revision can differ in it. At one revision the stored end only grows. A write
 * that shortens it, such as a reconnect with a shorter lease, raises the revision.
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

function hasLaterDirectorLease(previous: ApiJsonObject, next: ApiJsonObject): boolean {
    const previousEnd = readRoomDirectorLeaseEnd(previous);
    const nextEnd = readRoomDirectorLeaseEnd(next);
    return previousEnd !== null && nextEnd !== null && nextEnd > previousEnd;
}

function toMetadataWithDirectorLeaseEnd(metadata: ApiJsonObject, directorLeaseExpiresAtEpochMs: number): ApiJsonObject {
    const succession = metadata[ROOM_DIRECTOR_SUCCESSION_METADATA_KEY];
    return isApiJsonObject(succession)
        ? { ...metadata, [ROOM_DIRECTOR_SUCCESSION_METADATA_KEY]: { ...succession, directorLeaseExpiresAtEpochMs } }
        : metadata;
}
