import { ChevronDown, ChevronUp } from 'lucide-react';
import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import { Thumbnail } from '../rules/rule-editor.tsx';
import { fjordLandmarks } from '../scene/landscape/landmarks/fjord-landmarks.ts';
import { findSpot } from '../world/find-spot.ts';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { createLandmarkDrawing } from './landmark-drawing.ts';
import { createWorkshop } from './village/create-workshop.ts';
import { createVillageDrawing } from './village/village-drawing.ts';
import { villageParts } from './village/village-part.ts';
import './landmark-gallery.css';

interface VillageShelfProps {
    readonly world: FjordWorld;
    readonly choose: (item: WorldObject) => void;
    readonly addWorkshop: () => void;
}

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

    function addWorkshop() {
        const workshop = createWorkshop(world, () => studio.nextId());
        dismiss();
        if (typeof workshop === 'string') {
            studio.message(workshop);
        }
        else if (studio.commit(workshop)) {
            studio.select('');
            studio.message('Workshop added. Select a drawing to paint or move it.');
        }
    }

    return (
        <dialog className="landmark-gallery" aria-label="Landmarks" ref={dialog} onCancel={dismiss}>
            <div className="row">
                <h2>Landmarks</h2>
                <button onClick={dismiss}>Close</button>
            </div>
            <p>Pick a drawing to place. You can paint it or attach your own creation.</p>
            <div className="landmark-shelves">
                <VillageShelf world={world} choose={choose} addWorkshop={addWorkshop} />
                {Object.entries(fjordLandmarks).map(([landscape, names]) =>
                    names.length > 0 && (
                        <section key={landscape}>
                            <h3>{landscape}</h3>
                            <Drawings items={names.map((name) => createLandmarkDrawing(world, name))} choose={choose} />
                        </section>
                    )
                )}
            </div>
        </dialog>
    );
}

function VillageShelf({ world, choose, addWorkshop }: VillageShelfProps) {
    const [open, setOpen] = useState(false);
    return (
        <section className="village-shelf">
            <button aria-expanded={open} onClick={() => setOpen(!open)}>
                Village{open ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
            </button>
            {open && (
                <>
                    <p>Add a complete workshop on clear land or borrow one drawing below.</p>
                    <button className="primary" onClick={addWorkshop}>Add workshop</button>
                    <Drawings items={villageParts.map((part) => createVillageDrawing(world, part))} choose={choose} />
                </>
            )}
        </section>
    );
}

function Drawings({ items, choose }: { items: readonly WorldObject[]; choose: (item: WorldObject) => void; }) {
    return (
        <div>
            {items.map((item) => (
                <button key={item.id} onClick={() => choose(item)}>
                    <Thumbnail item={item} />
                    {item.name}
                </button>
            ))}
        </div>
    );
}
