import { useState, type PointerEvent } from 'react';

import { effectRadius, type RainbowBridgeControl } from '../abilities/world-effect.ts';
import { isBrokenBridge } from '../games/broken-bridge.ts';
import { adventureFor, type Adventure } from '../games/create-adventure.ts';
import { standingLabel, type GameStatus } from '../games/game-definition.ts';
import { HostControls } from '../multiplayer/host-controls.tsx';
import { QuickMessages, RoomNote } from '../multiplayer/quick-messages.tsx';
import { bridgeReach } from '../play/rainbow-bridge.ts';
import { RepeatSwimmer } from '../swimming/repeat-swimmer.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import { portalLabel } from '../world/studio-view.ts';
import { ActionButtons } from './action-buttons.tsx';
import { CompanionMenu } from './companion-menu.tsx';
import { ExplorationMap } from './exploration-map.tsx';
import { InviteResident } from './invite-resident.tsx';
import { MeetResident } from './meet-resident.tsx';
import { useMovementHints } from './movement-hints.tsx';
import { PhotoMode } from './photo-mode.tsx';
import type { PlayerInput } from './player-input.ts';
import { QuickBuild } from './quick-build.tsx';
import { SessionBar } from './session-bar.tsx';
import { stickMotion } from './touch-layout.ts';
import { usePlaySession, type SessionProps } from './use-play-session.ts';
import './play-session.css';

interface PlayControls {
    readonly props: SessionProps;
    readonly session: ReturnType<typeof usePlaySession>;
    readonly canAdjust: boolean;
    readonly replay: () => void;
    readonly swimmer: WorldObject | undefined;
    readonly mode: 'Follow' | 'Become' | 'Fly' | undefined;
    readonly watch: (next?: PlayControls['mode']) => void;
}

interface PlaybackControls extends PlayControls {
    readonly rate: number;
    readonly speed: (value: 0 | .25 | 1) => void;
}

interface AdventureScoreProps {
    readonly guide?: string;
    readonly companionName?: string;
    readonly adventure: Adventure;
    readonly game: GameStatus;
    readonly replay: () => void;
}

export function PlaySession(props: SessionProps) {
    const { studio, audio } = props;
    const session = usePlaySession(props);
    const { input, hud } = session;
    const { world, testing } = props.demo ?? studio.snapshot();
    const [rate, setRate] = useState(1);
    const canAdjust = !studio.room && !testing && !props.demo;
    function speed(value: 0 | .25 | 1) {
        input.changeSpeed(value);
        setRate(value);
        if (value === 0) {
            audio.stop();
        }
    }
    const swimmer = !studio.room && !testing && !world.game && !hud.driving
        ? world.objects.findLast((item) => item.swim)
        : undefined;
    const [mode, setMode] = useState<PlayControls['mode']>();
    function watch(next?: PlayControls['mode']) {
        input.clear();
        input.view = next === 'Fly' ? next : swimmer && next ? { id: swimmer.id, mode: next } : undefined;
        setMode(next);
    }
    const occupied = (testing?.world ?? world).objects.find((item) => item.id === hud.occupied);
    const hints = useMovementHints(input.view, hud, occupied);
    function replay() {
        speed(1);
        watch();
        session.restart();
    }
    const controls = { props, session, canAdjust, swimmer, watch, mode, replay };
    const bar = <PlaybackBar {...controls} speed={speed} rate={rate} />;
    if (canAdjust && rate === 0) {
        return (
            <>
                {bar}
                <div className="play-status" role="status">
                    <strong>Frozen</strong>
                    {mode === 'Fly' && <div>{hud.flightHeight}</div>}
                    <PhotoMode canvas={props.canvas} scene={props.scene} />
                    <button onClick={() => speed(1)}>Resume</button>
                </div>
            </>
        );
    }
    return (
        <>
            {bar}
            {!studio.snapshot().testing && studio.room?.host && studio.room.access.paused && (
                <div className="paused-host">
                    <HostControls room={studio.room} />
                </div>
            )}
            <PlayReadouts {...controls} />
            <PlayActions {...controls} occupied={occupied} />
            {!occupied?.abilities?.rideable && mode !== 'Follow' && hints}
        </>
    );
}

