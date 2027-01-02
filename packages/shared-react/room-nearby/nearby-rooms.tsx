import { useEffect, useState, type SubmitEvent } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import { watchNearbyRooms } from '@shared-web/browser/rooms/nearby/watch-nearby-rooms.ts';
import type { NearbyRoom } from '@shared/api/nearby/nearby-room.ts';
import { isRoomGuestDisplayName } from '@shared/api/room-guests/invitation.ts';
import type { StateScope } from '@shared/api/state-types.ts';

interface RoomsProps {
    readonly scope: StateScope;
    /** What the screen calls the rooms, such as “tables”. */
    readonly subjects: string;
    onRequest(handle: string, displayName: string): void;
}

export function NearbyRooms({ scope, subjects, onRequest }: RoomsProps) {
    const { applicationId, workspaceId } = scope;
    const [rooms, setRooms] = useState<readonly NearbyRoom[]>([]);
    const [failed, setFailed] = useState(false);
    const [selected, setSelected] = useState<string>();
    useEffect(() =>
        watchNearbyRooms({
            scope: { applicationId, workspaceId },
            auth: rallar.auth,
            onChange: (current, error) => {
                setRooms(current);
                setFailed(!!error);
                setSelected((handle) => current.find((room) => room.handle === handle && room.available)?.handle);
            }
        }), [applicationId, workspaceId]);

    return (
        <>
            <p>
                {subjects.charAt(0).toUpperCase() + subjects.slice(1)}{' '}
                on your internet connection appear here when their host lets people nearby find them.
            </p>
            <p>Looking shows you to nobody. The host sees your name only when you ask to join.</p>
            {rooms.length === 0 && (
                <p role="status">
                    {failed
                        ? `Cannot look for ${subjects} right now.`
                        : `No ${subjects} nearby yet. Put both devices on the same Wi-Fi, without a VPN.`}{' '}
                    You can always join with the host’s link.
                </p>
            )}
            <ul>
                {rooms.map(({ handle, label, available }) => (
                    <li key={handle}>
                        <button
                            className="nearby-row"
                            type="button"
                            aria-pressed={selected === handle}
                            disabled={!available}
                            onClick={() => setSelected(handle)}
                        >
                            <bdi>{label}</bdi>
                            {!available && 'Full'}
                            <code>{handle.slice(0, 6)}</code>
                        </button>
                    </li>
                ))}
            </ul>
            {selected && <RequestForm handle={selected} onRequest={onRequest} />}
        </>
    );
}

function RequestForm({ handle, onRequest }: Pick<RoomsProps, 'onRequest'> & { readonly handle: string; }) {
    const [invalidName, setInvalidName] = useState(false);
    function request(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault();
        const displayName = String(new FormData(event.currentTarget).get('name')).trim();
        if (!isRoomGuestDisplayName(displayName)) {
            setInvalidName(true);
        }
        else {
            onRequest(handle, displayName);
        }
    }

    return (
        <form onSubmit={request}>
            <p>
                Check that your host has the code <code>{handle.slice(0, 6)}</code>
            </p>
            <label>
                Display name<input name="name" autoComplete="nickname" required maxLength={64} />
            </label>
            {invalidName && <p role="alert">Enter a display name of up to 64 characters.</p>}
            <button className="primary">Request to join</button>
        </form>
    );
}
