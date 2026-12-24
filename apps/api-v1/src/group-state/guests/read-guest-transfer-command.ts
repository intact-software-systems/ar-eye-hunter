import { computeSha256CanonicalJson } from '@shared-server/rallar-system/protocol/compute-sha256-canonical-json.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { isGuestTransferCode } from '@shared/api/room-guests/guest-transfer-code.ts';
import type { GuestTransferCommand } from '@shared/api/room-guests/guest-transfer-command.ts';

interface ReadGuestTransferCommandInput {
    readonly room: GroupRef;
    readonly action: GuestTransferCommand['action'];
    readonly code: ApiJsonValue | undefined;
    readonly windows: Readonly<Record<string, number>>;
}

/** Resolve the room-scoped secret and policy before crossing the durable inbox boundary. */
export function readGuestTransferCommand(
    { room, action, code, windows }: ReadGuestTransferCommandInput
): GuestTransferCommand {
    if (action === 'cancel-transfer') {
        return { action };
    }
    if (!isGuestTransferCode(code)) {
        throw new TypeError('Invalid transfer code.');
    }
    const transferDigest = computeSha256CanonicalJson({ room, code });
    return action === 'issue-transfer'
        ? { action, transferDigest, windowMs: windows[room.applicationId] ?? 300_000 }
        : { action, transferDigest };
}