function PlaybackBar({ props, session, canAdjust, replay, rate, speed }: PlaybackControls) {
    const { studio } = props;
    const { input, hud } = session;
    const { world, testing } = props.demo ?? studio.snapshot();
    return (
        <SessionBar
            backHome={props.backHome}
            studio={studio}
            hud={hud}
            restart={replay}
        >
            {rate !== 0 && <EffectButton session={session} />}
            {canAdjust && (
                <select
                    aria-label="Play speed"
                    value={rate}
                    onChange={(event) => {
                        const next = event.target.value;
                        speed(next === '0' ? 0 : next === '0.25' ? .25 : 1);
                    }}
                >
                    <option value="1">1×</option>
                    <option value="0.25">¼× Slow</option>
                    <option value="0">Freeze</option>
                </select>
            )}
            {canAdjust && !world.game && rate !== 0 && (
                <ExplorationMap input={input} world={world} navigation={input.navigation} />
            )}
            {canAdjust && session.resident && rate !== 0 && (
                <InviteResident
                    name={session.resident}
                    objects={world.objects}
                    input={input}
                    invite={session.invite}
                    invitedTo={hud.invitedTo}
                />
            )}
            {session.companion && (rate !== 0 || session.companion.forgetFailed) && (
                <CompanionMenu state={session.companion} />
            )}
            {studio.room && !testing && <QuickMessages room={studio.room} />}
        </SessionBar>
    );
}

function EffectButton({ session }: { readonly session: PlayControls['session']; }) {
    const control = session.hud.effect;
    if (!control) {
        return null;
    }
    if (control.kind === 'Rainbow bridge') {
        return <BridgeButton session={session} control={control} />;
    }
    const label = (control.active ? 'Stop ' : 'Start ') + control.kind;
    return (
        <button
            className="effect-button"
            aria-label={label}
            aria-description={control.name + ' · ' + effectRadius + ' m radius · ' + control.seconds + ' s'}
            onClick={() => session.changeEffect(control)}
        >
            <span>{label}</span>
            <small>{control.name}</small>
            <small>{effectRadius} m radius · {control.seconds} s</small>
        </button>
    );
}

function BridgeButton(
    { session, control }: { readonly session: PlayControls['session']; readonly control: RainbowBridgeControl; }
) {
    const label = (control.active ? 'Stop ' : 'Start ') + control.kind;
    const extent = control.bridge ? Math.ceil(control.bridge.length) + ' m' : bridgeReach + ' m reach';
    const hint = control.issue || (control.active ? 'Safe to stop here.' : 'Face across the gap and tap Start.');
    return (
        <button
            className="effect-button crossing-button"
            aria-label={label}
            aria-description={[control.name, control.direction, extent, 'Until Stop', hint].join(' · ')}
            disabled={!!control.issue}
            onClick={() => session.changeEffect(control)}
        >
            <span>{label}</span>
            <small>{control.direction} · {extent}</small>
            <small>Until Stop</small>
            <b>{hint}</b>
        </button>
    );
}

export function AdventureScore({ adventure, game, replay, guide, companionName }: AdventureScoreProps) {
    if (!game.result) {
        return (
            <section className="game-score adventure-score">
                <details>
                    <summary>
                        <strong>{game.progress}</strong>
                        {game.seconds > 0 && <span>· {game.seconds}s</span>}
                    </summary>
                    <div>{game.instruction}</div>
                    {game.inventory.join(' · ')}
                </details>
                {guide && companionName && (
                    <div className="companion-guide" aria-label="Companion guide" role="group">
                        <b>{companionName}</b> {guide}
                    </div>
                )}
            </section>
        );
    }
    const victory = adventure === 'The Broken Bridge'
        ? 'Parcel delivered!'
        : adventure === 'Rescue'
        ? 'Trout rescued!'
        : 'Lighthouse lit!';
    return (
        <section className="game-score adventure-score">
            <div role="status">
                {game.result === 'solo won' && <strong>{victory}</strong>}
                {adventure !== 'The Broken Bridge' && <div>{game.result} · {game.progress}</div>}
            </div>
            <button className="primary" onClick={replay}>Replay</button>
        </section>
    );
}

