import { RoomModerationPanel } from '@shared-react/room-moderation-panel.tsx';
import {
    useRoomHostingState,
    type RoomHostingPending,
    type RoomHostingState
} from '@shared-react/use-room-hosting-state.ts';
import { toAuthSessionKey } from '@shared-web/browser/auth/to-auth-session-key.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { toScopedRoomKey } from '@shared/api/api-type-utils.ts';
import type { GroupDirectoryListing } from '@shared/api/group-directory/group-directory-listing.ts';
import type {
    GroupJoinMode,
    GroupSnapshot
} from '@shared/api/group-types.ts';

import type { ArenaConnection } from '../game/arena-runtime/arena-connection-contracts.ts';
import { ArenaRoomSharing, isCurrentArenaSession } from './arena-room-sharing.tsx';

interface ArenaRoomHostingProps {
    readonly arena: Pick<
        ArenaConnection,
        'connectionState' | 'session' | 'rooms' | 'roomId' | 'leaving' | 'createArenaRoom'
    >;
}

interface ArenaHostingOperation
    extends Pick<RoomHostingState, 'pendingOperation' | 'setPending' | 'setError' | 'setCode'> {
    readonly arena: ArenaRoomHostingProps['arena'];
    readonly snapshot: GroupSnapshot | undefined;
}

export function ArenaRoomHosting({ arena }: ArenaRoomHostingProps) {
    const snapshot = arena.rooms.find((room) => room.roomId === arena.roomId)?.snapshot;
    const roomKey = snapshot ? toScopedRoomKey(snapshot.group) : null;
    const { busy, code, error, pendingOperation, setPending, setError, setCode } = useRoomHostingState({
        session: arena.session,
        roomId: arena.roomId,
        snapshot
    });
    const creationDisabled = busy || arena.leaving || arena.connectionState !== 'connected';
    const actions = { arena, snapshot, pendingOperation, setPending, setError, setCode };
    const create = (joinMode: GroupJoinMode, directoryListing?: GroupDirectoryListing) =>
        createArena(actions, joinMode, directoryListing);
    const rotate = () => rotateArenaCode(actions);
    const canShare = snapshot &&
        snapshot.members.some((member) =>
            member.principalId === arena.session?.clientId && member.status === 'active' &&
            (member.role === 'owner' || member.role === 'admin')
        );
    return (
        <section className="stack" aria-label="Arena hosting">
            {arena.session && (
                <RoomModerationPanel
                    session={arena.session}
                    rooms={rallar.rooms}
                    serverClock={rallar}
                />
            )}
            <div className="room-actions">
                <button type="button" disabled={creationDisabled} onClick={() => void create('open')}>
                    New Arena
                </button>
                <button type="button" disabled={creationDisabled} onClick={() => void create('open', 'unlisted')}>
                    New unlisted arena
                </button>
                <button type="button" disabled={creationDisabled} onClick={() => void create('code')}>
                    New code arena
                </button>
                <button type="button" disabled={creationDisabled} onClick={() => void create('invite-only')}>
                    New invite-only arena
                </button>
            </div>
            {error && <p role="alert">{error}</p>}
            {canShare && (
                <ArenaRoomSharing
                    key={`${arena.session?.sessionId}:${roomKey}`}
                    snapshot={snapshot}
                    code={code}
                    busy={busy}
                    rotate={rotate}
                />
            )}
        </section>
    );
}

async function createArena(
    input: ArenaHostingOperation,
    joinMode: GroupJoinMode,
    directoryListing?: GroupDirectoryListing
): Promise<void> {
    const { arena, pendingOperation, setPending, setError, setCode } = input;
    const session = rallar.session();
    if (!session) {
        return;
    }
    let pending: RoomHostingPending = { kind: 'creating', sessionKey: toAuthSessionKey(session) };
    pendingOperation.current = pending;
    setPending(pending);
    setError(undefined);
    setCode(undefined);
    try {
        const snapshot = await arena.createArenaRoom(joinMode, directoryListing);
        if (
            pendingOperation.current === pending && snapshot && isCurrentArenaSession(session) && joinMode === 'code'
        ) {
            pending = { kind: 'rotating', sessionKey: toAuthSessionKey(session), room: snapshot.group };
            pendingOperation.current = pending;
            setPending(pending);
            const code = await rallar.rooms.rotateJoinCode(snapshot.group);
            if (pendingOperation.current === pending && isCurrentArenaSession(session)) {
                setCode({ sessionKey: toAuthSessionKey(session), response: code });
            }
        }
    }
    catch (error) {
        if (pendingOperation.current === pending && isCurrentArenaSession(session)) {
            setError(
                error instanceof Error && error.name === 'RallarRoomJoinPartialFailureError'
                    ? 'The arena was created, but connecting failed. Refresh your rooms and select it to retry.'
                    : 'Could not create the arena. Check your connection and try again.'
            );
        }
    }
    finally {
        if (pendingOperation.current === pending) {
            pendingOperation.current = undefined;
            setPending(undefined);
        }
    }
}

async function rotateArenaCode(
    input: ArenaHostingOperation
): Promise<void> {
    const { snapshot, pendingOperation, setPending, setError, setCode } = input;
    if (!snapshot) {
        return;
    }
    const session = rallar.session();
    if (!session) {
        return;
    }
    const pending = { kind: 'rotating', sessionKey: toAuthSessionKey(session), room: snapshot.group } as const;
    pendingOperation.current = pending;
    setPending(pending);
    setError(undefined);
    setCode(undefined);
    try {
        const code = await rallar.rooms.rotateJoinCode(snapshot.group);
        if (pendingOperation.current === pending && isCurrentArenaSession(session)) {
            setCode({ sessionKey: toAuthSessionKey(session), response: code });
        }
    }
    catch {
        if (pendingOperation.current === pending && isCurrentArenaSession(session)) {
            setError('Could not rotate the room code. No new code is available; try again.');
        }
    }
    finally {
        if (pendingOperation.current === pending) {
            pendingOperation.current = undefined;
            setPending(undefined);
        }
    }
}
