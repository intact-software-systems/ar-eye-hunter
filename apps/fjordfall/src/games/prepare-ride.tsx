import {
    useLayoutEffect,
    useRef,
    useState,
    useSyncExternalStore
} from 'react';

import { gaits } from '../abilities/travel/travel-design.ts';
import { Thumbnail } from '../rules/target-picker.tsx';
import {
    createWorld,
    projectName,
    type WorldObject
} from '../world/fjord-world.ts';
import { canSwitchWorld } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import {
    createAdventure,
    type Adventure,
    type AdventurePower
} from './create-adventure.ts';
import { journeyFor } from './fantasy/journey-for.ts';

interface LaunchProps {
    readonly studio: Studio;
    readonly pending: boolean;
    readonly setPending: (pending: boolean) => void;
    readonly startPlaying: () => void;
}

interface PrepareProps extends LaunchProps {
    readonly adventure: Adventure;
    readonly source: WorldObject;
}

interface RideOptions {
    readonly power: AdventurePower;
    readonly rocky: boolean;
}

interface AdventureLaunch {
    readonly issue: string;
    readonly locked: boolean;
    start(adventure: Adventure, source: WorldObject, ride: RideOptions): Promise<void>;
}

export function useAdventureLaunch(props: LaunchProps): AdventureLaunch {
    const { studio, pending, setPending, startPlaying } = props;
    const [issue, report] = useState('');
    const view = studio.snapshot();
    const locked = pending || !canSwitchWorld(view);
    const launch = useRef<AbortController | undefined>(undefined);
    useLayoutEffect(() => () => launch.current?.abort(), []);

    async function start(adventure: Adventure, source: WorldObject, ride: RideOptions) {
        if (locked || launch.current || studio.snapshot() !== view || studio.room) {
            return;
        }
        const fresh = { ...createWorld(studio.nextId()), name: projectName(adventure, view.worlds) };
        const result = createAdventure({ world: fresh, source, adventure, ...ride });
        if (!result.right) {
            report(result.left!);
            return;
        }

        const controller = new AbortController();
        launch.current = controller;
        report('');
        setPending(true);
        await studio.files.switchWorld(result.right, { adventure: controller.signal });

        // Publishing the new world unmounts Build’s chooser and aborts its signal.
        if (studio.snapshot().world.id === fresh.id) {
            studio.mode('Play', 'ride');
            startPlaying();
        }
        else if (!controller.signal.aborted) {
            launch.current = undefined;
            setPending(false);
            report(
                studio.snapshot() === view
                    ? 'Could not save the adventure. Check your storage and try again.'
                    : 'Your project changed. Check the ride and try again.'
            );
        }
    }
    if (view.draftSaveFailed) {
        return {
            issue: 'Close the chooser and retry your draft save before starting an adventure.',
            locked: true,
            start
        };
    }
    return { issue, locked, start };
}

export function PrepareRide(props: PrepareProps) {
    const { studio, adventure, source, pending } = props;
    const bridge = adventure === 'The Broken Bridge';
    const journey = journeyFor(adventure);
    const surface = adventure === 'Rescue' ? 'Drive' : 'Boat';
    const [power, equip] = useState<AdventurePower>(
        journey?.powers[0] ??
            (bridge ? 'Fly' : surface === 'Drive' ? source.travelDesign?.gait?.kind ?? surface : surface)
    );
    const [rocky, setRocky] = useState(false);
    const { issue, locked, start } = useAdventureLaunch(props);
    return (
        <>
            <div className="mission-ride">
                <Thumbnail item={source} />
                <div>
                    <strong>{source.name}</strong>
                    {bridge && <p>Grip → Fly → Deliver</p>}
                </div>
            </div>
            {journey
                ? <JourneyPowers {...{ journey, power, equip, pending }} />
                : bridge
                ? (
                    <p>
                        Carry the parcel to the sand by the gold arch.
                    </p>
                )
                : (
                    <>
                        <RidePowers {...{ surface, power, equip, pending, rocky, setRocky }} />
                        <GuidePreview studio={studio} />
                    </>
                )}
            <small>Only the copy changes. Your original stays safe.</small>
            <details>
                <summary>What changes on my copy?</summary>
                {bridge && <p>A flying gripper replaces the copy’s whole animation and transport tools.</p>}
                <p>We fit it to the course and give it new controls, default physics and no rules of its own.</p>
            </details>
            {issue && <p role="alert">{issue}</p>}
            <button
                className="primary"
                disabled={locked}
                onClick={() => void start(adventure, source, { power, rocky })}
            >
                {pending ? 'Saving…' : 'Start adventure'}
            </button>
        </>
    );
}