function PlayReadouts(controls: PlayControls) {
    const { props, session, canAdjust, replay } = controls;
    const { studio } = props;
    const { hud, input } = session;
    const { testing, world } = props.demo ?? studio.snapshot();
    const adventure = canAdjust && (isBrokenBridge(world) ? 'The Broken Bridge' : adventureFor(world));
    return (
        <>
            <div className="play-readouts">
                {hud.game && adventure && (
                    <AdventureScore
                        adventure={adventure}
                        game={hud.game}
                        replay={replay}
                        guide={hud.companionGuide}
                        companionName={session.companion?.drawing?.name}
                    />
                )}
                {hud.game && !adventure && (
                    <section className="game-score">
                        {hud.underwater && <div>{hud.flightHeight}</div>}
                        <strong>{hud.game.result || hud.game.instruction}</strong>
                        <div>{standingLabel(hud.game)}</div>
                        <details>
                            <summary>Leaderboard</summary>
                            {hud.game.scores.map((score) => <div key={score.name}>{score.name} · {score.points}</div>)}
                        </details>
                        {hud.game.inventory.join(' · ')}
                    </section>
                )}
                <div className="play-guidance">
                    {hud.directions && (
                        <div className="hud waypoint">
                            <span aria-label="Waypoint directions">{hud.directions}</span>
                            <button aria-label="Clear waypoint" onClick={() => input.navigation.target = undefined}>
                                ×
                            </button>
                        </div>
                    )}
                    {studio.room && !testing && <RoomNote room={studio.room} navigation={input.navigation} />}
                </div>
            </div>
            <span className="reticle" />
            <PortalActions {...controls} />
            <div className={hud.glow ? 'play-status lit' : 'play-status'} style={{ color: hud.glow }} role="status">
                {(hud.message || (hud.lit && !adventure)) && <span>{hud.message || 'Lights on'}</span>}
            </div>
        </>
    );
}

function SwimActions(
    { props, session, mode, swimmer, watch, edit }: PlayControls & { readonly edit: (id: string) => void; }
) {
    const { studio } = props;
    const { input, hud, feed, restart } = session;
    return (
        swimmer && mode !== 'Fly' && (
            <div className="hud swim-actions">
                {mode !== 'Follow' && <button onClick={() => watch('Follow')}>Follow fish</button>}
                {mode === 'Follow' && (
                    <button
                        disabled={hud.feeding || hud.jumping}
                        onClick={() => feed(swimmer.id)}
                    >
                        {hud.jumping ? 'Landing…' : 'Feed fish'}
                    </button>
                )}
                {mode !== 'Become' && <button onClick={() => watch('Become')}>Become fish</button>}
                {mode && <button onClick={() => watch()}>Return to shore</button>}
                {!mode && !props.demo && (
                    <RepeatSwimmer input={input} studio={studio} item={swimmer} restart={restart} />
                )}
                {!mode && !props.demo && (
                    <button
                        onClick={() => edit(swimmer.id)}
                    >
                        Edit fish
                    </button>
                )}
            </div>
        )
    );
}

