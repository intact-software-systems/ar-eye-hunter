import { RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { useState, type PointerEvent } from 'react';

import { abilities, controlsMotion, type Ability } from '../abilities/ability.ts';
import { HostControls } from '../multiplayer/host-controls.tsx';
import type { Studio } from '../world/studio.ts';
import type { PlayerInput } from './player-input.ts';
import type { SoundBank } from './sound-bank.ts';

import { usePlaySession, type Display, type SessionProps } from './use-play-session.ts';
import './trial-instructions.css';

const instructions: Record<Ability, string> = {
    Drive: 'Hold W or Gas to drive. Steer with A and D or the stick.',
    Fly: 'Hold R or Ascend to lift off. Use Q or Descend to land.',
    Float: 'Hold W or Gas to sail on water. Steer with A and D or the stick.',
    'Light up': 'Get close and press E or tap Interact to switch the light on or off.',
    'Play sound': 'Get close and press E or tap Interact to hear the sound.',
    Bounce: 'Walk into your creation to launch yourself into the air. Step away to try again.',
    'Open and close': 'Get close and press E or tap Interact to open it. Use it again to close.',
    Follow: 'Walk away, then look back to see your creation follow you.',
    Move: 'Watch your creation travel along its path and return to the start.',
    'Pick up': 'Get close and press E or tap Interact to carry it. Press E or tap Drop to let go.',
    Teleport: 'Walk into your creation to travel to the destination you chose.',
    Spin: 'Watch your creation turn. Walk around it to see the spin from another angle.'
};

function TrialInstructions({ studio, hud, muted }: { studio: Studio; hud: Display; muted: boolean; }) {
    const trial = studio.snapshot().testing;
    const ability = abilities.find((name) => name === trial?.label);
    if (!trial || !ability) {
        return null;
    }
    let hint = instructions[ability];
    if (hud.driving && (!controlsMotion(ability) || hud.occupied !== trial.source)) {
        hint = 'Press E or tap Exit first. ' + hint;
    }
    else if (!hud.driving && controlsMotion(ability)) {
        hint = 'Get close and press E or tap Drive to take control.';
    }
    if (ability === 'Play sound' && muted) {
        hint = 'Turn sound on first. ' + hint;
    }
    return <div className="trial-instruction" role="note" aria-label={'How to try ' + ability}>{hint}</div>;
}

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
export function PlayControls({ studio, reset }: { studio: Studio; reset?: () => void; }) {
    const trial = studio.snapshot().testing;
    if (trial) {
        return (
            <>
                <button onClick={() => studio.finishTest(false)}>Back</button>
                <strong>Testing {trial.label}</strong>
                {reset && <button onClick={reset}>Restart</button>}
                {trial.label !== 'Camera' && trial.label !== 'creation' && (
                    <button
                        className="primary"
                        onClick={() => studio.finishTest(true)}
                    >
                        {trial.label === 'rule' ? 'Save rule' : 'Keep ability'}
                    </button>
                )}
            </>
        );
    }
    if (studio.room && !studio.room.host) {
        return <button onClick={() => void studio.leave()}>Leave room</button>;
    }
    return (
        <>
            {studio.room?.host && (
                <button onClick={() => studio.room?.pauseRound()}>
                    {studio.room.access.paused ? 'Resume' : 'Pause'}
                </button>
            )}
            <button onClick={() => studio.mode('Build')}>Edit world</button>
            {reset && (
                <button aria-label="Reset" onClick={reset}>
                    <RotateCcw />
                </button>
            )}
        </>
    );
}

interface SessionBarProps {
    readonly studio: Studio;
    readonly audio: SoundBank;
    readonly hud: Display;
    readonly restart: () => void;
}
function SessionBar({ studio, audio, hud, restart }: SessionBarProps) {
    const [muted, setMuted] = useState(audio.muted);
    return (
        <div className="hud top">
            <PlayControls
                studio={studio}
                reset={() => studio.room && !studio.snapshot().testing ? studio.room.setPlaying(true) : restart()}
            />
            <button
                aria-label="Mute"
                aria-pressed={muted}
                onClick={() => {
                    audio.muted = !muted;
                    setMuted(!muted);
                    if (audio.muted) {
                        audio.stop();
                    }
                    else {
                        audio.unlock();
                    }
                }}
            >
                {muted ? <VolumeX /> : <Volume2 />}
            </button>
            <TrialInstructions studio={studio} hud={hud} muted={muted} />
        </div>
    );
}

export function PlaySession(props: SessionProps) {
    const { studio, audio } = props;
    const { input, hud, restart } = usePlaySession(props);
    return (
        <>
            <SessionBar studio={studio} audio={audio} hud={hud} restart={restart} />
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
            <div className={hud.glow ? 'play-status lit' : 'play-status'} style={{ color: hud.glow }} role="status">
                {(hud.message || hud.lit) && <span>{hud.message || 'Lights on'}</span>}
            </div>
            <Stick input={input} />
            <ActionButtons
                input={input}
                hud={hud}
                fly={!!(studio.snapshot().testing?.world ?? studio.snapshot().world).objects.find((o) =>
                    o.id === hud.occupied
                )?.abilities?.enabled.includes('Fly')}
            />
            {!hud.driving && (
                <span className="key-hint">WASD move · Drag to look · Double-click to lock · Esc release</span>
            )}
        </>
    );
}

function ActionButtons({ input, hud, fly }: { input: PlayerInput; hud: Display; fly: boolean; }) {
    function button(code: string, label: string) {
        return (
            <button
                key={code}
                aria-label={label}
                onPointerDown={(event) => {
                    event.currentTarget.setPointerCapture(event.pointerId);
                    input.press(code);
                }}
                onLostPointerCapture={() => input.release(code)}
                onClick={(event) => {
                    if (!event.detail) {
                        input.press(code);
                        input.release(code);
                    }
                }}
            >
                <kbd>{code.slice(-1)}</kbd>
                {label}
            </button>
        );
    }
    return (
        <div className="hud bottom">
            {button('KeyC', 'Camera')}
            {fly && <>{button('KeyR', 'Ascend')}{button('KeyQ', 'Descend')}</>}
            {hud.driving && (
                <>
                    <strong>{hud.speed} km/h</strong>
                    {button('KeyH', 'Honk')}
                    {button('KeyF', 'Lights')}
                    <span className="pedals">{button('KeyW', 'Gas')}{button('KeyS', 'Brake')}</span>
                </>
            )}
            {hud.prompt && button('KeyE', hud.prompt)}
        </div>
    );
}
