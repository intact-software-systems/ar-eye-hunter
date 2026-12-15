import { useEffect, useRef, useState } from 'react';

import { createSketch, type Sketch } from '../drawing/extrusion.ts';
import { QuickSketch } from '../drawing/quick-sketch.tsx';
import { starter, starterPatterns } from '../drawing/starters.ts';
import { versionHeads, type LibraryVersion } from '../library/library-version.ts';
import { Thumbnail } from '../rules/rule-editor.tsx';
import { createObject, createWorld, projectName, type WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { createAdventure, type Adventure, type AdventurePower } from './create-adventure.ts';
import './adventures.css';

interface AdventuresProps {
    readonly studio: Studio;
    readonly enter?: () => void;
}

export function Adventures({ studio, enter }: AdventuresProps) {
    const [open, show] = useState(false);
    if (studio.room) {
        return null;
    }
    return (
        <>
            <button onClick={() => show(true)}>Adventures</button>
            {open && <AdventureChooser studio={studio} enter={enter} close={() => show(false)} />}
        </>
    );
}

interface ChooserProps extends AdventuresProps {
    readonly close: () => void;
}

function AdventureChooser({ studio, enter, close }: ChooserProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [adventure, choose] = useState<Adventure>();
    const [drawing, draw] = useState<Sketch>();
    const [source, take] = useState<WorldObject>();
    const [list, browse] = useState<'My creations' | 'In this world'>();
    const { world } = studio.snapshot();
    useEffect(() => {
        dialog.current?.showModal();
    }, []);
    function back() {
        if (source) {
            take(undefined);
        }
        else if (list) {
            browse(undefined);
        }
        else if (drawing) {
            draw(undefined);
        }
        else {
            choose(undefined);
        }
    }
    function useSketch(sketch: Sketch, name: string) {
        const item = createObject({ ...world, sketch }, 'drawing', { x: 0, z: 0 });
        take({ ...item, name });
    }
    return (
        <dialog ref={dialog} className="adventure-chooser" aria-label="Adventures" onClose={close}>
            <div className="row">
                {adventure && <button onClick={back}>Back</button>}
                <strong>{adventure ?? 'Adventures'}</strong>
                <button onClick={close}>Cancel</button>
            </div>
            {!adventure ? <Missions choose={choose} /> : source
                ? <PrepareRide studio={studio} enter={enter} adventure={adventure} source={source} />
                : drawing
                ? (
                    <QuickSketch
                        sketch={drawing}
                        change={draw}
                        label="Use drawing"
                        next={() => useSketch(drawing, 'My ride')}
                    />
                )
                : list === 'My creations'
                ? <SavedRides studio={studio} take={take} />
                : list
                ? world.objects.map((item) => (
                    <button key={item.id} onClick={() => take(item)}>
                        <Thumbnail item={item} />
                        {item.name}
                    </button>
                ))
                : (
                    <RideChoices
                        studio={studio}
                        adventure={adventure}
                        draw={draw}
                        take={take}
                        browse={browse}
                        useSketch={useSketch}
                    />
                )}
        </dialog>
    );
}

function Missions({ choose }: { readonly choose: (name: Adventure) => void; }) {
    return (
        <>
            <p>Make a ride for a mission. Each adventure gets its own world.</p>
            <button className="mission-card" aria-label="Rescue" onClick={() => choose('Rescue')}>
                <svg viewBox="0 0 160 96" aria-hidden="true">
                    <path fill="#86cce3" d="M0 0h160v96H0z" />
                    <path fill="#3d787e" d="M0 42 32 8 75 52 116 19 160 50v46H0z" />
                    <path fill="#e4faff" d="M17 24 32 8 51 28 33 21 27 25z" />
                    <path fill="#177e99" d="M0 54h160v42H0z" />
                    <path fill="#fd965e" d="M0 37h160v8H0zm14 8h8v20h-8zm116 0h8v20h-8z" />
                    <path fill="#ffd362" d="m52 61-20-10v31l20-10q33 24 65-6-27-30-65-5" />
                    <circle fill="#132e40" cx="99" cy="62" r="4" />
                </svg>
                <span>
                    <strong>Rescue</strong>Bring a stranded trout home across the bridge.
                </span>
            </button>
            <button
                className="mission-card"
                aria-label="The Lost Lighthouse"
                onClick={() => choose('The Lost Lighthouse')}
            >
                <svg viewBox="0 0 160 96" aria-hidden="true">
                    <path fill="#193655" d="M0 0h160v96H0z" />
                    <circle fill="#f5e5b4" cx="35" cy="24" r="12" />
                    <path fill="#225379" d="M0 60 44 35 96 65 142 37 160 61v35H0z" />
                    <path fill="#238b9a" d="M0 71h160v25H0z" />
                    <path fill="#123648" d="M51 84 78 66h45l24 18z" />
                    <path fill="#fff8dd" d="M94 26h17l7 48H87z" />
                    <path fill="#ef644e" d="M91 42h23l2 12H89zM87 15 102 5l15 10zm0 10h31v5H87z" />
                    <path fill="#ffcd63" d="M94 16h17v9H94zM98 62h8v12h-8z" />
                    <path fill="#ffdb81" opacity=".5" d="M94 16v9L0 59V40z" />
                </svg>
                <span>
                    <strong>The Lost Lighthouse</strong>Carry a Sunstone across the water and bring the light back.
                </span>
            </button>
        </>
    );
}
interface PrepareProps extends AdventuresProps {
    readonly adventure: Adventure;
    readonly source: WorldObject;
}
function PrepareRide({ studio, enter, adventure, source }: PrepareProps) {
    const surface = adventure === 'Rescue' ? 'Drive' : 'Boat';
    const [power, equip] = useState<AdventurePower>(surface);
    const [issue, report] = useState('');
    const view = studio.snapshot();
    const locked = view.busy || view.status !== 'Saved' || view.draftSaving;
    async function start() {
        if (locked || studio.snapshot() !== view || studio.room) {
            return;
        }
        const fresh = { ...createWorld(studio.nextId()), name: projectName(adventure, view.worlds) };
        const result = createAdventure({ world: fresh, source, adventure, power });
        if (!result.right) {
            report(result.left!);
            return;
        }
        await studio.files.switchWorld(result.right);
        if (studio.snapshot().world.id === fresh.id) {
            studio.mode('Play', 'ride');
            enter?.();
        }
    }
    return (
        <>
            <div className="mission-ride">
                <Thumbnail item={source} />
                <strong>{source.name}</strong>
            </div>
            <div className="row">
                <button aria-pressed={power === surface} onClick={() => equip(surface)}>{surface}</button>
                <button aria-pressed={power === 'Fly'} onClick={() => equip('Fly')}>Fly</button>
            </div>
            <p>
                {adventure === 'Rescue'
                    ? 'Pick up the trout, pass the blue gate and reach the bridge.'
                    : 'Collect the Sunstone, cross the sea gate and touch the lantern at the pier.'}{' '}
                {power === 'Fly' && 'Stay low when flying.'}
            </p>
            <small>
                Only the copy changes. We fit it to the course and give it new controls, default physics and no rules of
                its own.
            </small>
            {issue && <p role="alert">{issue}</p>}
            <button className="primary" disabled={locked} onClick={() => void start()}>Start adventure</button>
        </>
    );
}
interface ChoicesProps {
    readonly adventure: Adventure;
    readonly studio: Studio;
    readonly draw: (sketch: Sketch) => void;
    readonly take: (source: WorldObject) => void;
    readonly browse: (section: 'My creations' | 'In this world') => void;
    readonly useSketch: (sketch: Sketch, name: string) => void;
}
function RideChoices({ studio, adventure, draw, take, browse, useSketch }: ChoicesProps) {
    const { world, draft } = studio.snapshot();
    const vehicle = adventure === 'Rescue' ? 'Car' : 'Boat';
    return (
        <>
            <p>What will you take? Your original stays here.</p>
            <button className="primary" onClick={() => draw(createSketch())}>Draw something new</button>
            {world.sketch.grid.some(Boolean) && (
                <button onClick={() => useSketch(world.sketch, 'My drawing')}>My drawing</button>
            )}
            {draft && (
                <button onClick={() => take(draft)}>
                    <Thumbnail item={draft} />My 3D draft
                </button>
            )}
            {!!world.objects.length && <button onClick={() => browse('In this world')}>In this world</button>}
            <button onClick={() => browse('My creations')}>My creations</button>
            <button onClick={() => useSketch(starter(starterPatterns[vehicle]), vehicle)}>Use starter</button>
        </>
    );
}

function SavedRides({ studio, take }: { readonly studio: Studio; readonly take: (item: WorldObject) => void; }) {
    const [versions, loaded] = useState<LibraryVersion[]>([]);
    const [message, report] = useState('Opening My creations…');
    useEffect(() => {
        let active = true;
        void studio.files.readVersions().then((result) => {
            if (!active) {
                return;
            }
            result.fold(report, (entries) => {
                const rides = versionHeads(entries).filter((entry) =>
                    entry.kind === 'Draft' || entry.kind === 'Creation'
                );
                loaded(rides);
                report(rides.length ? '' : 'Save a creation in My library first, or go back and draw a ride.');
            });
        });
        return () => {
            active = false;
        };
    }, [studio]);
    return (
        <>
            {message && <p role="status">{message}</p>}
            {versions.map(({ world, id, folder }) => {
                const item = world.objects[0];
                return (
                    <button key={id} onClick={() => take(item)}>
                        <Thumbnail item={item} />
                        {item.name}
                        <small>{folder}</small>
                    </button>
                );
            })}
        </>
    );
}