function PlayActions(controls: PlayControls & { readonly occupied: WorldObject | undefined; }) {
    const { props, session, canAdjust, mode, watch } = controls;
    const { studio } = props;
    const { input, hud, resident, remember } = session;
    const { world } = props.demo ?? studio.snapshot();
    const { occupied } = controls;
    const riding = occupied?.abilities?.rideable;
    const focus = hud.focus && world.objects.find((item) => item.id === hud.focus);
    function edit(id: string) {
        remember(id);
        studio.mode('Build');
        studio.select(id);
        void studio.editCreation();
    }
    const residentPosition = props.scene.residentPosition;
    function placeBorrowedCopy(version: string) {
        const { pending } = studio.snapshot();
        const back = props.returnToPlay;
        if (pending?.libraryVersion === version && back && remember()) {
            back.borrowedVersion = version;
            const spot = back.buildSpot(world, residentPosition && { pending, resident: residentPosition });
            studio.preview({ ...pending, ...spot });
        }
    }
    return (
        <>
            <SwimActions {...controls} edit={edit} />
            {!riding && mode !== 'Follow' && <Stick input={input} />}
            {canAdjust && !world.game && !hud.driving && !mode && (
                <QuickBuild studio={studio} input={input} remember={remember} />
            )}
            {resident && hud.nearResident && !hud.driving && !mode && (
                <MeetResident
                    name={resident}
                    canvas={props.canvas}
                    scene={props.scene}
                    studio={studio}
                    input={input}
                    place={placeBorrowedCopy}
                />
            )}
            {occupied && <TransformAction session={session} occupied={occupied} />}
            <ActionButtons
                input={input}
                hud={hud}
                occupied={occupied}
                flight={canAdjust && !world.game && !hud.driving && (!mode || mode === 'Fly')
                    ? () => watch(mode ? undefined : 'Fly')
                    : undefined}
                context={focus ? { item: focus, worldId: world.id, edit: () => edit(focus.id) } : undefined}
            />
        </>
    );
}

function TransformAction(
    { session, occupied }: { readonly session: PlayControls['session']; readonly occupied: WorldObject; }
) {
    const { transformation } = session.hud;
    if (!transformation) {
        return null;
    }
    return (
        <div className="transform-action">
            <button
                className="primary"
                onClick={() => session.transform(occupied.id, transformation.form === 'Wheels' ? 'Wings' : 'Wheels')}
            >
                {transformation.form === 'Wheels' ? 'Take flight' : 'Land'}
            </button>
            <small aria-label="Height above ground">{transformation.height.toFixed(1)} m</small>
        </div>
    );
}
function Stick({ input }: { input: PlayerInput; }) {
    function move(event: PointerEvent<HTMLButtonElement>) {
        const target = event.currentTarget;
        if (!target.hasPointerCapture(event.pointerId)) {
            return;
        }
        const rect = target.getBoundingClientRect();
        const x = event.clientX - rect.left - rect.width / 2, y = event.clientY - rect.top - rect.height / 2;
        const motion = stickMotion(x, y, rect.width);
        input.stick(motion.sideways, motion.forward);
        target.style.setProperty('--offset', 'translate(' + motion.x + 'px,' + motion.y + 'px)');
    }
    return (
        <button
            className="stick"
            aria-label="Movement stick"
            onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                move(event);
            }}
            onPointerMove={move}
            onLostPointerCapture={(event) => {
                input.stick(0, 0);
                event.currentTarget.style.removeProperty('--offset');
            }}
        >
            <span />
        </button>
    );
}

function PortalActions({ props, session, mode }: PlayControls) {
    const { studio } = props;
    const { hud } = session;
    const { portals, worlds, returnWorld, testing } = props.demo ?? studio.snapshot();
    const destination = portals.find((link) => link.object === hud.portal)?.world;
    const target = worlds.find((slot) => slot.id === destination);
    const back = worlds.find((slot) => slot.id === returnWorld);
    return (
        <>
            {!studio.room && !props.demo && !testing && !mode && !hud.driving && (target || back) && (
                <div className="hud portal-actions">
                    <kbd aria-hidden="true">T</kbd>
                    {target && (
                        <button
                            className="primary"
                            onClick={() => void studio.travel(hud.portal)}
                        >
                            Travel to {portalLabel(target, worlds)}
                        </button>
                    )}
                    {back && back !== target && (
                        <button onClick={() => void studio.travel()}>Back to {portalLabel(back, worlds)}</button>
                    )}
                </div>
            )}
        </>
    );
}
