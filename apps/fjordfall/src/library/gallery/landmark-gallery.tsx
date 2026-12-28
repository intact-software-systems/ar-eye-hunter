import { ChevronDown, ChevronUp } from 'lucide-react';
import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import { Thumbnail } from '../../rules/target-picker.tsx';
import { fjordLandmarks } from '../../scene/landscape/landmarks/fjord-landmarks.ts';
import {
    createObject,
    type FjordWorld,
    type WorldObject
} from '../../world/fjord-world.ts';
import { findSpot } from '../../world/release/find-spot.ts';
import type { Studio } from '../../world/studio.ts';
import { createMillDelivery, parcelSketch } from '../village/create-mill-delivery.ts';
import { createShellFactory, shellSketch } from '../village/create-shell-factory.ts';
import { createWorkshop } from '../village/create-workshop.ts';
import { createVillageDrawing } from '../village/village-drawing.ts';
import { villageParts } from '../village/village-part.ts';
import { createLandmarkDrawing } from './create-landmark-drawing.ts';
import './landmark-gallery.css';

const examples = {
    Workshop: { build: createWorkshop, hint: 'Select a drawing to paint or move it.' },
    'Delivery line': { build: createMillDelivery, hint: 'Enter the world to send the parcel.' },
    'Shell factory': { build: createShellFactory, hint: 'Enter the world and choose Link factory.' }
};
type VillageExample = keyof typeof examples;

interface VillageShelfProps {
    readonly world: FjordWorld;
    readonly choose: (item: WorldObject) => void;
    readonly addExample: (example: VillageExample) => void;
}

export function LandmarkGallery({ studio }: { studio: Studio; }) {
    const [open, setOpen] = useState(false);
    const view = studio.snapshot();
    const disabled = !!(view.busy || view.testing || view.editing || view.multi || view.target ||
        view.partTool || view.revision);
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
                <VillageShelf
                    world={world}
                    choose={choose}
                    addExample={(example) => {
                        dismiss();
                        addExample(studio, example);
                    }}
                />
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

function addExample(studio: Studio, example: VillageExample) {
    const { world } = studio.snapshot();
    const { build, hint } = examples[example];
    const built = build(world, studio.nextId);
    if (typeof built === 'string') {
        studio.message(built);
    }
    else if (studio.commit(built)) {
        studio.select('');
        studio.message(example + ' added. ' + hint);
    }
}

function VillageShelf({ world, choose, addExample }: VillageShelfProps) {
    const [open, setOpen] = useState(false);
    function illustration(sketch: typeof world.sketch) {
        return <Thumbnail item={createObject({ ...world, sketch }, 'sample', { x: 0, z: 0 })} fit />;
    }
    return (
        <section className="village-shelf">
            <div className="working-builds">
                <button onClick={() => addExample('Workshop')}>
                    <Thumbnail item={createVillageDrawing(world, 'Waterwheel')} fit />Add workshop
                </button>
                {!world.game && (
                    <>
                        <button onClick={() => addExample('Delivery line')}>
                            {illustration(parcelSketch())}Add delivery line
                        </button>
                        <button onClick={() => addExample('Shell factory')}>
                            {illustration(shellSketch())}Add shell factory
                        </button>
                    </>
                )}
            </div>
            <button aria-expanded={open} onClick={() => setOpen(!open)}>
                Village{open ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
            </button>
            {open && (
                <>
                    <p>Borrow a village drawing.</p>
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
