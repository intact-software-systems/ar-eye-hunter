import { useState } from 'react';

import type { WorldObject } from '../world/fjord-world.ts';
import { LaunchHeader, LaunchStudio } from '../world/launch-studio.tsx';
import type { Studio } from '../world/studio.ts';
import { MotionPreview } from './motion-preview.tsx';
import { TravelAppearance } from './travel-appearance.tsx';
import { proposeGait, proposeTravel, type Gait, type TravelControl } from './travel-design.ts';

interface TravelWorkshopProps {
    readonly studio: Studio;
    readonly source: WorldObject;
    readonly name: TravelControl | Gait;
    readonly back: () => void;
    readonly cancel: () => void;
}

export function TravelWorkshop({ studio, source, name, back, cancel }: TravelWorkshopProps) {
    const view = studio.snapshot();
    const [original] = useState(source);
    const [model, change] = useState(() =>
        name === 'Fly' || name === 'Drive'
            ? proposeTravel(view.world, original, name)
            : proposeGait(view.world, original, name)
    );
    const [launching, launch] = useState(false);
    const [error, report] = useState('');
    const stale = studio.room || view.mode !== 'Create' || view.draft !== original || view.editing || view.pending ||
        view.revision;
    const locked = !!stale || view.busy || studio.savingPlacement || view.draftSaving || view.status !== 'Saved';
    function keep() {
        if (locked || typeof model === 'string' || studio.selection !== original) {
            return;
        }
        if (studio.update(model)) {
            cancel();
        }
        else {
            report(studio.snapshot().notice || 'Could not save this design.');
        }
    }
    if (launching && typeof model !== 'string') {
        return (
            <LaunchStudio
                studio={studio}
                source={original}
                travel={{ model, kind: name === 'Fly' ? 'Bird' : 'Vehicle' }}
                back={() => launch(false)}
                cancel={cancel}
            />
        );
    }
    return (
        <>
            <LaunchHeader title={name} busy={view.busy} back={back} cancel={cancel} />
            {typeof model === 'string'
                ? <p role="alert">{model}</p>
                : (
                    <div className="recipe-editor">
                        <MotionPreview
                            studio={studio}
                            item={model}
                            choice={name === 'Fly' ? 'Fly' : 'Drive'}
                            label={name + ' preview'}
                        />
                        <div className="recipe-fields">
                            <TravelAppearance name={name} item={model} change={change} />
                            {original.travelDesign?.wheels && model.travelDesign?.gait && (
                                <small>Legs replace wheels on this design.</small>
                            )}
                            {original.travelDesign?.gait && model.travelDesign?.wheels && (
                                <small>Wheels replace legs on this design.</small>
                            )}
                            <small>Keep {name} for later, or choose a world to play with a copy.</small>
                            {(stale || error) && (
                                <small role="alert">{stale ? 'Drawing changed. Reopen Bring to life.' : error}</small>
                            )}
                            <div className="release-actions">
                                <button disabled={locked} onClick={keep}>Keep {name}</button>
                                <button className="primary" disabled={locked} onClick={() => launch(true)}>
                                    Choose world
                                </button>
                            </div>
                        </div>
                    </div>
                )}
        </>
    );
}
