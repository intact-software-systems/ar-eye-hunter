import { Fish, Waves } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { copyWorld } from '../library/copy-world.ts';
import { swimClearance, type Swimming, type SwimPoint } from '../play/swim.ts';
import { createTerrain } from '../terrain/landscapes.ts';
import { lagoonSites } from '../terrain/swimming-water.ts';
import { createWorld, type FjordWorld, type WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { validateWorld } from '../world/world-file.ts';
import { PersonalityPicker } from './personality-picker.tsx';
import { moveLoop, ReleaseControls, type ReleasePosition } from './release-position.tsx';
import { SwimPath } from './swim-path.tsx';
import { SwimPreview } from './swim-preview.tsx';
import './swim-workshop.css';

interface WorkshopProps {
    readonly studio: Studio;
    readonly item: WorldObject;
}

type Destination = 'Archipelago' | 'Fjordfall' | FjordWorld;
const emptyRoute: readonly SwimPoint[] = [];
function prepareIsland({ studio, item }: WorkshopProps, destination: Destination) {
    const terrain = typeof destination === 'string'
        ? createTerrain(destination, 256, destination === 'Archipelago' ? 715 : 7)
        : destination.terrain;
    if (!terrain) {
        return { error: 'Choose a landscape with water.' };
    }
    const occupied = typeof destination === 'string'
        ? []
        : destination.objects.map((other) => ({ x: other.x, z: other.z, radius: swimClearance(other).radius }));
    const sites = lagoonSites(terrain, swimClearance(item), occupied);
    if (!sites.length) {
        return { error: 'This creation needs deeper water. Try a smaller shape.' };
    }
    const source = { ...createWorld(studio.snapshot().world.id), objects: [item] };
    const copy = copyWorld(source, new Map(), () => studio.nextId());
    if (!copy.right) {
        return { error: copy.left };
    }
    const fish = { ...copy.right.objects[0], ...sites[0].water, solid: false };
    return {
        sites,
        island: typeof destination === 'string'
            ? { ...copy.right, terrain, name: destination, objects: [] }
            : destination,
        fish
    };
}

const steps = ['Bring to life', 'Swim', 'Choose world', 'Release fish'] as const;
export function SwimWorkshop({ studio, item }: WorkshopProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [step, setStep] = useState(0);
    const [personality, setPersonality] = useState<Swimming['personality']>('Curious');
    const [speed, setSpeed] = useState(2);
    const [paused, setPaused] = useState(false);
    const [near, setNear] = useState(false);
    const [open, setOpen] = useState(false);
    const [destination, setDestination] = useState<Destination>('Archipelago');
    const [placements, setPlacements] = useState(new Map<Destination, readonly ReleasePosition[]>());
    const [routes, setRoutes] = useState(new Map<Destination, readonly SwimPoint[]>());
    const route = step === 3 ? routes.get(destination) ?? emptyRoute : emptyRoute;
    function setRoute(points: readonly SwimPoint[]) {
        setRoutes((previous) => new Map(previous).set(destination, points));
    }
    function choose(name: Destination) {
        setDestination(name);
        setStep(3);
    }
    const prepared = useMemo(() => open ? prepareIsland({ studio, item }, destination) : undefined, [
        studio,
        item,
        open,
        destination
    ]);
    const trial = useMemo(() => {
        if (!prepared?.island) {
            return;
        }
        const swim: Swimming = {
            mode: route.length ? 'Follow path' : near ? 'Stay nearby' : 'Free swim',
            personality,
            radius: 6,
            route
        };
        const history = (step === 3 && placements.get(destination)) ||
            [{ ...prepared.sites[0].water, site: 0, turns: prepared.fish.turns }];
        const { x, z, turns } = history.at(-1)!;
        const fish = { ...prepared.fish, x, z, turns, speed, swim };
        return {
            history,
            sites: prepared.sites,
            fish,
            world: { ...prepared.island, objects: [...prepared.island.objects, fish] }
        };
    }, [prepared, speed, near, route, personality, step, placements, destination]);
    const world = trial?.world;
    const issue = prepared?.error ?? (world && validateWorld(world)[0]);
    const view = studio.snapshot();
    async function release(play: boolean) {
        if (!world || !trial || issue || studio.snapshot().busy) {
            return;
        }
        if (typeof destination === 'string') {
            await studio.files.switchWorld(world);
        }
        else {
            await studio.files.addCreation(destination, trial.fish);
        }
        if (play && studio.snapshot().world.id === world.id) {
            studio.mode('Play');
        }
    }
    return (
        <>
            <button
                onClick={() => {
                    setStep(0);
                    setRoutes(new Map());
                    setPlacements(new Map());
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
                {world && trial && (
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
                                <PersonalityPicker value={personality} choose={setPersonality} />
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
                                {view.worlds.filter((slot) => slot.terrain && !slot.game && slot.id !== view.world.id)
                                    .map((slot) => (
                                        <button key={slot.id} onClick={() => choose(slot)}>
                                            {slot.name} · {slot.objects.length}{' '}
                                            {slot.objects.length === 1 ? 'object' : 'objects'}
                                        </button>
                                    ))}
                            </>
                        )}
                        {step === 3 && (
                            <>
                                <ReleaseControls
                                    history={trial.history}
                                    sites={trial.sites}
                                    change={(history) => {
                                        setRoute(moveLoop(route, trial.history.at(-1)!, history.at(-1)!));
                                        setPlacements((previous) => new Map(previous).set(destination, history));
                                    }}
                                />
                                <SwimPath fish={trial.fish} route={route} change={setRoute} />
                                <span>{world.name} · {trial.fish.swim.mode}</span>
                                <small>Start on shore. Your original stays in {view.world.name}.</small>
                                {view.notice && <span role="status">{view.notice}</span>}
                                <div className="release-actions">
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
                                </div>
                            </>
                        )}
                    </>
                )}
            </dialog>
        </>
    );
}
