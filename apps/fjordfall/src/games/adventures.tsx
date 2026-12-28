import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type ReactNode,
    type RefObject
} from 'react';

import {
    PanelStep,
    usePanelStep,
    type PanelOrigin
} from '../controls/actions/panel-step.tsx';
import { createSketch, type Sketch } from '../drawing/extrusion.ts';
import { starter, starterPatterns } from '../drawing/guide/starters.ts';
import { QuickSketch } from '../drawing/quick-sketch.tsx';
import { versionHeads, type LibraryVersion } from '../library/library-version.ts';
import { Thumbnail } from '../rules/target-picker.tsx';
import {
    createObject,
    type FjordWorld,
    type WorldObject
} from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import type { Adventure } from './create-adventure.ts';
import { FantasyMissions } from './fantasy/fantasy-missions.tsx';
import { journeyFor } from './fantasy/journey-for.ts';
import { PrepareRide, useAdventureLaunch } from './prepare-ride.tsx';
import './adventures.css';

interface AdventuresProps {
    readonly studio: Studio;
    readonly enter?: () => void;
}

export function Adventures({ studio, enter }: AdventuresProps) {
    const { origin, open, close } = usePanelStep();
    if (studio.room) {
        return null;
    }
    return (
        <>
            <button onClick={open}>Adventures</button>
            {origin && <AdventureChooser studio={studio} enter={enter} origin={origin} close={close} />}
        </>
    );
}

interface ChooserProps extends AdventuresProps {
    readonly initial?: Adventure;
    readonly origin: PanelOrigin;
    readonly close: () => void;
}

interface AdventureStepProps {
    readonly active: boolean;
    readonly back: RefObject<HTMLButtonElement | null>;
    readonly children: ReactNode;
}

function AdventureStep({ active, back, children }: AdventureStepProps) {
    const launcher = useRef<HTMLButtonElement | null>(null);
    const scroll = useRef(0);
    useLayoutEffect(() => {
        if (!active) {
            back.current?.focus();
            return;
        }
        const button = launcher.current;
        const panel = button?.closest('dialog');
        if (button && panel) {
            panel.scrollTop = scroll.current;
            button.focus({ preventScroll: true });
        }
    }, [active, back]);
    return (
        <div
            className="adventure-step"
            style={{ display: active ? 'contents' : 'none' }}
            onClickCapture={({ target }) => {
                if (target instanceof Element) {
                    launcher.current = target.closest('button');
                    scroll.current = target.closest('dialog')?.scrollTop ?? 0;
                }
            }}
        >
            {children}
        </div>
    );
}

function useRideChoice(studio: Studio, initial: Adventure | undefined) {
    const [adventure, choose] = useState<Adventure | undefined>(initial);
    const [drawing, draw] = useState<Sketch>();
    const [source, take] = useState<WorldObject>();
    const [list, browse] = useState<'My creations' | 'In this world'>();
    const { world } = studio.snapshot();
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
    function chooseSketch(sketch: Sketch, name: string) {
        take(toRide(world, sketch, name));
    }
    return { adventure, choose, drawing, draw, source, take, list, browse, world, back, chooseSketch };
}

function AdventureChooser({ studio, enter, close, origin, initial }: ChooserProps) {
    const backButton = useRef<HTMLButtonElement>(null);
    const [pending, setPending] = useState(false);
    const { adventure, choose, drawing, draw, source, take, list, browse, world, back, chooseSketch } = useRideChoice(
        studio,
        initial
    );
    function startPlaying() {
        close();
        enter?.();
    }
    const launch = { studio, pending, setPending, startPlaying };
    const ready = useAdventureLaunch(launch);
    const goBack = initial && !source && !drawing && !list ? close : back;
    return (
        <PanelStep origin={origin} label="Adventures" className="adventure-chooser" pending={pending} close={close}>
            <div className="row">
                {adventure && <button ref={backButton} disabled={pending} onClick={goBack}>Back</button>}
                <strong role="status">{pending ? 'Saving…' : adventure ?? 'Adventures'}</strong>
                <button disabled={pending} onClick={close}>Cancel</button>
            </div>
            <AdventureStep active={!adventure} back={backButton}>
                <Missions choose={choose} />
            </AdventureStep>
            {adventure && (
                <AdventureStep active={!drawing && !list && !source} back={backButton}>
                    <RideChoices
                        {...{ studio, adventure, draw, take, browse, chooseSketch, pending }}
                        ready={initial ? ready : undefined}
                    />
                </AdventureStep>
            )}
            {drawing && (
                <AdventureStep active={!source} back={backButton}>
                    <QuickSketch
                        sketch={drawing}
                        change={draw}
                        label="Use drawing"
                        next={() => chooseSketch(drawing, 'My ride')}
                    />
                </AdventureStep>
            )}
            {list && (
                <AdventureStep active={!source} back={backButton}>
                    {list === 'My creations'
                        ? <SavedRides studio={studio} take={take} />
                        : <WorldRides objects={world.objects} take={take} />}
                </AdventureStep>
            )}
            {source && adventure && <PrepareRide {...launch} adventure={adventure} source={source} />}
        </PanelStep>
    );
}

