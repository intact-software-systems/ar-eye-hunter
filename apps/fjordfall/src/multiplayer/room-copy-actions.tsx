import { Download } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';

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

interface RoomDepartureProps extends RoomProps {
    readonly home?: () => void;
    readonly children?: ReactNode;
    readonly input: PlayerInput | undefined;
}

export function RoomDeparture({ studio, room, input, home, children }: RoomDepartureProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [open, setOpen] = useState(false);
    function confirmDeparture() {
        close();
        home?.();
    }
    const close = () => {
        input?.clear();
        dialog.current?.close();
    };
    return (
        <>
            <button
                className={home ? 'go-home' : undefined}
                aria-label={home ? 'Home screen' : undefined}
                aria-haspopup="dialog"
                onClick={(event) => {
                    input?.clear();
                    event.currentTarget.focus({ preventScroll: true });
                    setOpen(true);
                    dialog.current?.showModal();
                }}
            >
                {children ?? 'Leave room'}
            </button>
            <dialog
                className="guest-departure"
                data-block-gameplay
                aria-label="Leave room?"
                ref={dialog}
                onClose={() => setOpen(false)}
                onCancel={() => input?.clear()}
                onKeyDown={(event) => event.stopPropagation()}
            >
                <div className="row">
                    <h2>Leave room?</h2>
                    <button onClick={close}>Cancel</button>
                </div>
                {open && <RoomCopyActions studio={studio} room={room} close={confirmDeparture} />}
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
                export accepted version {room.head.revision}
                {room.world !== room.head.world && ' with your latest changes'} before you leave.
            </p>
            <p>
                Save in Worlds for anyone using this browser profile. Export downloads a file for backup or another
                device.
            </p>
            <div className="row">
                <button
                    className="primary"
                    disabled={copy === 'Saving' || copy === 'Saved'}
                    onClick={() => void studio.saveRoomCopy()}
                >
                    {copy === 'Saved' ? 'Saved locally' : copy === 'Saving' ? 'Saving copy…' : 'Save local copy'}
                </button>
                <button onClick={() => downloadWorld(room.world)}>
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
