import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import {
    decodeEventMatchSnapshot,
    type EventMatchRequest,
    type EventMatchSnapshot
} from '@shared/api/matchmaking/event-match.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';

import type { AuthenticatedResource } from '../api/authenticated-resource.ts';
import type { BrowserRallarRooms } from '../rooms/browser-rallar-rooms.ts';
import type { EventInvitations } from '../rooms/events/event-invitations.ts';
import { readGuestEventSession } from '../rooms/events/guest-event-access.ts';
import { PartyEventResource } from '../rooms/events/party-event-resource.ts';
import {
    matchmakingEndpoint,
    readMatchmakingView,
    resolveMatchmakingResult,
    writeMatchmakingRequest
} from './matchmaking-http-api.ts';

export namespace EventMatchmaking {
    export interface Browser extends EventInvitations.Browser {
        readonly rooms: Pick<BrowserRallarRooms, 'onPresenceRestore' | 'onChange'>;
    }
}

/** A guest manager searches from the original room. Event invitations own hosting and each participant's choice. */
export class EventMatchmaking extends PartyEventResource<EventMatchSnapshot, EventMatchRequest> {
    constructor(browser: EventMatchmaking.Browser, sourceRef: GroupRef) {
        const source = decodeExactGroupRef(sourceRef, 'Source room');
        super(browser, source, eventMatchmakingApi(source));
    }

    find(activity: string): Promise<void> {
        const { view } = this.getState();
        return view?.status === 'idle'
            ? this.act({
                action: 'start-event',
                searchId: this.createId(),
                activity,
                rosterRevision: view.rosterRevision
            })
            : Promise.resolve();
    }

    cancel(): Promise<void> {
        const searchId = this.getState().view?.searchId;
        return searchId ? this.act({ action: 'cancel', searchId }) : Promise.resolve();
    }
}

function eventMatchmakingApi(source: GroupRef): AuthenticatedResource.Api<EventMatchSnapshot, EventMatchRequest> {
    const endpoint = matchmakingEndpoint(source, source.groupId);
    return {
        async read(input) {
            const session = await readGuestEventSession(source, endpoint.baseUrl);
            const view = decodeEventMatchSnapshot(await readMatchmakingView(endpoint, { ...input, session }));
            if (!isSameGroupRef(view.source, source)) {
                throw new TypeError('Matchmaking response belongs to another room.');
            }
            return view;
        },
        async change(input) {
            const attempt = { ...input, session: await readGuestEventSession(source, endpoint.baseUrl) };
            const result = await writeMatchmakingRequest(endpoint, attempt);
            return resolveMatchmakingResult(result, attempt);
        }
    };
}
