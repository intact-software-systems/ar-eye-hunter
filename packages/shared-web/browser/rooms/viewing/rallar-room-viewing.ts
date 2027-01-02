import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { decodeRoomViewingOutcome, type RoomViewingChange } from '@shared/api/room-viewing/room-viewing-change.ts';
import { decodeMemberRoomViewing, type RoomViewing } from '@shared/api/room-viewing/room-viewing.ts';
import { Command } from '@shared/cache/Command.ts';
import { SubscriptionScope } from '@shared/resilience/subscription-scope.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { readApiBaseUrl } from '../../api-client-config.ts';
import { AuthenticatedResource } from '../../api/authenticated-resource.ts';
import { readApiView } from '../../api/read-api-view.ts';
import { sendApiHttpRequest } from '../../api/send-api-http-request.ts';
import { toStateGroupHttpPath } from '../../api/state-http-path.ts';
import { subscribeViewInvalidations } from '../../api/subscribe-view-invalidations.ts';
import type { SubscribeViewRecovery } from '../../api/subscribe-view-recovery.ts';
import { BrowserActivity } from '../../browser-activity.ts';
import type { RallarAuthFacade } from '../../session/rallar-auth-facade.ts';
import { explicitRoomRef } from '../../state-read/observed-room.ts';
import type { BrowserRallarRooms } from '../browser-rallar-rooms.ts';
import type { RallarRoomSession } from '../rallar-room-contracts.ts';

export namespace RallarRoomViewing {
    /** What the agreement needs of the browser object; the `rallar` object fits. */
    export interface Browser extends SubscribeViewRecovery.Browser {
        readonly auth: Pick<RallarAuthFacade, 'onChange'>;
        readonly rooms: Pick<BrowserRallarRooms, 'onPresenceRestore' | 'onChange'> & {
            session(room: GroupRef): Pick<RallarRoomSession, 'snapshot'>;
        };
    }
}

/** How long the page waits for the server, for a read with its repetitions as for a change. */
const ANSWER_WAIT_MS = 10_000;

const REFUSAL_MESSAGES: Readonly<Record<RoomViewingChange.Refusal, string>> = {
    'not-present-player': 'Only a player who is in the room can agree.',
    'not-member': 'You are not a member of this room any more, so your agreement has ended.',
    'stale-choice': 'Somebody withdrew, or you entered again. Look at it and decide again.',
    'stale-subject': 'The players are agreeing to show something else now. Look at it and decide again.'
};

/**
 * Whether people outside the room may view it, and this player's part in that. Start it after entering the room. The
 * server says whether the viewing is open: this page reads it again when a player decides, comes or goes.
 */
export class RallarRoomViewing extends AuthenticatedResource<RoomViewing.Member, RoomViewingChange> {
    constructor(browser: RallarRoomViewing.Browser, room: GroupRef) {
        const roomRef = explicitRoomRef(room);
        super({
            auth: {
                session: () => browser.session(),
                onChange: (listener, options) => browser.auth.onChange(listener, options)
            },
            activity: new BrowserActivity(),
            timers: createDefaultTimers(),
            createId: () => crypto.randomUUID()
        }, {
            scope: { applicationId: roomRef.applicationId, workspaceId: roomRef.workspaceId },
            changeResult: 'read',
            subscribeRefresh: (changed) => subscribeRoomViewing(browser, roomRef, changed)
        }, {
            read: (input) => readRoomViewing(roomRef, input),
            change: (input) => changeRoomViewing(roomRef, input)
        });
    }

    /**
     * Agrees for this player that whoever has the link may view the subject, for example the match that the page shows
     * now. The viewing opens once every player of the room has agreed to that subject; another one starts from nothing.
     * While there is no view, this only reads it: nobody can agree to what they have not seen. It takes the place of a
     * change whose answer was lost, and does nothing while one is on its way.
     */
    async agree(subjectId: string): Promise<void> {
        const { view, busy } = this.getState();
        if (view === null) {
            await this.refresh();
        }
        else if (!busy) {
            await this.supersede({
                action: 'agree',
                subjectId,
                replaces: view.subjectId,
                choiceToken: view.choiceToken
            });
        }
    }

    /**
     * Takes this player's agreement back. A link shared before never works again, whoever else still agrees. It does not
     * wait for an agreement that is still on its way or whose answer was lost: when that one comes later, the server
     * refuses it for its old `choiceToken`.
     */
    async withdraw(): Promise<void> {
        if (!await this.supersede({ action: 'withdraw' })) {
            this.setError('Your agreement was not withdrawn. Enter the room again and withdraw it.');
        }
    }
}

async function readRoomViewing(
    room: GroupRef,
    { session, signal }: AuthenticatedResource.ReadInput
): Promise<RoomViewing.Member> {
    return decodeMemberRoomViewing(
        await readApiView({
            baseUrl: readApiBaseUrl(),
            path: toViewingPath(room),
            session,
            signal,
            timeoutMs: ANSWER_WAIT_MS
        })
    );
}

async function changeRoomViewing(
    room: GroupRef,
    { session, signal, request, requestId }: AuthenticatedResource.ChangeInput<RoomViewingChange>
): Promise<string | null> {
    const outcome = decodeRoomViewingOutcome(
        await new Command((attemptSignal) =>
            sendApiHttpRequest<RoomViewingChange, ApiJsonValue>({
                baseUrl: readApiBaseUrl(),
                path: toApiMutationRequestPath(toViewingPath(room), requestId),
                method: 'POST',
                body: request,
                options: { authSession: session, signal: attemptSignal }
            }), { signal, timeoutMs: ANSWER_WAIT_MS }).run()
    );
    return outcome.status === 'refused' ? REFUSAL_MESSAGES[outcome.code] : null;
}

function subscribeRoomViewing(
    browser: RallarRoomViewing.Browser,
    room: GroupRef,
    changed: () => Promise<void>
): () => void {
    let attendance = readAttendance(browser, room);
    const subscriptions = new SubscriptionScope()
        .add(subscribeViewInvalidations({
            browser,
            rooms: browser.rooms,
            scope: room,
            resource: 'room-viewing',
            changed(notice) {
                if (!notice || (notice.resource === 'room-viewing' && notice.groupId === room.groupId)) {
                    void changed();
                }
            }
        }))
        .add(browser.rooms.onChange(() => {
            const next = readAttendance(browser, room);
            if (next !== attendance) {
                attendance = next;
                void changed();
            }
        }, { emitCurrent: false }));
    return () => subscriptions.unsubscribe();
}

/**
 * Who is in the room and as what, in one comparable text. No agreement changes when a player comes or goes, so no notice
 * tells of it, and most other room changes need no new read.
 */
function readAttendance(browser: RallarRoomViewing.Browser, room: GroupRef): string {
    const snapshot = browser.rooms.session(room).snapshot();
    return JSON.stringify([
        snapshot?.members.filter(({ status }) => status === 'active')
            .map(({ principalId, role }) => `${principalId}:${role}`).sort(),
        [...new Set(snapshot?.activeSessions.map(({ principalId }) => principalId))].sort()
    ]);
}

function toViewingPath(room: GroupRef): string {
    return `${toStateGroupHttpPath(room, room.groupId)}/viewing`;
}
