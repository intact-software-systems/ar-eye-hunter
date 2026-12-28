import { useEffect, useState, type SubmitEvent } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import { watchNearbyRooms } from '@shared-web/browser/rooms/nearby/watch-nearby-rooms.ts';
import type { NearbyRoom } from '@shared/api/nearby/nearby-room.ts';
import { isRoomGuestDisplayName } from '@shared/api/room-guests/invitation.ts';

import { scope } from '../../table-participants.ts';

interface RoomsProps {
    onRequest(handle: string, displayName: string): void;
}

export function NearbyRooms({ onRequest }: RoomsProps) {
    const [rooms, setRooms] = useState<readonly NearbyRoom[]>([]);
    const [failed, setFailed] = useState(false);
    const [selected, setSelected] = useState<string>();
    useEffect(() =>
        watchNearbyRooms({
            scope,
            auth: rallar.auth,
            onChange: (current, error) => {
                setRooms(current);
                setFailed(!!error);
                setSelected((handle) => current.find((room) => room.handle === handle && room.available)?.handle);
            }
        }), []);

    return (
        <>
            <p>Rooms can appear here if they share your public network. Check the room code with your host.</p>
            {rooms.length === 0 && (
                <p role="status">
                    {failed ? 'Nearby search is unavailable.' : 'No nearby rooms yet.'}{' '}
                    Ask your host for a private link.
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

function RequestForm({ handle, onRequest }: RoomsProps & { readonly handle: string; }) {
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
            <label>
                Display name<input name="name" autoComplete="nickname" required maxLength={64} />
            </label>
            {invalidName && <p role="alert">Enter a display name of up to 64 characters.</p>}
            <button className="primary">Request to join</button>
        </form>
    );
}
