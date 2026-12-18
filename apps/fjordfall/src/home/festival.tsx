import { useState } from 'react';

import { useTrickPlayback } from '../controls/companion-tricks.tsx';
import { TrickStage } from '../controls/trick-stage.tsx';
import { events, festivalTrout, festivalWorld, type Festival } from '../games/festival.ts';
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
    const [width, span] = useState(3);
    const [art, choose] = useState<readonly WorldObject[]>([]);
    const [issue, report] = useState('');
    const cast = art.length ? art : [festivalTrout];
    const machine = event === 'Wonderful Machine';
    const course = event === 'Impossible Race' || event === 'Delivery Challenge';
    const [power, ride] = useState<'Drive' | 'Fly' | 'Auto'>('Drive');
    const [offset, aim] = useState(0);
    const [quiet, mute] = useState(true);
    const night = event === 'Night of Lights';
    const exhibition = event === 'Grand Exhibition';
    const parade = event === 'Great Flying Parade';
    async function open() {
        if (studio.room || pending || !canSwitchWorld(view) || studio.snapshot() !== view) {
            return;
        }
        const world = festivalWorld({ quiet, event, width, power, offset, art: cast, id: studio.nextId() });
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
            {machine
                ? (
                    <p>
                        Link the feeder, follow the size sensor and send the loaded cart. Reset in Play to try again.
                        Edit world to rearrange the machines.
                    </p>
                )
                : course
                ? (
                    <>
                        <small>First drawing rides. Practice has no clock. Stay low to touch each gate.</small>
                        <div className="row">
                            <select
                                aria-label="Travel by"
                                value={power}
                                onChange={(e) => ride(e.target.value as typeof power)}
                            >
                                <option>Drive</option>
                                <option>Fly</option>
                                <option>Auto</option>
                            </select>
                            <select aria-label="Course direction" value={offset} onChange={(e) => aim(+e.target.value)}>
                                <option value="-1">Left</option>
                                <option value="0">Straight</option>
                                <option value="1">Right</option>
                            </select>
                        </div>
                    </>
                )
                : parade
                ? (
                    <label>
                        Flight width · {width} m<input
                            type="range"
                            min="2"
                            max="6"
                            aria-label="Flight width"
                            value={width}
                            onChange={(e) => span(+e.target.value)}
                        />
                    </label>
                )
                : night
                ? (
                    <>
                        <small>Walk up to a drawing. Interact to light the group or turn it off.</small>
                        <select
                            aria-label="Music"
                            value={quiet ? 'Silent' : 'Tunes'}
                            onChange={(e) => mute(e.target.value === 'Silent')}
                        >
                            <option value="Silent">Steady · silent</option>
                            <option value="Tunes">Steady · play tunes</option>
                        </select>
                    </>
                )
                : exhibition
                ? <Invitation cast={cast} />
                : <Show cast={cast} />}
            <button className="primary" disabled={pending || !canSwitchWorld(view)} onClick={() => void open()}>
                {machine
                    ? 'Start machine'
                    : course
                    ? 'Start practice'
                    : parade
                    ? 'Watch parade'
                    : night
                    ? 'Visit at night'
                    : exhibition
                    ? 'Visit solo'
                    : 'Keep exhibits'}
            </button>
            {issue && <p role="alert">{issue}</p>}
            {!machine && <PerformerPicker studio={studio} art={art} choose={choose} />}
        </div>
    );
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
    return (
        <>
            <small>Opens a new world with display copies. Your drawings stay at home.</small>

            <strong>
                {art.length
                    ? art.map((item) => item.name).join(' · ')
                    : 'Try the trout or pick up to three saved drawings'}
            </strong>
            {view.worlds.map((world) =>
                world.objects.length > 0 && (
                    <details key={world.id}>
                        <summary>{savedWorldName(view.worlds, world)}</summary>
                        <section>
                            {world.objects.map((item) => (
                                <button
                                    key={item.id}
                                    disabled={art.length >= 3 && !art.includes(item)}
                                    aria-pressed={art.includes(item)}
                                    onClick={() =>
                                        choose(
                                            art.includes(item)
                                                ? art.filter((i) => i !== item)
                                                : [...art, item]
                                        )}
                                >
                                    {item.name}
                                </button>
                            ))}
                        </section>
                    </details>
                )
            )}
        </>
    );
}
function Show({ cast }: { readonly cast: readonly WorldObject[]; }) {
    const [acts, arrange] = useState<readonly TrickMove[]>([]);
    const { move, progress, cue, playMoves, replaying, step } = useTrickPlayback();
    const [reduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    return (
        <>
            <div className="festival-stage">
                <TrickStage
                    drawing={cast[replaying ? step % cast.length : 0]}
                    move={move}
                    progress={progress}
                    reduced={reduced}
                />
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
                <button disabled={!acts.length} onClick={() => playMoves(replaying ? [] : acts)}>
                    {replaying ? 'Stop show' : 'Perform'}
                </button>
            </div>
        </>
    );
}
