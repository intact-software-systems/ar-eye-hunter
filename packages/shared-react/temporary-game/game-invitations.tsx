import { useEffect, useState } from 'react';
import { renderSVG } from 'uqr';

import { rallar } from '@shared-web/browser/rallar.ts';
import { previewRoomGuestInvitation } from '@shared-web/browser/rooms/entry/temporary-room-creation.ts';
import type { TemporaryGameSeat } from '@shared-web/game/temporary-game-seat.ts';
import { isGroupSpectator } from '@shared/api/group-spectating.ts';

import { toTemporaryGameLink, type TemporaryGameLink } from './temporary-game-link.ts';

export const privateHostingNotice = 'Host with a temporary account. No sign-up needed.';

const privateOnly = 'Private · Hidden from discovery. Public listing is unavailable for guest games.';
const separatePublication =
    'Private invitation · Hidden from discovery. Arena publication is a separate choice for each match.';
const playerAccess = 'Anyone with this link can preview the room name and open seats, then request entry.';
const watcherAccess = 'Anyone with this link can take the one read-only spot if it’s free.';

export function InvitationPreview(
    { invitation, publication }: { readonly invitation: TemporaryGameLink; readonly publication?: boolean; }
) {
    const [message, setMessage] = useState('Checking invitation…');
    const { kind, secret, roomRef } = invitation;
    const { applicationId, workspaceId, groupId } = roomRef;
    useEffect(() => {
        if (kind === 'watch') {
            return;
        }
        const controller = new AbortController();
        void previewRoomGuestInvitation({ applicationId, workspaceId, groupId }, secret, controller.signal).then(
            (preview) => {
                if (!controller.signal.aborted) {
                    setMessage(
                        preview.displayName +
                            (preview.availableSeats === null ? '' : ' · Open seats: ' + preview.availableSeats)
                    );
                }
            }
        ).catch(() => {
            if (!controller.signal.aborted) {
                setMessage('Preview unavailable');
            }
        });
        return () => controller.abort();
    }, [kind, secret, applicationId, workspaceId, groupId]);
    return (
        <>
            <p>{publication ? separatePublication : privateOnly} {kind === 'watch' ? watcherAccess : playerAccess}</p>
            {kind === 'join' && <p>{message}</p>}
        </>
    );
}

export function GameInvitations(
    { seat, publication }: { readonly seat: TemporaryGameSeat; readonly publication?: boolean; }
) {
    const { roomRef, invitationSecret, watchSecret } = seat;
    const invitation = rallar.rooms.session(roomRef).snapshot()?.group.guestInvitation;
    const [removed, setRemoved] = useState(false);
    if (removed) {
        return <p>Watcher removed. Both links are now invalid.</p>;
    }
    if (!invitation) {
        return <p>Invitations unavailable.</p>;
    }
    const deadline = rallar.compareDeadline(invitation.expiresAtEpochMs);
    const available = deadline === 'before';
    return (
        <>
            {available
                ? <p>{publication ? separatePublication : privateOnly}</p>
                : <p>{deadline === 'at-or-after' ? 'Invitations expired.' : 'Checking invitations…'}</p>}
            {available && invitationSecret && (
                <GameInvitation
                    roomRef={roomRef}
                    kind="join"
                    secret={invitationSecret}
                />
            )}
            {watchSecret && (
                <details>
                    <summary>{available ? 'Invite one watcher' : 'Manage watcher'}</summary>
                    {available && <GameInvitation roomRef={roomRef} kind="watch" secret={watchSecret} />}
                    <WatcherRemoval roomRef={roomRef} onRemoved={() => setRemoved(true)} />
                </details>
            )}
        </>
    );
}

interface WatcherRemovalProps {
    readonly roomRef: TemporaryGameLink['roomRef'];
    readonly onRemoved: () => void;
}

function WatcherRemoval({ roomRef, onRemoved }: WatcherRemovalProps) {
    const [status, setStatus] = useState('');
    async function removeWatcher() {
        setStatus('Checking…');
        try {
            const room = await rallar.rooms.session(roomRef).refresh();
            const watcher = room.snapshot()?.members.find(isGroupSpectator);
            if (!watcher) {
                setStatus('No watcher connected.');
                return;
            }
            await rallar.rooms.removeMember(roomRef, watcher.principalId);
            onRemoved();
        }
        catch {
            setStatus('Could not remove watcher. Try again.');
        }
    }
    return (
        <>
            <p>Removing a watcher invalidates both links. Players already in the game can stay.</p>
            <button disabled={status === 'Checking…'} onClick={() => void removeWatcher()}>
                Remove watcher
            </button>
            {status && <p>{status}</p>}
        </>
    );
}

export function GameInvitation(invitation: TemporaryGameLink) {
    const url = toTemporaryGameLink(location.href, invitation.roomRef, invitation);
    const watch = invitation.kind === 'watch';
    const content = (
        <>
            <p>{watch ? watcherAccess : playerAccess}</p>
            <img
                alt={watch ? 'Scan to watch' : 'Scan to join the private game'}
                width="220"
                height="220"
                src={'data:image/svg+xml,' + encodeURIComponent(renderSVG(url))}
            />
            <label>
                {watch ? 'Watch link' : 'Private link'}
                <input readOnly value={url} onFocus={(event) => event.target.select()} />
            </label>
        </>
    );
    return watch ? content : (
        <details>
            <summary>Invite players</summary>
            {content}
        </details>
    );
}
