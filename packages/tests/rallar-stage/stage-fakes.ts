import type { RallarFacade } from '@shared-web/browser/rallar.ts';
import type { RallarMessage } from '@shared-web/browser/rallar.ts';
import type { RallarAuthChangeListener } from '@shared-web/browser/session/rallar-auth-facade.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import type { GuestMessage } from '../../../apps/rallar-stage/src/audience/guest-message.ts';
import { startHostedShow } from '../../../apps/rallar-stage/src/host/hosted-show.ts';
import { startShow, type ShowState } from '../../../apps/rallar-stage/src/show/show-state.ts';
import { SHOW_TOPIC_ID, STAGE_SCOPE } from '../../../apps/rallar-stage/src/show/show-topic.ts';

export const HOST = 'host';
const SECRET = 'a'.repeat(64);
const VERIFIER = 'b'.repeat(64);

export function toSavedShow(roomId: string) {
    return {
        roomId,
        ...startHostedShow(startShow('Friday quiz', SECRET)),
        invitation: { secret: SECRET, verifier: VERIFIER, issuedAtEpochMs: Date.now() }
    };
}

/** The platform around one open room of the host, as a page of the stage reads and uses it. */
export class FakeStageRallar {
    readonly sent: ShowState[] = [];
    readonly grantedTo: string[] = [];
    readonly archived: string[] = [];
    /** How far the server's clock is ahead of the device's. */
    serverLeadMs = 0;
    guests: readonly string[] = [];
    connect = async (): Promise<void> => {};
    deliver = async (): Promise<void> => {};
    activateGuest = async (): Promise<void> => {};
    updateRoom = async (): Promise<void> => {};
    private readonly guestListeners = new Set<(payload: ApiJsonObject, message: RallarMessage<ApiJsonObject>) => void>();
    private readonly roomListeners = new Set<() => void>();
    private readonly authListeners = new Set<RallarAuthChangeListener>();

    readonly facade = {
        ws: {
            onLifecycle: () => () => {},
            onStatus: () => () => {},
            status: () => ({ isOpen: true })
        },
        start: async () => {
            await this.connect();
            return { connected: true };
        },
        disconnect: async () => {},
        auth: {
            activateGuest: () => this.activateGuest(),
            onChange: (listener: RallarAuthChangeListener) => {
                this.authListeners.add(listener);
                listener({ authenticated: true, reason: 'current', session: this.toGuestSession() });
                return () => this.authListeners.delete(listener);
            }
        },
        advanced: {
            middleware: () => ({
                serverTime: { readWindow: () => ({ right: { latestEpochMs: Date.now() + this.serverLeadMs } }) }
            })
        },
        rooms: {
            create: async () => ({ group: { groupId: 'new-room' } }),
            update: () => this.updateRoom(),
            join: async () => {},
            archive: async ({ groupId }: { readonly groupId: string; }) => void this.archived.push(groupId),
            grantTopic: async ({ principalId }: { readonly principalId: string; }) => void this.grantedTo.push(principalId),
            onChange: (listener: () => void) => {
                this.roomListeners.add(listener);
                return () => this.roomListeners.delete(listener);
            },
            session: () => ({ snapshot: () => this.toRoom(), topicRole: () => 'publisher' })
        },
        messages: {
            room: () => ({
                send: async (show: ShowState) => {
                    this.sent.push(show);
                    await this.deliver();
                    return { wait: async () => {} };
                },
                onWs: (listener: (payload: ApiJsonObject, message: RallarMessage<ApiJsonObject>) => void) => {
                    this.guestListeners.add(listener);
                    return () => this.guestListeners.delete(listener);
                },
                onRtc: () => () => {}
            })
        }
    } as object as RallarFacade;

    /** A message that the server hands to the host's page, with the sender that the server has proven. */
    tellHost(guest: string, message: GuestMessage, groupId = 'show-room'): void {
        const raw = { targets: { mode: 'multicast', groupRef: { ...STAGE_SCOPE, groupId } } };
        const received = { senderId: `${guest}-page`, raw } as object as RallarMessage<ApiJsonObject>;
        this.guestListeners.forEach((listener) => listener({ ...message }, received));
    }

    changeRoom(guests: readonly string[]): void {
        this.guests = guests;
        this.roomListeners.forEach((listener) => listener());
    }

    endSeat(): void {
        this.authListeners.forEach((listener) => void listener({ authenticated: false, reason: 'expired' }));
    }

    private toGuestSession() {
        return {
            clientId: 'guest',
            sessionId: 'guest-session',
            accessToken: 'token',
            username: 'guest',
            expiresAtEpochMs: 0,
            guestRoom: { ...STAGE_SCOPE, groupId: 'show-room' }
        };
    }

    private toRoom() {
        return {
            group: {
                ...STAGE_SCOPE,
                groupId: 'show-room',
                status: 'active',
                ownerPrincipalId: HOST,
                guestInvitation: { verifier: VERIFIER }
            },
            members: [HOST, ...this.guests].map((principalId) => ({ principalId, status: 'active' })),
            activeSessions: this.guests.map((guest) => ({
                principalId: guest,
                sessionId: `${guest}-page`,
                generationId: guest,
                status: 'active'
            })),
            publicationGrants: [{ principalId: HOST, topics: { [SHOW_TOPIC_ID]: { publish: true, subscribe: false } } }]
        } as object as GroupSnapshot;
    }
}
