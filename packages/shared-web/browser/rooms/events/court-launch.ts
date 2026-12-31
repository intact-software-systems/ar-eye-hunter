import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { isGuestInvitationVerifier } from '@shared/api/room-guests/invitation.ts';
import { isTemporaryRoomAdmission } from '@shared/api/room-guests/temporary-room.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import { readApiBaseUrl } from '../../api-client-config.ts';
import { sendApiHttpRequest } from '../../api/send-api-http-request.ts';
import { toStateGroupHttpPath } from '../../api/state-http-path.ts';
import { browserCredentialStore } from '../../auth/browser-credential-store.ts';
import { createRoomGuestSecret } from '../entry/redeem-guest-invitation.ts';

interface CourtLaunchLink {
    readonly code: string;
    readonly lobby: GroupRef;
}

export function readCourtLaunch(): CourtLaunchLink | undefined {
    const prefix = '#rallar-court?';
    if (!location.hash.startsWith(prefix)) {
        return;
    }
    const fields = new URLSearchParams(location.hash.slice(prefix.length));
    history.replaceState(null, '', location.pathname);
    const code = fields.get('code');
    if (!isGuestInvitationVerifier(code) || fields.size !== 4) {
        throw new TypeError('Invalid court launch.');
    }
    fields.delete('code');
    return { code, lobby: decodeExactGroupRef(Object.fromEntries(fields), 'Event lobby') };
}

export async function redeemCourtLaunch(code: string, lobby: GroupRef, signal?: AbortSignal) {
    if (!isGuestInvitationVerifier(code)) {
        throw new TypeError('Invalid court launch.');
    }
    const origin = location.origin;
    const key = 'rallar.court.launch.' +
        JSON.stringify([readApiBaseUrl(), lobby.applicationId, lobby.workspaceId, lobby.groupId]);
    const secret = await browserCredentialStore.readOrCreate(key, createRoomGuestSecret());
    const body = { code, secret, origin };
    const result = await sendApiHttpRequest<typeof body, ApiJsonValue>({
        baseUrl: readApiBaseUrl(),
        path: toStateGroupHttpPath(lobby, lobby.groupId) + '/event/launch/redeem',
        method: 'POST',
        body,
        options: { authSession: null, signal }
    });
    if (
        !isApiJsonObject(result) || typeof result.returnUrl !== 'string' || typeof result.matchId !== 'string' ||
        result.origin !== origin || !isTemporaryRoomAdmission(result)
    ) {
        throw new TypeError('Invalid destination admission.');
    }
    return { room: result.room, access: result.access, returnUrl: result.returnUrl, matchId: result.matchId };
}

export function toCourtLaunchUrl(result: ApiJsonValue, lobby: GroupRef, code: string) {
    if (!isApiJsonObject(result) || typeof result.launchUrl !== 'string') {
        throw new TypeError('Invalid launch.');
    }
    const url = new URL(result.launchUrl);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash || url.search) {
        throw new TypeError('Invalid destination.');
    }
    url.hash = 'rallar-court?' + new URLSearchParams({ ...lobby, code });
    return url;
}
