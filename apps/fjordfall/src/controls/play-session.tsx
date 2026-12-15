import { useState, type PointerEvent } from 'react';
import { standingLabel } from '../games/game-definition.ts';
import { QuickMessages, RoomNote } from '../multiplayer/quick-messages.tsx';
import { RepeatSwimmer } from '../swimming/repeat-swimmer.tsx';
import { portalLabel } from '../world/studio-view.ts';
import { ActionButtons } from './action-buttons.tsx';
import { ExplorationMap } from './exploration-map.tsx';
import { MeetPip } from './meet-pip.tsx';
import { useMovementHints } from './movement-hints.tsx';
import { PhotoMode } from './photo-mode.tsx';
import { QuickBuild } from './quick-build.tsx';

import { HostControls } from '../multiplayer/host-controls.tsx';
import type { PlayerInput } from './player-input.ts';
import { SessionBar } from './session-bar.tsx';
import { stickMotion } from './touch-layout.ts';
import { usePlaySession, type SessionProps } from './use-play-session.ts';
import './play-session.css';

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
export function PlaySession(props: SessionProps) {
    const { studio, audio } = props;
    const { input, hud, restart, remember, feed, pip } = usePlaySession(props);
    const { world, testing, portals, worlds, returnWorld } = props.demo ?? studio.snapshot();
    const [rate, setRate] = useState(1);
    const canAdjust = !studio.room && !testing && !props.demo;
    function speed(value: 0 | .25 | 1) {
        input.changeSpeed(value);
        setRate(value);
        if (value === 0) {
            audio.stop();
        }
    }
    const destination = portals.find((link) => link.object === hud.portal)?.world;
    const target = worlds.find((slot) => slot.id === destination);
    const back = worlds.find((slot) => slot.id === returnWorld);
    const occupied = (testing?.world ?? world).objects.find((o) => o.id === hud.occupied);
    const vehicle = occupied?.abilities;
    const riding = vehicle?.rideable;
    const swimmer = !studio.room && !testing && !world.game && !hud.driving
        ? world.objects.findLast((item) => item.swim)
        : undefined;
    const [mode, setMode] = useState<'Follow' | 'Become' | 'Fly'>();
    function watch(next?: 'Follow' | 'Become' | 'Fly') {
        input.clear();
        input.view = next === 'Fly' ? next : swimmer && next ? { id: swimmer.id, mode: next } : undefined;
        setMode(next);
    }
    const focus = hud.focus && world.objects.find((item) => item.id === hud.focus);
    function edit(id: string) {
        remember(id);
        studio.mode('Build');
        studio.select(id);
        void studio.editCreation();
    }
    const hints = useMovementHints(input.view, hud, vehicle);
    const bar = (
        <SessionBar
            backHome={props.backHome}
            studio={studio}
            hud={hud}
            restart={() => {
                speed(1);
                watch();
                restart();
            }}
        >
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
            {studio.room && !testing && <QuickMessages room={studio.room} />}
        </SessionBar>
    );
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
            <div className="play-readouts">
                {hud.game && (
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
            <div className={hud.glow ? 'play-status lit' : 'play-status'} style={{ color: hud.glow }} role="status">
                {(hud.message || hud.lit) && <span>{hud.message || 'Lights on'}</span>}
            </div>
            {swimmer && mode !== 'Fly' && (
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
            )}
            {!riding && mode !== 'Follow' && <Stick input={input} />}
            {canAdjust && !world.game && !hud.driving && !mode && (
                <QuickBuild studio={studio} input={input} remember={remember} />
            )}
            {pip && hud.nearPip && !hud.driving && !mode && (
                <MeetPip
                    studio={studio}
                    input={input}
                    place={(version) => {
                        const point = remember();
                        if (point && props.returnToPlay) {
                            props.returnToPlay.borrowedVersion = version;
                            studio.placeAt(point);
                        }
                    }}
                />
            )}
            <ActionButtons
                input={input}
                hud={hud}
                occupied={occupied}
                flight={canAdjust && !world.game && !hud.driving && (!mode || mode === 'Fly')
                    ? () => watch(mode ? undefined : 'Fly')
                    : undefined}
                context={focus ? { item: focus, worldId: world.id, edit: () => edit(focus.id) } : undefined}
            />
            {!riding && mode !== 'Follow' && hints}
        </>
    );
}
