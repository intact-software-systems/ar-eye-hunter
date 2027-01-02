import { Globe } from 'lucide-react';
import { useRef, useState } from 'react';

import { WorkshopFeedback } from '../../controls/actions/studio-notice.tsx';
import { savedWorldTitle } from '../../terrain/favourites/world-favourites.ts';
import type { WorldObject } from '../fjord-world.ts';
import type { LaunchKind } from '../release/launch.ts';
import type { Studio } from '../studio.ts';
import { LaunchStudio } from './launch-studio.tsx';

interface DestinationProps {
    readonly item: WorldObject;
    readonly studio: Studio;
}

function destinationKind(item: WorldObject): LaunchKind {
    const enabled = item.abilities?.enabled;
    if (enabled?.includes('Fly')) {
        return 'Bird';
    }
    if (enabled?.includes('Drive')) {
        return 'Vehicle';
    }
    if (enabled?.includes('Float')) {
        return 'Boat';
    }
    return 'Building';
}

export function WorkshopDestination({ studio, item }: DestinationProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [open, show] = useState(false);
    const { world, worlds, busy, pending, revision, testing } = studio.snapshot();
    if (studio.room || testing || revision || world.game || item.swim || item.behavior) {
        return null;
    }
    const { label, number } = savedWorldTitle(worlds, world);
    function close() {
        if (!studio.savingPlacement) {
            dialog.current?.close();
        }
    }
    return (
        <>
            <button
                className="choose-destination"
                disabled={busy || !!pending}
                aria-label={'Change world · ' + label}
                aria-haspopup="dialog"
                onClick={() => {
                    show(true);
                    dialog.current?.showModal();
                }}
            >
                <Globe aria-hidden="true" />
                <span>{world.name}</span>
                {number && <small className="save-number">{number}</small>}
                Change
            </button>
            <dialog
                className="swim-workshop"
                aria-label="Choose world"
                ref={dialog}
                onClose={() => show(false)}
                onCancel={(event) => {
                    event.preventDefault();
                    close();
                }}
            >
                {open && (
                    <WorkshopFeedback studio={studio} localAlert={false}>
                        <LaunchStudio
                            studio={studio}
                            source={item}
                            travel={{ kind: destinationKind(item), model: item }}
                            back={close}
                            cancel={close}
                        />
                    </WorkshopFeedback>
                )}
            </dialog>
        </>
    );
}
