import { Fish, Waves } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { designSwimmer, type SwimmerDesign } from '../drawing/swimmer-design.ts';
import { type Swimming, type SwimPoint } from '../play/swim.ts';
import { WorldChoices } from '../terrain/world-choices.tsx';
import { type WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { validateWorld } from '../world/world-file.ts';
import { PersonalityPicker } from './personality-picker.tsx';
import { hasReleaseSite, prepareIsland, releaseDestinations, type Destination } from './prepare-island.ts';
import { moveLoop, ReleaseControls, type ReleasePosition } from './release-position.tsx';
import { SwimPath } from './swim-path.tsx';
import { SwimPreview } from './swim-preview.tsx';
import { SwimmerParts } from './swimmer-parts.tsx';
import './swim-workshop.css';

interface WorkshopProps {
    readonly studio: Studio;
    readonly item: WorldObject;
}

const emptyRoute: readonly SwimPoint[] = [];
const steps = ['Bring to life', 'Swim', 'Choose world', 'Release fish'] as const;
export function SwimWorkshop({ studio, item: source }: WorkshopProps) {
    const [design, setDesign] = useState<SwimmerDesign>();
    const item = useMemo(() => designSwimmer(source, design), [source, design]);
    const dialog = useRef<HTMLDialogElement>(null);
    const [drawingLoop, setDrawingLoop] = useState(false);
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
        setDrawingLoop(!!routes.get(name)?.length);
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
    const destinations = useMemo(
        () => releaseDestinations(view.worlds, view.world, !view.editing && !studio.room),
        [view.worlds, view.world, view.editing, studio.room]
    );
    const checkWater = useMemo(() => (world: typeof view.world) => hasReleaseSite(world, item), [item]);
    async function release(play: boolean) {
        if (!world || !trial || issue || studio.snapshot().busy) {
            return;
        }
        if (typeof destination === 'string') {
            await studio.files.switchWorld(world);
        }
        else if (destination === view.world) {
            if (!await studio.releaseHere(destination, trial.fish)) {
                return;
            }
        }
        else {
            await studio.files.addCreation(destination, trial.fish);
        }
        if (play && studio.snapshot().world.id === world.id) {
            studio.mode('Play', trial.fish.id);
        }
    }
    return (
        <>
            <button
                onClick={() => {
                    setDesign(undefined);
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
                            {!issue && (
                                <SwimPreview
                                    world={world}
                                    paused={paused}
                                    quality={studio.graphics.choice}
                                    placement={step === 3}
                                    editLoop={step === 3 && drawingLoop ? setRoute : undefined}
                                />
                            )}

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
                                <SwimmerParts item={source} design={design} change={setDesign} />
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
                            <WorldChoices
                                worlds={destinations}
                                current={view.world.id}
                                locked={false}
                                open={choose}
                                create={(name) => {
                                    if (name === 'Fjordfall' || name === 'Archipelago') {
                                        choose(name);
                                    }
                                }}
                                checkWater={checkWater}
                            />
                        )}
                        {step === 3 && (
                            <>
                                <ReleaseControls
                                    world={world}
                                    history={trial.history}
                                    sites={trial.sites}
                                    change={(history) => {
                                        setRoute(moveLoop(route, trial.history.at(-1)!, history.at(-1)!));
                                        setPlacements((previous) => new Map(previous).set(destination, history));
                                    }}
                                />
                                <SwimPath
                                    editing={drawingLoop}
                                    setEditing={setDrawingLoop}
                                    fish={trial.fish}
                                    route={route}
                                    change={setRoute}
                                />
                                <span>{world.name} · {trial.fish.swim.mode}</span>
                                <small>
                                    {destination === view.world
                                        ? 'Start on shore. Your original stays in Create.'
                                        : 'Start on shore. Your original stays in ' + view.world.name + '.'}
                                </small>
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
