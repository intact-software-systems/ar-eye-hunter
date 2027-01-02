import { useContext, useEffect, useState } from 'react';
import { renderSVG } from 'uqr';

import { rallar } from '@shared-web/browser/rallar.ts';
import { previewRoomGuestInvitation } from '@shared-web/browser/rooms/entry/temporary-room-creation.ts';
import type { TemporaryGameSeat } from '@shared-web/game/temporary-game-seat.ts';
import { isGroupSpectator } from '@shared/api/group-spectating.ts';
import type { RoomGuestPreview } from '@shared/api/room-guests/temporary-room.ts';

import { GameMessagesContext } from './game-messages.ts';
import { toTemporaryGameLink, type TemporaryGameLink } from './temporary-game-link.ts';

export const privateHostingNotice = 'Host with a temporary account. No sign-up needed.';

const separatePublication =
    'Private invitation · Hidden from discovery. Arena publication is a separate choice for each match.';

interface InvitationPreviewProps {
    readonly invitation: TemporaryGameLink;
    readonly publication?: boolean;
    readonly formatName?: (name: string) => string;
}

export function InvitationPreview({ invitation, publication, formatName }: InvitationPreviewProps) {
    const text = useContext(GameMessagesContext);
    const [preview, setPreview] = useState<RoomGuestPreview | null>();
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
                    setPreview(preview);
                }
            }
        ).catch(() => {
            if (!controller.signal.aborted) {
                setPreview(null);
            }
        });
        return () => controller.abort();
    }, [kind, secret, applicationId, workspaceId, groupId]);
    const message = preview === undefined
        ? text.previewPending
        : preview === null
        ? text.previewUnavailable
        : (formatName?.(preview.displayName) ?? preview.displayName) +
            (preview.availableSeats === null ? '' : ' · ' + text.openSeats(preview.availableSeats));
    return (
        <>
            <p>
                {publication ? separatePublication : text.privateOnly}{' '}
                {kind === 'watch' ? text.watcherAccess : text.playerAccess}
            </p>
            {kind === 'join' && <p>{message}</p>}
        </>
    );
}

export function GameInvitations(
    { seat, publication }: { readonly seat: TemporaryGameSeat; readonly publication?: boolean; }
) {
    const text = useContext(GameMessagesContext);
    const { roomRef, invitationSecret, watchSecret } = seat;
    const invitation = rallar.rooms.session(roomRef).snapshot()?.group.guestInvitation;
    const [removed, setRemoved] = useState(false);
    if (removed) {
        return <p>{text.removed}</p>;
    }
    if (!invitation) {
        return <p>{text.unavailable}</p>;
    }
    const deadline = rallar.compareDeadline(invitation.expiresAtEpochMs);
    const available = deadline === 'before';
    return (
        <>
            {available
                ? <p>{publication ? separatePublication : text.privateOnly}</p>
                : <p>{deadline === 'at-or-after' ? text.expired : text.checkingLinks}</p>}
            {available && invitationSecret && (
                <GameInvitation
                    roomRef={roomRef}
                    kind="join"
                    secret={invitationSecret}
                />
            )}
            {watchSecret && (
                <details>
                    <summary>{available ? text.inviteWatcher : text.manageWatcher}</summary>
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
    const text = useContext(GameMessagesContext);
    const [status, setStatus] = useState<'checking' | 'noWatcher' | 'removalFailed'>();
    async function removeWatcher() {
        setStatus('checking');
        try {
            const room = await rallar.rooms.session(roomRef).refresh();
            const watcher = room.snapshot()?.members.find(isGroupSpectator);
            if (!watcher) {
                setStatus('noWatcher');
                return;
            }
            await rallar.rooms.removeMember(roomRef, watcher.principalId);
            onRemoved();
        }
        catch {
            setStatus('removalFailed');
        }
    }
    return (
        <>
            <p>{text.removalNotice}</p>
            <button disabled={status === 'checking'} onClick={() => void removeWatcher()}>
                {text.removeWatcher}
            </button>
            {status && <p>{text[status]}</p>}
        </>
    );
}

export function GameInvitation(invitation: TemporaryGameLink) {
    const text = useContext(GameMessagesContext);
    const url = toTemporaryGameLink(location.href, invitation.roomRef, invitation);
    const watch = invitation.kind === 'watch';
    const content = (
        <>
            <p>{watch ? text.watcherAccess : text.playerAccess}</p>
            <img
                alt={watch ? text.scanWatch : text.scanJoin}
                width="220"
                height="220"
                src={'data:image/svg+xml,' + encodeURIComponent(renderSVG(url))}
            />
            <label>
                {watch ? text.watchLink : text.privateLink}
                <input readOnly value={url} onFocus={(event) => event.target.select()} />
            </label>
        </>
    );
    return watch ? content : (
        <details>
            <summary>{text.invitePlayers}</summary>
            {content}
        </details>
    );
}
