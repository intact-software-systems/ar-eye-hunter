import {
    useCallback,
    useRef,
    useState
} from 'react';

import { PhotoAlbum } from '../controls/album/photo-album.tsx';
import { useTrickPlayback } from '../controls/tricks/companion-tricks.tsx';
import { LifeStage, TrickStage } from '../controls/tricks/trick-stage.tsx';
import {
    events,
    festivalTrout,
    festivalWorld,
    type Festival
} from '../games/festival.ts';
import { versionHeads, type LibraryVersion } from '../library/library-version.ts';
import { Thumbnail } from '../rules/target-picker.tsx';
import { savedWorldName } from '../terrain/favourites/world-favourites.ts';
import type { TrickMove } from '../world/companion-choice.ts';
import { projectName, type WorldObject } from '../world/fjord-world.ts';
import { canSwitchWorld } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { validateWorld } from '../world/world-file.ts';
import './festival.css';

interface Props {
    readonly studio: Studio;
    readonly enter: () => void;
    readonly pending: boolean;
    readonly setPending: (pending: boolean) => void;
}

export function FestivalHall({ studio, enter, pending, setPending }: Props) {
    const view = studio.snapshot();
    const [event, select] = useState<Festival['event']>('Creature Show');
    const [settings, change] = useState<Settings>({ width: 3, power: 'Drive', offset: 0, quiet: true });
    const [art, choose] = useState<readonly WorldObject[]>([]);
    const [issue, report] = useState('');
    const cast = art.length ? art : [festivalTrout];
    const machine = event === 'Wonderful Machine';
    const course = event === 'Impossible Race' || event === 'Delivery Challenge';
    async function open() {
        if (studio.room || pending || !canSwitchWorld(view) || studio.snapshot() !== view) {
            return;
        }
        const world = festivalWorld({ ...settings, event, art: cast, id: studio.nextId() });
        const [error] = validateWorld(world);
        if (error) {
            report(error);
            return;
        }
        setPending(true);
        await studio.files.switchWorld({ ...world, name: projectName(event, view.worlds) });
        if (studio.snapshot().world.id === world.id) {
            studio.mode('Play', course ? 'ride' : undefined);
            enter();
        }
        else {
            setPending(false);
            report('Could not save the festival. Check your storage and try again.');
        }
    }
    return (
        <div className="world-choices festival">
            <strong>Festival of Inventions</strong>
            <select
                aria-label="Festival event"
                value={event}
                onChange={(e) => select(e.target.value as Festival['event'])}
            >
                {events.map((name) => <option key={name} value={name}>{name} ▾</option>)}
            </select>
            <EventSettings
                level={studio.graphics.level}
                event={event}
                cast={cast}
                settings={settings}
                change={change}
            />
            <button className="primary" disabled={pending || !canSwitchWorld(view)} onClick={() => void open()}>
                {launch[event]}
            </button>
            {issue && <p role="alert">{issue}</p>}
            {!machine && <PerformerPicker studio={studio} art={art} choose={choose} />}
        </div>
    );
}

const launch = {
    'Creature Show': 'Keep exhibits',
    'Great Flying Parade': 'Watch parade',
    'Impossible Race': 'Start practice',
    'Delivery Challenge': 'Start practice',
    'Wonderful Machine': 'Start machine',
    'Night of Lights': 'Visit at night',
    'Grand Exhibition': 'Visit solo'
};

interface Settings {
    readonly width: number;
    readonly power: 'Drive' | 'Fly' | 'Auto';
    readonly offset: number;
    readonly quiet: boolean;
}
interface EventProps {
    readonly level: number;
    readonly event: Festival['event'];
    readonly cast: readonly WorldObject[];
    readonly settings: Settings;
    readonly change: (settings: Settings) => void;
}
function EventSettings({ level, event, cast, settings, change }: EventProps) {
    switch (event) {
        case 'Wonderful Machine':
            return (
                <p>
                    Link the feeder, follow the size sensor and send the loaded cart. Reset in Play to try again. Edit
                    world to rearrange the machines.
                </p>
            );
        case 'Impossible Race':
        case 'Delivery Challenge':
            return <Practice settings={settings} change={change} />;
        case 'Great Flying Parade':
            return (
                <label>
                    Flight width · {settings.width} m<input
                        type="range"
                        min="2"
                        max="6"
                        aria-label="Flight width"
                        value={settings.width}
                        onChange={(e) => change({ ...settings, width: +e.target.value })}
                    />
                </label>
            );
        case 'Night of Lights':
            return (
                <>
                    <small>Walk up to a drawing. Interact to light the group or turn it off.</small>
                    <select
                        aria-label="Music"
                        value={settings.quiet ? 'Silent' : 'Tunes'}
                        onChange={(e) => change({ ...settings, quiet: e.target.value === 'Silent' })}
                    >
                        <option value="Silent">Steady · silent</option>
                        <option value="Tunes">Steady · play tunes</option>
                    </select>
                </>
            );
        case 'Grand Exhibition':
            return <Invitation cast={cast} />;
        case 'Creature Show':
            return <Show cast={cast} level={level} />;
    }
}
function Invitation({ cast }: { readonly cast: readonly WorldObject[]; }) {
    return (
        <>
            <strong>Invitation preview · Grand Exhibition</strong>
            <div className="row">{cast.map((item, i) => <Thumbnail key={i} item={item} fit />)}</div>
            <small>
                Guests can keep copies. Watch lets them look around. Build together lets them edit the shared copy.
            </small>
            <small>
                To invite friends after rehearsing, choose Edit world → Worlds → Together → Host. Review before Share
                copy. Keep the code private.
            </small>
        </>
    );
}

