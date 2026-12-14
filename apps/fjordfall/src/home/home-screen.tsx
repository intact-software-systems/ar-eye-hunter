import { BookOpen, Compass, Image, Pencil, Play, Settings, Users, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { SoundBank } from '../controls/sound-bank.ts';
import { LibraryPanel } from '../library/library-panel.tsx';
import { Together } from '../multiplayer/together.tsx';
import { Thumbnail } from '../rules/rule-editor.tsx';
import { qualities } from '../scene/graphics-quality.ts';
import type { Terrain } from '../terrain/landscapes.ts';
import { starterTerrain } from '../terrain/starter-terrain.ts';
import { WorldChoices } from '../terrain/world-choices.tsx';
import { WorldDesigner } from '../terrain/world-designer.tsx';
import { createObject, createWorld, projectName, type FjordWorld } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { LagoonDemo } from './lagoon-demo.tsx';
import { LagoonLife } from './lagoon-life.tsx';
import lagoon from './lagoon.png';
import './home-screen.css';

type Panel = 'Choose world' | 'My library' | 'Play together' | 'Settings';
interface HomeProps {
    readonly studio: Studio;
    readonly audio: SoundBank;
    readonly enter: () => void;
}
export function HomeScreen({ studio, audio, enter }: HomeProps) {
    const [design, setDesign] = useState(false);
    const [demo, setDemo] = useState(false);
    const [panel, setPanel] = useState<Panel>();
    const dialog = useRef<HTMLDialogElement>(null);
    const view = studio.snapshot();
    const returning = view.worlds.length > 0;
    const locked = view.status !== 'Saved' || view.draftSaving;
    useEffect(() => {
        if (panel) {
            dialog.current?.showModal();
        }
    }, [panel]);
    async function open(world: FjordWorld | string) {
        const id = typeof world === 'string' ? world : world.id;
        if (view.world.id !== id) {
            await studio.files.switchWorld(world);
        }
        if (studio.snapshot().world.id === id) {
            enter();
        }
    }
    function create(terrain: Terrain) {
        void open({ ...createWorld(studio.nextId()), name: projectName(terrain.landscape, view.worlds), terrain });
    }
    function explore() {
        audio.unlock();
        setDemo(true);
    }
    if (demo) {
        return <LagoonDemo studio={studio} audio={audio} close={() => setDemo(false)} />;
    }
    return (
        <main className="home-screen">
            <img className="home-landscape" src={lagoon} alt="Fjordfall lagoon" />
            <LagoonLife still={studio.graphics.level === 0} explore={explore} choose={() => setPanel('Choose world')} />
            <nav className="home-tools" aria-label="Fjordfall tools">
                <button onClick={() => setPanel('Play together')}>
                    <Users />Play together
                </button>
                <button onClick={() => setPanel('My library')}>
                    <BookOpen />My library
                </button>
                <button aria-label="Settings" onClick={() => setPanel('Settings')}>
                    <Settings />
                </button>
            </nav>
            <section className="home-intro">
                <svg className="summits" viewBox="0 0 124 62" aria-hidden>
                    <path d="M4 56L44 14L64 35L91 7L120 39" fill="none" stroke="currentColor" strokeWidth="10" />
                </svg>
                <h1>Fjordfall</h1>
                <button className="primary" onClick={enter}>
                    {returning
                        ? (
                            <>
                                <Play />Continue
                            </>
                        )
                        : (
                            <>
                                <Pencil />Start drawing
                            </>
                        )}
                </button>
                <button onClick={() => setPanel('Choose world')}>
                    <Image />Choose world
                </button>
                <button className="explore" onClick={explore}>
                    <Compass />Explore lagoon
                </button>
            </section>
            {returning && (
                <section className="projects" aria-label="Recent projects">
                    {view.worlds.slice(0, 3).map((slot) => {
                        const item = slot.objects.at(-1) ?? createObject(slot, 'preview', { x: 0, z: 0 });
                        return (
                            <button
                                key={slot.id}
                                disabled={locked && slot.id !== view.world.id}
                                aria-label={'Open ' + slot.name}
                                onClick={() => open(slot.id)}
                            >
                                {item.sketch.grid.some(Boolean) ? <Thumbnail item={item} /> : <Image />}
                                <span>{slot.name}</span>
                            </button>
                        );
                    })}
                </section>
            )}
            {view.notice && (
                <button className="notice" role="alert" onClick={() => studio.message('')}>
                    {view.notice}
                    <X />
                </button>
            )}
            {panel && (
                <dialog
                    ref={dialog}
                    aria-label={panel}
                    onClose={() => {
                        setDesign(false);
                        setPanel(undefined);
                    }}
                >
                    <div className="row">
                        {panel === 'Choose world'
                            ? (
                                <div className="world-modes">
                                    <button aria-pressed={!design} onClick={() => setDesign(false)}>Quick world</button>
                                    <button aria-pressed={design} onClick={() => setDesign(true)}>
                                        Design your world
                                    </button>
                                </div>
                            )
                            : <strong>{panel}</strong>}
                        <button aria-label="Close" onClick={() => dialog.current?.close()}>
                            <X />
                        </button>
                    </div>
                    {panel === 'Choose world' && (
                        <WorldDesigner
                            active={design}
                            quality={studio.graphics.choice}
                            locked={locked}
                            create={create}
                        />
                    )}
                    {panel === 'Choose world' && !design && (
                        <WorldChoices
                            worlds={view.worlds}
                            current={view.world.id}
                            locked={locked}
                            open={(slot) => open(slot.id)}
                            create={(name) => create(starterTerrain(name))}
                        />
                    )}
                    {panel === 'My library' && (
                        <LibraryPanel studio={studio} close={enter} expanded>{null}</LibraryPanel>
                    )}
                    {panel === 'Play together' && <Together studio={studio} expanded />}
                    {panel === 'Settings' && (
                        <label>
                            Graphics quality<select
                                value={studio.graphics.choice}
                                onChange={(event) => {
                                    const choice = qualities.find((name) => name === event.target.value);
                                    if (choice) {
                                        studio.quality(choice);
                                    }
                                }}
                            >
                                {qualities.map((choice) => <option key={choice}>{choice}</option>)}
                            </select>
                        </label>
                    )}
                </dialog>
            )}
        </main>
    );
}
