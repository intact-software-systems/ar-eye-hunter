import { toParticipationKey } from '@shared/api/group-presence/to-participation-key.ts';
import type { GroupMember } from '@shared/api/group-types.ts';
import type { RoomViewingRecord } from '@shared/api/room-viewing/room-viewing.ts';

import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';

/** Names what a member's agreement is valid for: this stay, until the next withdrawal of anybody in the room. */
export function toRoomViewingChoiceToken(member: GroupMember, record: RoomViewingRecord | null): string {
    return computeSha256CanonicalJson([toParticipationKey(member), record?.withdrawalCount ?? 0]);
}
