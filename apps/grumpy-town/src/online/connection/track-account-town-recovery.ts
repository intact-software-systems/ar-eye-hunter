import type { RallarFacade, RallarRoomState } from '@shared-web/browser/rallar.ts';
import { RoomConnection } from '@shared-web/browser/rooms/connection/room-connection.ts';
import type { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { toAccountConnectionState } from './to-account-connection-state.ts';
import { TownLeave, TownLeaveRefusedError } from './town-leave.ts';

export interface AccountTownRecovery {
    readonly connection: RoomConnection;
    getState(): RoomConnection.State;
    /** The account leaves its town, so a way back must not enter it again. */
    forgetTown(): void;
    /** Takes the player out of the town on this page at once, also while no server can be told (D1205). */
    leaveTown(): Promise<void>;
    /** The town the page is in; the platform names one that its player left until the server is told. */
    selectedTown(): GroupRef | undefined;
    toShownRooms(rooms: RallarRoomState): RallarRoomState;
    /** Before the page enters another town; rejects with the reason when the server refuses the leave. */
    tellLeave(signal: AbortSignal): Promise<void>;
    /** What room entry sees and joins: no town its player left, and none before the server knows of the leave. */
    readonly entryRooms: RallarRoomEntry.Rooms;
    endSession(): void;
}

interface AccountTownRecoveryInput {
    readonly browser: RallarFacade;
    readonly lifetime: AbortSignal;
    changed(): void;
    /** Connects the page; it changes nothing once the signal has aborted. */
    connect(signal: AbortSignal): Promise<void>;
    /** The server refused a leave told later; the player is in the town again. */
    leaveRefused(error: Error): void;
}

interface AccountTownVisit {
    readonly room: GroupRef;
    readonly session: AuthSession;
    readonly left: AbortController;
}

/** Keep the account’s explicit room choice across SDK retirement; presence-only reentry still requires its server seat. */
export function trackAccountTownRecovery(
    { browser, lifetime, changed, connect, leaveRefused }: AccountTownRecoveryInput
): AccountTownRecovery {
    const leave = new TownLeave(browser, lifetime);
    let visit: AccountTownVisit | undefined;
    const settleIfConnected = (): void => {
        if (browser.ws.status().isOpen) {
            connection.settle();
        }
    };
    const forgetTown = (): void => {
        visit?.left.abort();
        visit = undefined;
        settleIfConnected();
    };
    const observeTown = (): void => {
        const room = browser.rooms.selected();
        const session = browser.session();
        if (!room || leave.isLeft(room)) {
            return;
        }
        if (session && (visit?.session.sessionId !== session.sessionId || !isSameGroupRef(room, visit.room))) {
            visit?.left.abort();
            visit = { room, session, left: new AbortController() };
            settleIfConnected();
        }
    };
    const stop = browser.rooms.onChange(observeTown, { emitCurrent: false });
    const tellLeave = async (signal: AbortSignal): Promise<void> => {
        try {
            await leave.tell(signal);
        }
        catch (error) {
            if (error instanceof TownLeaveRefusedError) {
                observeTown();
                leaveRefused(error);
            }
            throw error;
        }
    };
    const tellLeaveOnReturn = async (signal: AbortSignal): Promise<void> => {
        try {
            await tellLeave(signal);
        }
        catch (error) {
            if (!(error instanceof TownLeaveRefusedError)) {
                throw error;
            }
        }
    };
    const returnWithoutTown = (): void => {
        if (connection.getState().kind === 'replaced') {
            leave.forget();
        }
        else {
            connection.reconnect();
        }
    };
    const toShownRooms = (rooms: RallarRoomState): RallarRoomState => {
        const town = rooms.currentRoomRef ?? rooms.shownRoom?.group;
        return town && leave.isLeft(town) ? { rooms: rooms.rooms, shownRoom: undefined, members: [] } : rooms;
    };
    lifetime.addEventListener('abort', stop, { once: true });
    const connection = new RoomConnection({
        ws: browser.ws,
        signal: lifetime,
        enterRoom: async (signal) => {
            const session = browser.session();
            if (!session) {
                return;
            }
            await connect(signal);
            signal.throwIfAborted();
            await tellLeaveOnReturn(signal);
            signal.throwIfAborted();
            const town = visit;
            if (town && town.session.sessionId === browser.session()?.sessionId) {
                const entry = AbortSignal.any([signal, town.left.signal]);
                await browser.rooms.join(town.room, { presenceOnly: true, signal: entry });
            }
        },
        changed: ({ kind }) => {
            if (kind === 'replaced') {
                // The other tab shows the town, and its player can leave it there.
                leave.forget();
            }
            changed();
        }
    });
    return {
        connection,
        getState: () =>
            toAccountConnectionState(connection.getState(), {
                hasSession: browser.session() !== undefined,
                hasTown: visit !== undefined
            }),
        forgetTown,
        leaveTown: async () => {
            if (connection.getState().kind === 'replaced') {
                throw new Error('Your town is open in another tab. Leave it there.');
            }
            const town = browser.rooms.selected() ?? browser.rooms.state().currentRoomRef;
            forgetTown();
            if (town && await leave.leave(town) === 'untold') {
                returnWithoutTown();
            }
            forgetTown();
        },
        selectedTown: () => {
            const town = browser.rooms.selected();
            return town && leave.isLeft(town) ? undefined : town;
        },
        toShownRooms,
        tellLeave,
        entryRooms: {
            onChange: (listener, options) => browser.rooms.onChange((rooms) => listener(toShownRooms(rooms)), options),
            join: async (town, options) => {
                if (leave.isLeft(town)) {
                    leave.forget();
                }
                await tellLeave(options.signal ?? lifetime);
                options.signal?.throwIfAborted();
                return await browser.rooms.join(town, options);
            }
        },
        endSession: () => {
            leave.forget();
            connection.endSession();
        }
    };
}
