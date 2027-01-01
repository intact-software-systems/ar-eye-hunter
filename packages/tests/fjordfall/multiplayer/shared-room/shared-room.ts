import { createRallarCrdtFacade, type RallarCrdtOpenOptions } from '@shared-web/browser/rallar-crdt.ts';
import { createRallarDataFacade } from '@shared-web/browser/rallar-data.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { RepositoryManager } from '@shared/cache/RepositoryManager.ts';
import { vi } from 'vitest';

import type { Command, Transmission, Verdict } from '../../../../../apps/fjordfall/src/multiplayer/channels/room-protocol.ts';
import type { RoomChange } from '../../../../../apps/fjordfall/src/multiplayer/publication/room-edits.ts';
import { RoomSession } from '../../../../../apps/fjordfall/src/multiplayer/room-session.ts';
import type { FjordWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import type * as CompressedFile from '../../../../../apps/fjordfall/src/world/storage/compressed-file.ts';
import { UNCONNECTED_PAGE_LIMITS } from '../../../shared-web/crdt/rallar-crdt-test-runtime.ts';
import { after, NETWORK_MS, ROOM_REF, RoomServer } from './room-server.ts';

const HOST = 'host';
const ENVELOPE = { epoch: 1 };

interface RoomWatch {
    dropped(): void;
    lost(): void;
}

interface RelayConfig {
    readonly roomRef: GroupRef;
    onIntent(message: { senderId: string; data: Command; envelope: typeof ENVELOPE; }): Promise<void> | void;
    onOutput(message: { senderId: string; data: Verdict; envelope: typeof ENVELOPE; }): void;
}

type Hear = (packet: Transmission, message: { senderId: string; raw: object; }) => void;
type HearDirectly = (message: { peerId: string; data: Transmission; }) => void;

/** One player's page: what stands in for its connection to the platform. */
class Page {
    readonly session: string;
    readonly room: SharedRoom;
    readonly transport;
    readonly roomRef = { ...ROOM_REF };
    connected = true;
    watch: RoomWatch = { dropped: () => {}, lost: () => {} };
    hear: Hear = () => {};
    hearDirectly: HearDirectly = () => {};
    relay?: RelayConfig;

    constructor(session: string, room: SharedRoom) {
        this.session = session;
        this.room = room;
        this.transport = room.server.connect(session);
        pagesByRoomRef.set(this.roomRef, this);
    }

    send(packet: Transmission, to?: readonly string[]) {
        if (!this.connected) {
            return Promise.reject(new Error('closed'));
        }
        const input = { topicId: 'room.fjordfall.live', typeId: 'fjordfall.live.v1', payload: packet };
        this.room.server.carry(this.session, input, () => {
            for (const page of this.room.pages.values()) {
                if (page !== this && page.connected && (to?.includes(page.session) ?? true)) {
                    const raw = { targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM_REF } };
                    page.hear(packet, { senderId: this.session, raw });
                }
            }
        });
        return Promise.resolve({ status: 'sent' });
    }

    /** Every other page has a direct link to this one, or none has; an open link is as fast as a server that is not late. */
    sendDirectly(packet: Transmission) {
        const { links, pages } = this.room;
        const linked = links === 'none' ? [] : [...pages.values()].filter((page) => page !== this && page.relay);
        for (const page of links === 'open' ? linked : []) {
            after(NETWORK_MS, () => page.hearDirectly({ peerId: this.session, data: packet }));
        }
        return linked.map(({ session }) => ({ peerId: session, laneId: 'realtime', result: { status: 'sent', bufferedAmount: 0 } }));
    }

    /** Settles once the host's page has confirmed the command, as the platform does. */
    sendIntent(data: Command) {
        const host = this.room.pages.get(HOST)!;
        const { server } = this.room;
        return new Promise<{ status: 'sent' | 'failed'; }>((resolve) => {
            const fail = () => resolve({ status: 'failed' });
            const input = { topicId: 'room.fjordfall.commands', typeId: 'fjordfall.input.v1', payload: data };
            const arrived = () => {
                if (!host.connected) {
                    return fail();
                }
                const handled = host.relay?.onIntent({ senderId: this.session, data, envelope: ENVELOPE });
                server.holdUp(HOST, handled);
                after(NETWORK_MS, () => resolve({ status: 'sent' }));
            };
            if (!this.connected || !host.connected || server.carry(this.session, input, arrived, fail) === 'failed') {
                fail();
            }
        });
    }

    async sendOutput(data: Verdict) {
        const input = { topicId: 'room.fjordfall.commands', typeId: 'fjordfall.verdict.v1', payload: data };
        this.room.server.carry(this.session, input, () => {
            for (const page of this.room.pages.values()) {
                if (page !== this && page.connected) {
                    page.relay?.onOutput({ senderId: this.session, data, envelope: ENVELOPE });
                }
            }
        });
    }
}

/** Every page names the room with its own object, which tells here which page asks. */
const pagesByRoomRef = new WeakMap<GroupRef, Page>();
const pageOf = (roomRef: GroupRef) => pagesByRoomRef.get(roomRef)!;
/** The page that enters its room next. */
let entering: Page | undefined;
/** Only a host's page asks how much it has under way. */
let hosting: SharedRoom | undefined;

