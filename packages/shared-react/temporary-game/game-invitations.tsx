import { useEffect, useState } from 'react';
import { renderSVG } from 'uqr';

import { rallar } from '@shared-web/browser/rallar.ts';
import { previewRoomGuestInvitation } from '@shared-web/browser/rooms/entry/temporary-room-creation.ts';
import type { TemporaryGameSeat } from '@shared-web/game/temporary-game-seat.ts';
import { isGroupSpectator } from '@shared/api/group-spectating.ts';

import { toTemporaryGameLink, type TemporaryGameLink } from './temporary-game-link.ts';

export function InvitationPreview({ invitation }: { readonly invitation: TemporaryGameLink; }) {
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
    return <p>{kind === 'watch' ? 'Private · Read-only screen' : message}</p>;
}

export function GameInvitations({ seat }: { readonly seat: TemporaryGameSeat; }) {
    const { roomRef, invitationSecret, watchSecret } = seat;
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
            setStatus('Watcher removed.');
        }
        catch {
            setStatus('Could not remove watcher. Try again.');
        }
    }
    return (
        <>
            {invitationSecret && <GameInvitation roomRef={roomRef} kind="join" secret={invitationSecret} />}
            {watchSecret && (
                <details>
                    <summary>Invite one watcher</summary>
                    <GameInvitation roomRef={roomRef} kind="watch" secret={watchSecret} />
                    <button disabled={status === 'Checking…'} onClick={() => void removeWatcher()}>
                        Remove watcher
                    </button>
                    {status && <p>{status}</p>}
                </details>
            )}
        </>
    );
}

export function GameInvitation(invitation: TemporaryGameLink) {
    const url = toTemporaryGameLink(location.href, invitation.roomRef, invitation);
    const watch = invitation.kind === 'watch';
    const content = (
        <>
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
