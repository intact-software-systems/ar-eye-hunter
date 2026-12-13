import { Fish, Waves } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { copyWorld } from '../library/copy-world.ts';
import { createTerrain } from '../terrain/landscapes.ts';
import { findLagoon } from '../terrain/swimming-water.ts';
import { createWorld, type WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { validateWorld } from '../world/world-file.ts';
import { SwimPath } from './swim-path.tsx';
import { SwimPreview } from './swim-preview.tsx';
import { swimClearance, type Swimming, type SwimPoint } from './swim.ts';
import './swim-workshop.css';

interface WorkshopProps {
    readonly studio: Studio;
    readonly item: WorldObject;
}

type Destination = 'Archipelago' | 'Fjordfall';
function prepareIsland({ studio, item }: WorkshopProps, destination: Destination) {
    const terrain = createTerrain(destination, 256, destination === 'Archipelago' ? 715 : 7);
    const lagoon = findLagoon(terrain, swimClearance(item));
    if (!lagoon) {
        return { error: 'This creation needs deeper water. Try a smaller shape.' };
    }
    const source = { ...createWorld(studio.snapshot().world.id), objects: [item] };
    const copy = copyWorld(source, new Map(), () => studio.nextId());
    if (!copy.right) {
        return { error: copy.left };
    }
    const fish = { ...copy.right.objects[0], ...lagoon.water, solid: false };
    return { island: { ...copy.right, terrain, name: destination }, fish };
}

const steps = ['Bring to life', 'Swim', 'Choose world', 'Release fish'] as const;
export function SwimWorkshop({ studio, item }: WorkshopProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [step, setStep] = useState(0);
    const [speed, setSpeed] = useState(2);
    const [paused, setPaused] = useState(false);
    const [near, setNear] = useState(false);
    const [open, setOpen] = useState(false);
    const [destination, setDestination] = useState<Destination>('Archipelago');
    const [route, setRoute] = useState<readonly SwimPoint[]>([]);
    function choose(name: Destination) {
        setDestination(name);
        setRoute([]);
        setStep(3);
    }
    const prepared = useMemo(() => open ? prepareIsland({ studio, item }, destination) : undefined, [
        studio,
        item,
        open,
        destination
    ]);
    const world = useMemo(() => {
        if (!prepared?.island) {
            return;
        }
        const swim: Swimming = {
            mode: route.length ? 'Follow path' : near ? 'Stay nearby' : 'Free swim',
            personality: 'Curious',
            radius: 6,
            route
        };
        return { ...prepared.island, objects: [{ ...prepared.fish, speed, swim }] };
    }, [prepared, speed, near, route]);
    const issue = prepared?.error ?? (world && validateWorld(world)[0]);
    const view = studio.snapshot();
    async function release(play: boolean) {
        if (!world || issue || studio.snapshot().busy) {
            return;
        }
        await studio.files.switchWorld(world);
        if (play && studio.snapshot().world.id === world.id) {
            studio.mode('Play');
        }
    }
    return (
        <>
            <button
                onClick={() => {
                    setStep(0);
                    setRoute([]);
                    setDestination('Archipelago');
                    setOpen(true);
                    setPaused(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
                    dialog.current!.showModal();
                }}
            >
                <Waves />Bring to life
            </button>
            <dialog aria-label="Bring to life" className="swim-workshop" ref={dialog} onClose={() => setOpen(false)}>
                <div className="row">
                    <button
                        onClick={() => {
                            setRoute([]);
                            setDestination('Archipelago');
                            step ? setStep(step - 1) : dialog.current!.close();
                        }}
                    >
                        Back
                    </button>
                    <strong>{steps[step]}</strong>
                    <button onClick={() => dialog.current!.close()}>Cancel</button>
                </div>
                {issue && <p role="alert">{issue}</p>}
                {world && (
                    <>
                        <div className="swim-window">
                            {!issue && <SwimPreview world={world} paused={paused} />}
                            <button onClick={() => setPaused(!paused)}>
                                {paused ? 'Resume preview' : 'Pause preview'}
                            </button>
                        </div>
                        {step === 0 && (
                            <>
                                <span>Give {item.name} a way to move.</span>
                                <button className="primary" onClick={() => setStep(1)}>
                                    <Fish />Swim
                                </button>
                            </>
                        )}
                        {step === 1 && (
                            <>
                                <label>
                                    Speed{' '}
                                    <input
                                        type="range"
                                        min={1}
                                        max={8}
                                        value={speed}
                                        onChange={(event) => setSpeed(event.target.valueAsNumber)}
                                    />
                                    {speed} m/s
                                </label>
                                <div className="row">
                                    <button aria-pressed={!near} onClick={() => setNear(false)}>Free swim</button>
                                    <button aria-pressed={near} onClick={() => setNear(true)}>Stay nearby</button>
                                </div>
                                <button className="primary" onClick={() => setStep(2)}>Choose world</button>
                            </>
                        )}
                        {step === 2 && (
                            <>
                                <span>New world · A sheltered lagoon for your swimmer</span>
                                <button className="primary" onClick={() => choose('Archipelago')}>
                                    <Waves />Archipelago
                                </button>
                                <button onClick={() => choose('Fjordfall')}>New Fjordfall</button>
                            </>
                        )}
                        {step === 3 && (
                            <>
                                <SwimPath fish={world.objects[0]} route={route} change={setRoute} />
                                <span>{destination} · {world.objects[0].swim.mode}</span>
                                <small>Start on shore. Your original stays in {view.world.name}.</small>
                                {view.notice && <span role="status">{view.notice}</span>}
                                <button
                                    className="primary"
                                    disabled={!!issue || view.busy || view.status !== 'Saved' || view.draftSaving}
                                    onClick={() => release(true)}
                                >
                                    Release fish
                                </button>
                                <button
                                    disabled={!!issue || view.busy || view.status !== 'Saved' || view.draftSaving}
                                    onClick={() => release(false)}
                                >
                                    Place and build
                                </button>
                            </>
                        )}
                    </>
                )}
            </dialog>
        </>
    );
}
