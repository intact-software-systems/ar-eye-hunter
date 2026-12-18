import { Download } from 'lucide-react';
import { useRef } from 'react';

import type { PlayerInput } from '../controls/input/player-input.ts';
import { downloadWorld } from '../library/world-files.tsx';
import type { Studio } from '../world/studio.ts';
import type { RoomSession } from './room-session.ts';
import './room-copy-actions.css';

interface RoomProps {
    readonly studio: Studio;
    readonly room: RoomSession;
}

interface RoomCopyActionsProps extends RoomProps {
    readonly close: () => void;
}

interface GuestDepartureProps extends RoomProps {
    readonly input: PlayerInput | undefined;
}

export function GuestDeparture({ studio, room, input }: GuestDepartureProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const close = () => {
        input?.clear();
        dialog.current?.close();
    };
    return (
        <>
            <button
                aria-haspopup="dialog"
                onClick={(event) => {
                    input?.clear();
                    event.currentTarget.focus({ preventScroll: true });
                    dialog.current?.showModal();
                }}
            >
                Leave room
            </button>
            <dialog
                className="guest-departure"
                data-block-gameplay
                aria-label="Leave room?"
                ref={dialog}
                onCancel={() => input?.clear()}
                onKeyDown={(event) => event.stopPropagation()}
            >
                <div className="row">
                    <h2>Leave room?</h2>
                    <button onClick={close}>Cancel</button>
                </div>
                <RoomCopyActions studio={studio} room={room} close={close} />
            </dialog>
        </>
    );
}

export function RoomCopyActions({ studio, room, close }: RoomCopyActionsProps) {
    const copy = studio.roomCopyStatus;
    return (
        <section className="room-copy-actions" aria-label="Keep a copy">
            <p>
                {room.offline && 'Connection lost. '}Leaving restores your solo world. Pending drafts are lost. Save or
                export accepted version {room.head.revision} before you leave.
            </p>
            <p>
                Save in Worlds for anyone using this browser profile. Export downloads a file for backup or another
                device.
            </p>
            <div className="row">
                <button
                    className="primary"
                    disabled={room.edits.saving || copy === 'Saving' || copy === 'Saved'}
                    onClick={() => void studio.saveRoomCopy()}
                >
                    {copy === 'Saved' ? 'Saved locally' : copy === 'Saving' ? 'Saving copy…' : 'Save local copy'}
                </button>
                <button disabled={room.edits.saving} onClick={() => downloadWorld(room.head.world)}>
                    <Download />Export
                </button>
            </div>
            {studio.roomCopyNotice && <p role={copy === 'Retry' ? 'alert' : 'status'}>{studio.roomCopyNotice}</p>}
            <button
                disabled={copy === 'Saving'}
                onClick={() => {
                    close();
                    void studio.leave();
                }}
            >
                Leave room
            </button>
        </section>
    );
}
