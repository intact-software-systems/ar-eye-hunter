import type { RallarFacade } from '@shared-web/browser/rallar.ts';
import type { RallarMessage } from '@shared-web/browser/rallar.ts';
import type {
    RallarRoomTopicMember,
    RallarUpdateRoomInput
} from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import type { RallarAuthChangeListener } from '@shared-web/browser/session/rallar-auth-facade.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import type { GroupPublicationTopicPermissions } from '@shared/api/group-publication/group-publication-grants.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { Command } from '@shared/cache/Command.ts';

import type { GuestMessage } from '../../../apps/rallar-stage/src/audience/guest-message.ts';
import { startHostedShow } from '../../../apps/rallar-stage/src/host/hosted-show.ts';
import type { GuestLine } from '../../../apps/rallar-stage/src/show/guest-line.ts';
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

/** What the platform hands over with a message: who sent it, and the room it names, if any. */
export function toMessageFrom(senderId: string, groupId: string | null = 'show-room'): RallarMessage<ApiJsonObject> {
    const targets = groupId === null ? undefined : { mode: 'multicast', groupRef: { ...STAGE_SCOPE, groupId } };
    return { senderId, raw: { targets } } as object as RallarMessage<ApiJsonObject>;
}

/** The platform around one open room of the host, as a page of the stage reads and uses it. */
export class FakeStageRallar {
    readonly sent: ShowState[] = [];
    readonly grantedTo: string[] = [];
    /** Who may do what on the show; the host has both rights from the start. */
    readonly rights = new Map([[HOST, { publish: true, subscribe: true }]]);
    readonly archived: string[] = [];
    /** How far the server's clock is ahead of the device's. */
    serverLeadMs = 0;
    guests: readonly string[] = [];
    connect = async (): Promise<void> => {};
    deliver = async (): Promise<void> => {};
    activateGuest = async (): Promise<void> => {};
    updateRoom = async (): Promise<void> => {};
    /** On the way to the server, before it changes a right. */
    changeRight = async (): Promise<void> => {};
    private invitationVerifier = VERIFIER;
    private readonly lineListeners = new Set<(payload: ApiJsonObject, message: RallarMessage<ApiJsonObject>) => void>();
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
            update: async ({ guestInvitationVerifier, timeoutMs }: RallarUpdateRoomInput) => {
                await answerWithin(timeoutMs, this.updateRoom());
                this.invitationVerifier = guestInvitationVerifier ?? this.invitationVerifier;
            },
            join: async () => {},
            archive: async ({ groupId }: { readonly groupId: string; }) => void this.archived.push(groupId),
            grantTopic: async ({ principalId, options }: RallarRoomTopicMember, _: string, added: GroupPublicationTopicPermissions) => {
                await answerWithin(options?.timeoutMs, this.changeRight());
                this.grantedTo.push(principalId);
                const { publish, subscribe } = this.readRights(principalId);
                this.setRights(principalId, {
                    publish: publish || added.publish,
                    subscribe: subscribe || added.subscribe
                });
            },
            revokeTopic: async ({ principalId, options }: RallarRoomTopicMember, _: string, taken: GroupPublicationTopicPermissions) => {
                await answerWithin(options?.timeoutMs, this.changeRight());
                const { publish, subscribe } = this.readRights(principalId);
                this.setRights(principalId, {
                    publish: publish && !taken.publish,
                    subscribe: subscribe && !taken.subscribe
                });
            },
            onChange: (listener: () => void) => {
                this.roomListeners.add(listener);
                return () => this.roomListeners.delete(listener);
            },
            session: () => ({ snapshot: () => this.toRoom(), topicRole: () => 'publisher-subscriber' })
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
                onRtc: () => () => {},
                subscribe: (listener: (payload: ApiJsonObject, message: RallarMessage<ApiJsonObject>) => void) => {
                    this.lineListeners.add(listener);
                    return { status: () => 'active', unsubscribe: async () => void this.lineListeners.delete(listener) };
                }
            })
        }
    } as object as RallarFacade;

    /** A message that the server hands to the host's page, with the sender that the server has proven. */
    tellHost(guest: string, message: GuestMessage, groupId = 'show-room'): void {
        const received = toMessageFrom(`${guest}-page`, groupId);
        this.guestListeners.forEach((listener) => listener({ ...message }, received));
    }

    /** What the host's page or a guest's sends to everyone on the topic of the show, in the form that travels. */
    tellEveryone(sender: string, payload: ShowState | GuestLine): void {
        const received = toMessageFrom(`${sender}-page`);
        this.lineListeners.forEach((listener) => listener(JSON.parse(JSON.stringify(payload)), received));
    }

    changeRoom(guests: readonly string[]): void {
        this.guests = guests;
        this.roomListeners.forEach((listener) => listener());
    }

    endSeat(): void {
        this.authListeners.forEach((listener) => void listener({ authenticated: false, reason: 'expired' }));
    }

    readRights(principalId: string): GroupPublicationTopicPermissions {
        return this.rights.get(principalId) ?? { publish: false, subscribe: false };
    }

    private setRights(principalId: string, rights: GroupPublicationTopicPermissions): void {
        this.rights.set(principalId, rights);
        this.changeRoom(this.guests);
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
                guestInvitation: { verifier: this.invitationVerifier }
            },
            members: [HOST, ...this.guests].map((principalId) => ({ principalId, status: 'active' })),
            activeSessions: [HOST, ...this.guests].map((principalId) => ({
                principalId,
                sessionId: `${principalId}-page`,
                generationId: principalId,
                status: 'active'
            })),
            publicationGrants: [...this.rights].map(([principalId, rights]) => ({
                principalId,
                topics: { [SHOW_TOPIC_ID]: rights }
            }))
        } as object as GroupSnapshot;
    }
}

/** Gives up as the platform does, and waits for ever without a limit. */
function answerWithin(timeoutMs: number | undefined, answer: Promise<void>): Promise<void> {
    return new Command(() => answer, { timeoutMs, errorOnNull: false }).run();
}
