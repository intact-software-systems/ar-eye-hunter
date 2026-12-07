import { assertRoomDocumentAdvance } from '@shared/api/room-directors/room-document-advance.ts';
import { ROOM_DIRECTOR_SUCCESSION_METADATA_KEY } from '@shared/api/room-directors/room-director-succession-record.ts';
import { ROOM_LOBBY_METADATA_KEY } from '@shared/api/room-lobbies/room-lobby-policy.ts';
import { ROOM_LOBBY_REGISTRATION_METADATA_KEY } from '@shared/api/room-lobbies/room-lobby-registration.ts';
import { GROUP_DIRECTORY_LISTING_METADATA_KEY } from '@shared/api/group-directory/group-directory-listing.ts';
import { assertRoomClockMutation, ROOM_CLOCKS_METADATA_KEY } from '@shared/api/group-deadlines/room-clock.ts';
import { assertRoomDeadlineChange, ROOM_DEADLINES_METADATA_KEY } from '@shared/api/group-deadlines/room-deadline.ts';

import type { JsonWireValue } from '../../../protocol/json-wire-identity.ts';
import { isGroupInputRecord, validateGroupInputFields } from './group-input-validation-issues.ts';

interface GroupMetadataInput {
    readonly metadata?: JsonWireValue;
    readonly roomDeadline?: JsonWireValue;
    readonly roomClock?: JsonWireValue;
    readonly roomDocumentAdvance?: JsonWireValue;
}

/** Validate command-owned metadata and its dedicated mutation fields at HTTP and AppInbox boundaries. */
export function validateGroupMetadataInput(input: GroupMetadataInput): readonly TypeError[] {
    const { metadata, roomDeadline, roomClock, roomDocumentAdvance } = input;
    const issues: TypeError[] = [];
    if (isGroupInputRecord(metadata)) {
        issues.push(...validateGroupInputFields(metadata, [{
            key: GROUP_DIRECTORY_LISTING_METADATA_KEY,
            kind: 'enum',
            allowed: ['listed', 'unlisted']
        }], 'Group metadata'));
        if (Object.hasOwn(metadata, ROOM_DIRECTOR_SUCCESSION_METADATA_KEY)) {
            issues.push(new TypeError('Director succession metadata is server-owned.'));
        }
        if (Object.hasOwn(metadata, ROOM_LOBBY_METADATA_KEY) || Object.hasOwn(metadata, ROOM_LOBBY_REGISTRATION_METADATA_KEY)) {
            issues.push(new TypeError('Room lobby metadata is server-owned; use roomLobby.'));
        }
        if (Object.hasOwn(metadata, ROOM_CLOCKS_METADATA_KEY)) {
            issues.push(new TypeError('Room clock metadata is server-owned.'));
        }
        if (Object.hasOwn(metadata, ROOM_DEADLINES_METADATA_KEY)) {
            issues.push(new TypeError('Room deadline metadata is server-owned; use roomDeadline'));
        }
        if (Object.hasOwn(metadata, 'roomDocumentCheckpoint')) {
            issues.push(new TypeError('Room document checkpoints are server-owned.'));
        }
    }
    if (roomDocumentAdvance !== undefined) {
        try { assertRoomDocumentAdvance(roomDocumentAdvance); }
        catch (error) {
            if (!(error instanceof TypeError)) throw error;
            issues.push(error);
        }
    }
    if (roomClock !== undefined) {
        try {
            assertRoomClockMutation(roomClock);
        }
        catch (error) {
            if (!(error instanceof TypeError)) throw error;
            issues.push(error);
        }
    }
    if (roomDeadline !== undefined) {
        try {
            assertRoomDeadlineChange(roomDeadline);
        }
        catch (error) {
            if (!(error instanceof TypeError)) {
                throw error;
            }
            issues.push(error);
        }
    }
    return issues;
}