/** The `rallar` a page talks to, for `vi.mock`. */
export function createPageRallar() {
    return {
        director: {
            createRelay: (relay: RelayConfig) => {
                const page = pageOf(relay.roomRef);
                page.relay = relay;
                return {
                    stop: () => page.relay = undefined,
                    sendIntent: (data: Command) => page.sendIntent(data),
                    sendOutput: (data: Verdict) => page.sendOutput(data)
                };
            }
        },
        realtime: {
            room: ({ roomRef }: { roomRef: GroupRef; }) => {
                const page = pageOf(roomRef);
                return {
                    on: (hear: HearDirectly) => {
                        page.hearDirectly = hear;
                        return () => page.hearDirectly = () => {};
                    },
                    send: async (packet: Transmission) => ({ results: page.sendDirectly(packet) })
                };
            }
        },
        messages: {
            readUsage: () => hosting!.server.readUsage(HOST),
            room: ({ roomRef }: { roomRef: GroupRef; }) => {
                const page = pageOf(roomRef);
                return {
                    onWs: (hear: Hear) => {
                        page.hear = hear;
                        return () => page.hear = () => {};
                    },
                    sendWs: (packet: Transmission, { recipientPeerIds }: { recipientPeerIds?: readonly string[]; }) => page.send(packet, recipientPeerIds)
                };
            }
        },
        crdt: {
            open: (name: string, options: RallarCrdtOpenOptions & { scope: { roomRef: GroupRef; }; }) => {
                const { transport } = pageOf(options.scope.roomRef);
                return createRallarCrdtFacade({
                    data: createRallarDataFacade({ manager: new RepositoryManager(), resolveScopeKey: String }),
                    ...UNCONNECTED_PAGE_LIMITS,
                    readTransport: () => transport
                }).open(name, { applicationId: ROOM_REF.applicationId, workspaceId: ROOM_REF.workspaceId, ...options });
            }
        }
    };
}

/** The page's way into its room, for `vi.mock`. */
export function createPageConnection() {
    return {
        connectRoom: async () => ({ own: entering!.session, director: HOST, epoch: 1, roomRef: entering!.roomRef }),
        disconnectRoom: async () => {},
        // Whoever left is no longer among the people in the room. `ann@2` is Ann once more, in another session.
        resolvePrincipal: (roomRef: GroupRef, session: string) => pageOf(roomRef).room.pages.get(session)?.relay && session.split('@')[0],
        readOtherSessionIds: ({ roomRef, own }: { roomRef: GroupRef; own: string; }) => {
            const { pages } = pageOf(roomRef).room;
            return [...pages.values()].filter((page) => page.relay && page.session !== own).map((page) => page.session);
        },
        isRoomReachable: (roomRef: GroupRef) => pageOf(roomRef).connected,
        watchRoomConnection: (roomRef: GroupRef, watch: RoomWatch) => {
            pageOf(roomRef).watch = watch;
            return () => {};
        }
    };
}

export interface Player {
    readonly room: RoomSession;
    readonly notices: readonly string[];
    drop(): void;
    restore(): void;
}

/**
 * A room of real sessions around one server, on fake time. The game and its shared document are the real ones; the
 * page's sockets are stand-ins, and `RoomServer` states what is real of the server.
 */
export class SharedRoom {
    readonly server = new RoomServer();
    readonly pages = new Map<string, Page>();
    /** The direct links between the pages: `dead` ones take every signal and deliver none. */
    links: 'none' | 'open' | 'dead' = 'none';

    open(world: FjordWorld): Promise<Player> {
        hosting = this;
        return this.enter(HOST, '', world);
    }

    join(session: string, world: FjordWorld): Promise<Player> {
        return this.enter(session, ROOM_REF.groupId, world);
    }

    private async enter(session: string, roomId: string, world: FjordWorld): Promise<Player> {
        const page = new Page(session, this);
        this.pages.set(session, page);
        entering = page;
        const room = await RoomSession.open({ roomId, capacity: 16 }, world);
        const notices: string[] = [];
        room.attach((change: RoomChange) => change.notice && notices.push(change.notice));
        return {
            room,
            notices,
            drop: () => {
                page.connected = false;
                this.server.drop(session);
                page.watch.dropped();
            },
            restore: () => {
                page.connected = true;
                this.server.restore(session);
            }
        };
    }
}

const STEP_MS = 50;
const realTimeout = globalThis.setTimeout;
let packing = 0;

/** The game's packing of a drawing, for `vi.mock`, while which no time passes: it is real work beside fake time. */
export function createPackingOutsideTime({ compressFile, decompressFile }: typeof CompressedFile) {
    const outsideTime = <T>(work: Promise<T>) => {
        packing++;
        return work.finally(() => packing--);
    };
    return {
        compressFile: (json: string) => outsideTime(compressFile(json)),
        decompressFile: (text: string, limit: number) => outsideTime(decompressFile(text, limit))
    };
}

/** Lets `ms` pass, or less once `until` holds. */
export async function pass(ms: number, until: () => boolean = () => false) {
    for (let passed = 0; passed < ms && !until(); passed += STEP_MS) {
        await vi.advanceTimersByTimeAsync(STEP_MS);
        do {
            await new Promise((resolve) => realTimeout(resolve, 1));
        }
        while (packing);
    }
}

/** What `work` comes to, while time passes. */
export async function during<T>(work: Promise<T>, ms = 60_000): Promise<T> {
    let settled = false;
    const done = work.finally(() => settled = true);
    done.catch(() => {});
    await pass(ms, () => settled);
    if (!settled) {
        throw new Error(`Not done after ${ms} ms.`);
    }
    return done;
}
