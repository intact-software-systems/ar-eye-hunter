import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { StudioNotice } from '../../controls/actions/studio-notice.tsx';
import type { FjordWorld, WorldObject } from '../fjord-world.ts';
import { createLaunchWorld } from '../launch/use-launch-placement.ts';
import { releaseCreation } from '../release-creation.ts';
import { LaunchPreview } from '../release/launch-preview.tsx';
import { prepareWaterPlacement, type Launch } from '../release/launch.ts';
import { canSwitchWorld } from '../studio-view.ts';
import type { Studio } from '../studio.ts';
import './water-destination.css';

interface WaterDestinationProps {
    readonly studio: Studio;
    readonly item: WorldObject;
}

interface WaterPreview {
    readonly trial: Launch;
    readonly source: WorldObject;
    readonly origin: FjordWorld;
}

export function WaterDestination({ studio, item }: WaterDestinationProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [preview, show] = useState<WaterPreview>();
    const view = studio.snapshot();
    if (
        studio.room || view.testing || view.world.game || view.editing || view.placement !== 'new' ||
        view.draft?.id !== item.id || view.companions?.length || item.behavior || item.swim
    ) {
        return null;
    }
    function visit() {
        const result = prepareWaterPlacement({
            source: item,
            destination: createLaunchWorld(studio, 'Archipelago'),
            origin: view.world,
            nextId: studio.nextId,
            gridSnap: studio.gridSnap
        });
        if (typeof result === 'string') {
            studio.message(result);
            return;
        }
        show({ trial: result, source: item, origin: view.world });
        dialog.current?.showModal();
    }
    return (
        <>
            <button disabled={!canSwitchWorld(view) || studio.savingPlacement} onClick={visit}>
                Visit Archipelago
            </button>
            {createPortal(
                <dialog
                    className="water-destination"
                    aria-label="Water in Archipelago"
                    ref={dialog}
                    onClose={() => show(undefined)}
                    onCancel={(event) => {
                        if (studio.savingPlacement) {
                            event.preventDefault();
                        }
                    }}
                >
                    {preview && <WaterVisit studio={studio} {...preview} />}
                </dialog>,
                document.body
            )}
        </>
    );
}

function WaterVisit({ studio, source, origin, trial }: WaterPreview & { readonly studio: Studio; }) {
    const view = studio.snapshot();
    function keep() {
        void releaseCreation(studio, {
            destination: 'Archipelago',
            source,
            model: source,
            world: trial.world,
            item: trial.item,
            play: false,
            waterOrigin: origin
        });
    }
    return (
        <>
            <strong>New world · {trial.world.name}</strong>
            <LaunchPreview trial={trial} studio={studio} />
            <small>Keep a copy on the water. Your drawing stays in {origin.name}.</small>
            <StudioNotice workshop studio={studio} />
            <form method="dialog">
                <button disabled={studio.savingPlacement}>Back</button>
                <button
                    type="button"
                    className="primary"
                    onClick={keep}
                    disabled={!canSwitchWorld(view) || studio.savingPlacement}
                >
                    Keep here
                </button>
            </form>
        </>
    );
}