interface PickerProps {
    readonly studio: Studio;
    readonly art: readonly WorldObject[];
    readonly choose: (art: readonly WorldObject[]) => void;
}
function PerformerPicker({ studio, art, choose }: PickerProps) {
    const view = studio.snapshot();
    const [choices, setChoices] = useState<LibraryVersion[]>();
    const [notice, report] = useState('');
    async function read() {
        const result = await studio.files.readVersions();
        result.fold(
            report,
            (versions) =>
                setChoices(
                    versionHeads(
                        versions.filter((v) => (v.kind === 'Creation' || v.kind === 'Draft') && v.world.objects.length)
                    )
                )
        );
    }
    function option(item: WorldObject, key: string, name: string) {
        const selected = art.includes(item);
        return (
            <button
                key={key}
                aria-pressed={selected}
                disabled={art.length === 3 && !selected}
                onClick={() =>
                    choose(
                        selected
                            ? art.filter((i) => i !== item)
                            : [...art, item]
                    )}
            >
                {name}
            </button>
        );
    }
    return (
        <>
            <small>Opens a new world with display copies. Your drawings stay at home.</small>
            <strong>
                {art.length
                    ? art.map((item) => item.name).join(' · ')
                    : 'Try the trout or pick up to three saved drawings'}
            </strong>
            {!choices && <button onClick={() => void read()}>Saved creations</button>}
            {notice && <small>{notice}</small>}
            {choices?.length === 0 && <small>Keep a creation in My library first.</small>}
            {choices?.map(({ id, world, kind }) =>
                option(world.objects[0], id, kind === 'Draft' ? 'Draft · ' + world.name : world.name)
            )}
            {view.worlds.map((world) =>
                world.objects.length > 0 && (
                    <details key={world.id}>
                        <summary>{savedWorldName(view.worlds, world)}</summary>
                        <section>{world.objects.map((item) => option(item, item.id, item.name))}</section>
                    </details>
                )
            )}
        </>
    );
}
function Show({ cast, level }: Pick<EventProps, 'cast' | 'level'>) {
    const postcard = useRef<(() => HTMLCanvasElement | null) | null>(null);
    const [greeting, greet] = useState(false);
    const finish = useCallback(() => greet(false), []);
    const [acts, arrange] = useState<readonly TrickMove[]>([]);
    const { move, progress, cue, playMoves, replaying, step } = useTrickPlayback();
    const [reduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    return (
        <>
            <div className="festival-stage">
                {greeting
                    ? (
                        <LifeStage
                            drawing={cast[0]}
                            replay={0}
                            level={level}
                            reduced={reduced}
                            reaction="Awaken"
                            onFinish={finish}
                        />
                    )
                    : (
                        <TrickStage
                            level={level}
                            postcard={postcard}
                            drawing={cast[replaying ? step % cast.length : 0]}
                            move={move}
                            progress={progress}
                            reduced={reduced}
                        />
                    )}
            </div>
            <strong role="status">{cue || acts.join(' · ') || 'Take turns · choose tricks in order'}</strong>
            <div className="row">
                {(['Hop', 'Spin', 'Wiggle'] as const).map((name) => (
                    <button
                        key={name}
                        disabled={acts.length === 6 || replaying}
                        aria-label={'Add ' + name}
                        onClick={() => arrange([...acts, name])}
                    >
                        {name}
                    </button>
                ))}
            </div>
            <div className="row">
                <button disabled={!acts.length || replaying} onClick={() => arrange(acts.slice(0, -1))}>
                    Undo trick
                </button>
                <button disabled={replaying} onClick={() => greet(!greeting)}>
                    {greeting ? 'Skip greeting' : 'Wake up'}
                </button>
                <button disabled={greeting || !acts.length} onClick={() => playMoves(replaying ? [] : acts)}>
                    {replaying ? 'Stop show' : 'Perform'}
                </button>
            </div>
            {!greeting && <PhotoAlbum postcard={postcard} />}
        </>
    );
}

function Practice({ settings, change }: Pick<EventProps, 'settings' | 'change'>) {
    return (
        <>
            <small>First drawing rides. Practice has no clock. Stay low to touch each gate.</small>
            <div className="row">
                <select
                    aria-label="Travel by"
                    value={settings.power}
                    onChange={(e) => change({ ...settings, power: e.target.value as Settings['power'] })}
                >
                    <option>Drive</option>
                    <option>Fly</option>
                    <option>Auto</option>
                </select>
                <select
                    aria-label="Course direction"
                    value={settings.offset}
                    onChange={(e) => change({ ...settings, offset: +e.target.value })}
                >
                    <option value="-1">Left</option>
                    <option value="0">Straight</option>
                    <option value="1">Right</option>
                </select>
            </div>
        </>
    );
}
