import { RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useState, type PointerEvent } from 'react';
import { HostControls } from '../multiplayer/host-controls.tsx';

import { SoloPlay, type PlayFrame } from '../play/solo-play.ts';
import type { FjordScene } from '../scene/fjord-scene.ts';
import type { Studio } from '../world/studio.ts';
import { PlayerInput } from './player-input.ts';
import type { SoundBank } from './sound-bank.ts';

interface SessionProps {
    readonly scene: FjordScene;
    readonly canvas: HTMLCanvasElement;
    readonly studio: Studio;
    readonly audio: SoundBank;
}
interface Display {
    game?: PlayFrame['game'];
    prompt: string;
    speed: number;
    driving: boolean;
    occupied?: string;
    message: string;
    lit: boolean;
    glow: string | undefined;
}
function computeDisplay(frame: PlayFrame, colours: ReadonlyMap<string, string>): Display {
    let lit = false;
    let glow: string | undefined;
    for (const pose of frame.poses) {
        if (pose.lit) {
            lit = true;
            if (pose.id === frame.occupied) {
                glow = colours.get(pose.id);
            }
        }
    }
    return {
        game: frame.game,
        prompt: frame.prompt,
        message: frame.message,
        speed: Math.round(Math.abs(frame.speed) * 3.6),
        occupied: frame.occupied,
        driving: !!frame.occupied,
        lit,
        glow
    };
}
function startSession(props: SessionProps, input: PlayerInput, publish: (display: Display) => void) {
    const { scene, studio, canvas, audio } = props;
    const view = studio.snapshot();
    const world = view.testing?.world ?? view.world;
    const play = studio.room && !view.testing
        ? undefined
        : new SoloPlay(
            world,
            view.testing?.source,
            view.testing?.label === 'Camera' ? true : view.testing?.candidate ? 'workshop' : false
        );
    const colours = new Map(world.objects.map((item) => [item.id, item.light]));
    const detach = input.bind(canvas);
    let then = performance.now();
    let handle = 0;
    let driving = false;
    let previous = '';
    let lightUntil = 0;
    let glow: string | undefined;
    let lastFrame: PlayFrame | undefined;
    function render(now: number) {
        const elapsed = Math.max(0, (now - then) / 1000);
        then = now;
        if (!play && studio.room?.access.paused) {
            input.clear();
        }
        const sample = input.sample(driving, scene.aspect);
        const frame = play ? play.advance(elapsed, sample) : studio.room?.play?.advance(elapsed, sample);
        handle = requestAnimationFrame(render);
        if (!frame) {
            if (previous !== 'waiting') {
                publish({
                    message: 'Waiting for host…',
                    prompt: '',
                    speed: 0,
                    driving: false,
                    lit: false,
                    glow: undefined
                });
                previous = 'waiting';
            }
            return;
        }

        if (play || studio.room?.host || lastFrame?.tick !== frame.tick) {
            scene.play(frame, elapsed);
            lastFrame = frame;
        }
        for (const sound of frame.sounds) {
            audio.play(sound);
        }
        const display = computeDisplay(frame, colours);
        if (display.lit) {
            lightUntil = performance.now() + 550;
            glow = display.glow;
        }
        else if (performance.now() < lightUntil) {
            display.lit = true;
            display.glow = glow;
        }
        driving = display.driving;
        const signature = JSON.stringify(display);
        if (signature !== previous) {
            publish(display);
            previous = signature;
        }
    }
    handle = requestAnimationFrame(render);
    return () => {
        cancelAnimationFrame(handle);
        detach();
        audio.stop();
    };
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

export function PlaySession(props: SessionProps) {
    const { audio, studio, canvas, scene } = props;
    const [input] = useState(() => new PlayerInput());
    const [reset, setReset] = useState(0);
    const [muted, setMuted] = useState(audio.muted);
    const [hud, setHud] = useState<Display>({
        prompt: '',
        message: '',
        driving: false,
        lit: false,
        glow: undefined,
        speed: 0
    });
    useEffect(() => startSession({ audio, studio, canvas, scene }, input, setHud), [
        audio,
        studio,
        canvas,
        scene,
        input,
        reset
    ]);
    return (
        <>
            <div className="hud top">
                <PlayControls
                    studio={studio}
                    reset={() =>
                        studio.room && !studio.snapshot().testing ? studio.room.setPlaying(true) : setReset(reset + 1)}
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
            </div>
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
            />{' '}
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
