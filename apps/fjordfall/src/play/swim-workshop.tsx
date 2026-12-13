import { Fish, Waves } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { copyWorld } from '../library/copy-world.ts';
import { createTerrain } from '../terrain/landscapes.ts';
import { findLagoon } from '../terrain/swimming-water.ts';
import { createWorld, type WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { validateWorld } from '../world/world-file.ts';
import { SwimPreview } from './swim-preview.tsx';
import { swimClearance, type Swimming } from './swim.ts';
import './swim-workshop.css';

interface WorkshopProps {
    readonly studio: Studio;
    readonly item: WorldObject;
}

function prepareIsland({ studio, item }: WorkshopProps) {
    const terrain = createTerrain('Archipelago', 256, 715);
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
    return { island: { ...copy.right, terrain, name: 'Archipelago' }, fish };
}

const steps = ['Bring to life', 'Swim', 'Choose world', 'Release fish'] as const;
export function SwimWorkshop({ studio, item }: WorkshopProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [step, setStep] = useState(0);
    const [speed, setSpeed] = useState(2);
    const [paused, setPaused] = useState(false);
    const [near, setNear] = useState(false);
    const [open, setOpen] = useState(false);
    const prepared = useMemo(() => open ? prepareIsland({ studio, item }) : undefined, [studio, item, open]);
    const world = useMemo(() => {
        if (!prepared?.island) {
            return;
        }
        const swim: Swimming = {
            mode: near ? 'Stay nearby' : 'Free swim',
            personality: 'Curious',
            radius: 6,
            route: []
        };
        return { ...prepared.island, objects: [{ ...prepared.fish, speed, swim }] };
    }, [prepared, speed, near]);
    const issue = prepared?.error ?? (world && validateWorld(world)[0]);
    const view = studio.snapshot();
    async function release() {
        if (!world || issue || studio.snapshot().busy) {
            return;
        }
        await studio.files.switchWorld(world);
        if (studio.snapshot().world.id === world.id) {
            studio.mode('Play');
        }
    }
    return (
        <>
            <button
                onClick={() => {
                    setStep(0);
                    setOpen(true);
                    setPaused(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
                    dialog.current!.showModal();
                }}
            >
                <Waves />Bring to life
            </button>
            <dialog aria-label="Bring to life" className="swim-workshop" ref={dialog} onClose={() => setOpen(false)}>
                <div className="row">
                    <button onClick={() => step ? setStep(step - 1) : dialog.current!.close()}>Back</button>
                    <strong>{steps[step]}</strong>
                    <button onClick={() => dialog.current!.close()}>Cancel</button>
                </div>
                {issue ? <p role="alert">{issue}</p> : world && (
                    <>
                        <div className="swim-window">
                            <SwimPreview world={world} paused={paused} />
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
                                <button className="primary" onClick={() => setStep(3)}>
                                    <Waves />Archipelago
                                </button>
                            </>
                        )}
                        {step === 3 && (
                            <>
                                <span>Archipelago · {world.objects[0].swim.mode}</span>
                                <small>Start on shore. Your original stays in {view.world.name}.</small>
                                {view.notice && <span role="status">{view.notice}</span>}
                                <button
                                    className="primary"
                                    disabled={view.busy || view.status !== 'Saved' || view.draftSaving}
                                    onClick={release}
                                >
                                    Release fish
                                </button>
                            </>
                        )}
                    </>
                )}
            </dialog>
        </>
    );
}