function WorldRides(
    { objects, take }: { readonly objects: readonly WorldObject[]; readonly take: (item: WorldObject) => void; }
) {
    return objects.map((item) => (
        <button key={item.id} onClick={() => take(item)}>
            <Thumbnail item={item} />
            {item.name}
        </button>
    ));
}

function toRide(world: FjordWorld, sketch: Sketch, name: string): WorldObject {
    return { ...createObject({ ...world, sketch }, 'drawing', { x: 0, z: 0 }), name };
}

const featured = [
    {
        name: 'Rescue',
        title: 'Rescue in a car',
        goal: 'Bring the stranded trout home.',
        vehicle: 'Car',
        power: 'Drive',
        art: (
            <svg viewBox="0 0 160 96" aria-hidden="true">
                <path fill="#86cce3" d="M0 0h160v96H0z" />
                <path fill="#3d787e" d="M0 42 32 8 75 52 116 19 160 50v46H0z" />
                <path fill="#e4faff" d="M17 24 32 8 51 28 33 21 27 25z" />
                <path fill="#177e99" d="M0 54h160v42H0z" />
                <path fill="#fd965e" d="M0 37h160v8H0zm14 8h8v20h-8zm116 0h8v20h-8z" />
                <path fill="#ffd362" d="m52 61-20-10v31l20-10q33 24 65-6-27-30-65-5" />
                <circle fill="#132e40" cx="99" cy="62" r="4" />
            </svg>
        )
    },
    {
        name: 'The Lost Lighthouse',
        title: 'The Lost Lighthouse by boat',
        goal: 'Carry a Sunstone to relight the beacon.',
        vehicle: 'Boat',
        power: 'Boat',
        art: (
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
        )
    },
    {
        name: 'The Broken Bridge',
        title: 'The Broken Bridge by plane',
        goal: 'Fly a parcel across the gap.',
        vehicle: 'Plane',
        power: 'Fly',
        art: (
            <svg viewBox="0 0 160 96" aria-hidden="true">
                <path fill="#98d7ed" d="M0 0h160v96H0z" />
                <path fill="#306975" d="M0 47 39 8 89 54 126 21 160 58v38H0z" />
                <path fill="#178ba8" d="M0 56h160v40H0z" />
                <path fill="#cd814a" d="M0 51h54v11H0zm106 0h54v11h-54zM31 62h10v20H31zm90 0h10v20h-10z" />
                <path fill="#ffcf56" d="M64 20h32v28H64z" />
                <path fill="#e6644a" d="M76 20h8v28h-8zM64 28h32v6H64z" />
            </svg>
        )
    }
] as const;

type FeaturedMission = typeof featured[number];

function startFeatured(mission: FeaturedMission, world: FjordWorld, launch: ReturnType<typeof useAdventureLaunch>) {
    const { name, vehicle, power } = mission;
    const ride = toRide(world, starter(starterPatterns[vehicle]), vehicle);
    void launch.start(name, ride, { power, rocky: false });
}

interface FeaturedProps {
    readonly studio: Studio;
    readonly enter: () => void;
    readonly pending: boolean;
    readonly setPending: (pending: boolean) => void;
}

