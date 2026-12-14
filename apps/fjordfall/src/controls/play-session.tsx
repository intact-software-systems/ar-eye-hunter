import { useState, type PointerEvent } from 'react';
import { RepeatSwimmer } from '../swimming/repeat-swimmer.tsx';
import { portalLabel } from '../world/studio-view.ts';
import { ActionButtons } from './action-buttons.tsx';

import { HostControls } from '../multiplayer/host-controls.tsx';
import type { PlayerInput } from './player-input.ts';
import { SessionBar } from './session-bar.tsx';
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
        const range = Math.max(38, Math.hypot(x, y));
        input.stick(x / range, -y / range);
        target.style.setProperty('--offset', 'translate(' + x / range * 30 + 'px,' + y / range * 30 + 'px)');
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
    const { input, hud, restart, remember, feed } = usePlaySession(props);
    const { world, testing, portals, worlds, returnWorld } = props.demo ?? studio.snapshot();
    const destination = portals.find((link) => link.object === hud.portal)?.world;
    const target = worlds.find((slot) => slot.id === destination);
    const back = worlds.find((slot) => slot.id === returnWorld);
    const occupied = (testing?.world ?? world).objects.find((o) => o.id === hud.occupied);
    const vehicle = occupied?.abilities;
    const riding = vehicle?.rideable;
    const swimmer = !studio.room && !testing && !world.game && !hud.driving
        ? world.objects.findLast((item) => item.swim)
        : undefined;
    const [mode, setMode] = useState<'Follow' | 'Become'>();
    function watch(next?: 'Follow' | 'Become') {
        input.clear();
        input.swimmer = swimmer && next ? { id: swimmer.id, mode: next } : undefined;
        setMode(next);
    }
    return (
        <>
            <SessionBar
                backHome={props.backHome}
                studio={studio}
                audio={audio}
                hud={hud}
                restart={() => {
                    watch();
                    restart();
                }}
            />
            {!studio.snapshot().testing && studio.room?.host && studio.room.access.paused && (
                <div className="paused-host">
                    <HostControls room={studio.room} />
                </div>
            )}
            {hud.game && (
                <section className="game-score">
                    <strong>{hud.game.result || hud.game.instruction}</strong>
                    <div>{hud.game.progress} · {hud.game.seconds}s · Place {hud.game.place}</div>
                    <details>
                        <summary>Leaderboard</summary>
                        {hud.game.scores.map((score) => <div key={score.name}>{score.name} · {score.points}</div>)}
                    </details>
                    {hud.game.inventory.join(' · ')}
                </section>
            )}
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
            {swimmer && (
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
                            onClick={() => {
                                remember(swimmer.id);
                                studio.mode('Build');
                                studio.select(swimmer.id);
                                void studio.editCreation();
                            }}
                        >
                            Edit fish
                        </button>
                    )}
                </div>
            )}
            {!riding && mode !== 'Follow' && <Stick input={input} />}
            <ActionButtons
                input={input}
                hud={hud}
                occupied={occupied}
            />
            {mode === 'Become' && <span className="key-hint">W/S swim · A/D turn · Q dive · R rise</span>}
            {!mode && hud.driving && vehicle?.enabled.includes('Fly') && (
                <span className="key-hint">W/S fly · A/D steer · R ascend · Q descend</span>
            )}
            {!mode && !hud.driving && (
                <span className="key-hint">WASD move · Drag to look · Double-click to lock · Esc release</span>
            )}
        </>
    );
}