interface JourneyPowersProps extends Pick<RidePowersProps, 'power' | 'equip' | 'pending'> {
    readonly journey: NonNullable<ReturnType<typeof journeyFor>>;
}
function JourneyPowers({ journey, power, equip, pending }: JourneyPowersProps) {
    return (
        <>
            <p>{journey.instructions}</p>
            {journey.powers.length > 1 && (
                <div className="row">
                    {journey.powers.map((option) => (
                        <button
                            key={option}
                            aria-pressed={power === option}
                            disabled={pending}
                            onClick={() => equip(option)}
                        >
                            {option}
                        </button>
                    ))}
                </div>
            )}
        </>
    );
}

function GuidePreview({ studio }: { readonly studio: Studio; }) {
    const { bond } = useSyncExternalStore(studio.companion.subscribe, studio.companion.snapshot);
    if (!bond) {
        return <small>Want a guide? Choose Bring to life → Companion on a drawing first.</small>;
    }
    const { world, worlds } = studio.snapshot();
    const home = world.id === bond.world ? world : worlds.find((slot) => slot.id === bond.world);
    const guide = home && !home.game && home.objects.find((item) => item.id === bond.object);
    if (!guide) {
        return <small>Home drawing unavailable. You can still play solo.</small>;
    }
    return (
        <small>
            {bond.travelling
                ? guide.name + ' will guide you. Use the paw to send your companion home.'
                : guide.name + ' is resting. Use the paw during play to bring your companion along.'}
        </small>
    );
}

interface RidePowersProps {
    readonly surface: 'Drive' | 'Boat';
    readonly power: AdventurePower;
    readonly equip: (power: AdventurePower) => void;
    readonly pending: boolean;
    readonly rocky: boolean;
    readonly setRocky: (rocky: boolean) => void;
}

function RidePowers({ surface, power, equip, pending, rocky, setRocky }: RidePowersProps) {
    return (
        <>
            <div className="row" style={{ flexWrap: 'wrap' }}>
                <button disabled={pending} aria-pressed={power === surface} onClick={() => equip(surface)}>
                    {surface}
                </button>
                <button disabled={pending} aria-pressed={power === 'Fly'} onClick={() => equip('Fly')}>Fly</button>
                {surface === 'Drive' &&
                    gaits.map((kind) => (
                        <button
                            key={kind}
                            disabled={pending}
                            aria-pressed={power === kind}
                            onClick={() => equip(kind)}
                        >
                            {kind}
                        </button>
                    ))}
            </div>
            {surface === 'Boat' && (
                <label>
                    <input
                        disabled={pending}
                        type="checkbox"
                        checked={rocky}
                        onChange={(e) => setRocky(e.target.checked)}
                    />{' '}
                    Rocky passage
                </label>
            )}
            <p>
                {surface === 'Drive'
                    ? 'Pick up the trout, pass the blue gate and reach the bridge.'
                    : 'Collect the Sunstone, cross the sea gate and touch the lantern at the pier.'}{' '}
                {rocky ? 'Steer around the rocks or fly over and descend.' : power === 'Fly' && 'Stay low when flying.'}
            </p>
        </>
    );
}