export function FeaturedAdventures({ studio, enter, pending, setPending }: FeaturedProps) {
    const { origin, open, close } = usePanelStep();
    const [initial, choose] = useState<Adventure>();
    const launch = useAdventureLaunch({ studio, pending, setPending, startPlaying: enter });
    const { world } = studio.snapshot();
    if (studio.room) {
        return null;
    }
    return (
        <div className="featured-adventures">
            <h3>
                Adventures <small>Each starts in a new world</small>
            </h3>
            {launch.issue && <p role="alert">{launch.issue}</p>}
            <div className="featured-list">
                {featured.map((mission) => (
                    <div key={mission.name}>
                        <button
                            aria-label={mission.title}
                            aria-description={mission.goal}
                            disabled={launch.locked}
                            onClick={() => startFeatured(mission, world, launch)}
                        >
                            {mission.art}
                            <span>
                                <strong>{mission.title}</strong>
                                {mission.goal}
                            </span>
                        </button>
                        <button
                            aria-label={'Choose my ride for ' + mission.name}
                            onClick={(event) => {
                                choose(mission.name);
                                open(event);
                            }}
                        >
                            Choose my ride
                        </button>
                    </div>
                ))}
            </div>
            {origin && <AdventureChooser {...{ studio, enter, initial, origin, close }} />}
        </div>
    );
}

function Missions({ choose }: { readonly choose: (name: Adventure) => void; }) {
    return (
        <>
            <p>Make a ride for a mission. Each adventure gets its own world.</p>
            {featured.map(({ name, goal, art }) => (
                <button
                    key={name}
                    className="mission-card"
                    aria-label={name}
                    onClick={() => choose(name)}
                >
                    {art}
                    <span>
                        <strong>{name}</strong>
                        {goal}
                    </span>
                </button>
            ))}
            <FantasyMissions choose={choose} />
        </>
    );
}

interface ChoicesProps {
    readonly ready: ReturnType<typeof useAdventureLaunch> | undefined;
    readonly pending: boolean;
    readonly adventure: Adventure;
    readonly studio: Studio;
    readonly draw: (sketch: Sketch) => void;
    readonly take: (source: WorldObject) => void;
    readonly browse: (section: 'My creations' | 'In this world') => void;
    readonly chooseSketch: (sketch: Sketch, name: string) => void;
}

function RideChoices({ studio, adventure, draw, take, browse, chooseSketch, ready, pending }: ChoicesProps) {
    const { world, draft } = studio.snapshot();
    const mission = featured.find(({ name }) => name === adventure);
    const vehicle = mission?.vehicle;
    const example = vehicle ? { name: vehicle, rows: starterPatterns[vehicle] } : journeyFor(adventure)?.example;
    const setup = example && (
        <button onClick={() => chooseSketch(starter(example.rows), example.name)}>
            {ready ? 'Customise starter' : 'Use starter'}
        </button>
    );
    return (
        <>
            {ready && mission && (
                <button
                    className="primary"
                    aria-disabled={ready.locked}
                    onClick={() => startFeatured(mission, world, ready)}
                >
                    Start with {mission.vehicle}
                </button>
            )}
            <div className="ride-choices" inert={pending}>
                {ready?.issue && <p role="alert">{ready.issue}</p>}
                {ready && setup}
                <p>What will you take? Your original stays here.</p>
                <button className={ready ? undefined : 'primary'} onClick={() => draw(createSketch())}>
                    Draw something new
                </button>
                {world.sketch.grid.some(Boolean) && (
                    <button onClick={() => chooseSketch(world.sketch, 'My drawing')}>My drawing</button>
                )}
                {draft && (
                    <button onClick={() => take(draft)}>
                        <Thumbnail item={draft} />My 3D draft
                    </button>
                )}
                {!!world.objects.length && <button onClick={() => browse('In this world')}>In this world</button>}
                <button onClick={() => browse('My creations')}>My creations</button>
                {!ready && setup}
            </div>
        </>
    );
}

function SavedRides({ studio, take }: { readonly studio: Studio; readonly take: (item: WorldObject) => void; }) {
    const [versions, loaded] = useState<LibraryVersion[]>([]);
    const [message, report] = useState('Opening My creations…');
    function showRides(entries: LibraryVersion[]) {
        const rides = versionHeads(entries).filter((entry) => entry.kind === 'Draft' || entry.kind === 'Creation');
        loaded(rides);
        report(rides.length ? '' : 'Save a creation in My library first, or go back and draw a ride.');
    }

    useEffect(() => {
        let active = true;
        void studio.files.readVersions().then((result) => {
            if (!active) {
                return;
            }
            result.fold(report, showRides);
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
