import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import { Thumbnail } from '../rules/rule-editor.tsx';
import { fjordLandmarks } from '../scene/landscape/landmarks/fjord-landmarks.ts';
import { findSpot } from '../world/find-spot.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { createLandmarkDrawing } from './landmark-drawing.ts';
import './landmark-gallery.css';

export function LandmarkGallery({ studio }: { studio: Studio; }) {
    const [open, setOpen] = useState(false);
    const view = studio.snapshot();
    const disabled = !!(view.busy || view.testing || view.editing || view.multi || view.target ||
        view.partTool || view.terrainTool || view.revision);
    return (
        <>
            <button aria-haspopup="dialog" disabled={disabled} onClick={() => setOpen(true)}>Landmarks</button>
            {open && !disabled && <Gallery studio={studio} close={() => setOpen(false)} />}
        </>
    );
}

function Gallery({ studio, close }: { studio: Studio; close: () => void; }) {
    const dialog = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => dialog.current?.showModal(), []);
    const { world } = studio.snapshot();

    function dismiss() {
        dialog.current?.close();
        close();
    }

    function choose(item: WorldObject) {
        const pending = { ...item, id: studio.nextId() };
        const air = item.id === 'Cloud' || item.id === 'Ruin' || item.id === 'Stream';
        const spot = findSpot(world, { pending }, air ? 'Air' : 'Land');
        dismiss();
        studio.beginCopy(typeof spot === 'string' ? pending : spot);
    }

    return (
        <dialog className="landmark-gallery" aria-label="Landmarks" ref={dialog} onCancel={dismiss}>
            <div className="row">
                <h2>Landmarks</h2>
                <button onClick={dismiss}>Close</button>
            </div>
            <p>Pick a drawing to place. You can paint it or attach your own creation.</p>
            <div className="landmark-shelves">
                {Object.entries(fjordLandmarks).map(([landscape, names]) =>
                    names.length > 0 && (
                        <section key={landscape}>
                            <h3>{landscape}</h3>
                            <div>
                                {names.map((name) => {
                                    const item = createLandmarkDrawing(world, name);
                                    return (
                                        <button key={name} onClick={() => choose(item)}>
                                            <Thumbnail item={item} />
                                            {item.name}
                                        </button>
                                    );
                                })}
                            </div>
                        </section>
                    )
                )}
            </div>
        </dialog>
    );
}
