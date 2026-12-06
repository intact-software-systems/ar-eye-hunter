import { readALTargetGroupRef, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

/** A message belongs to the match only when it targets the match's own room; one with no room target never does. */
export function isRallarGameRoomTarget(message: ALMessage, roomRef: GroupRef | undefined): boolean {
    const target = readALTargetGroupRef(message);
    return target !== undefined && roomRef !== undefined && isSameGroupRef(target, roomRef);
}
