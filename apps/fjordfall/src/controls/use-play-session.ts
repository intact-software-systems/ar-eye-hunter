import { useEffect, useRef, useState } from 'react';
import type { ReturnToPlay } from './return-to-play.ts';

import { SoloPlay, type PlayFrame, type SoloFrame } from '../play/solo-play.ts';
import type { FjordScene } from '../scene/fjord-scene.ts';
import { terrainCell } from '../terrain/voxel-world.ts';
import type { GroundPoint } from '../world/fjord-world.ts';
import type { StudioView } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { PlayerInput } from './player-input.ts';
import type { SoundBank } from './sound-bank.ts';

export interface SessionProps {
    readonly returnToPlay?: ReturnToPlay;
    readonly demo?: StudioView;
    readonly backHome?: () => void;
    readonly scene: FjordScene;
    readonly canvas: HTMLCanvasElement;
    readonly studio: Studio;
    readonly audio: SoundBank;
}
export interface Display {
    controller?: boolean;
    trialSuccess?: SoloPlay['trialSuccess'];
    portal?: string;
    directions?: string;
    flightHeight?: string;
    underwater?: boolean;
    feeding?: boolean;
    jumping?: boolean;
    game?: PlayFrame['game'];
    focus?: string;
    prompt: string;
    speed: number;
    driving: boolean;
    occupied?: string;
    message: string;
    lit: boolean;
    glow: string | undefined;
}
const idleDisplay: Display = { prompt: '', message: '', driving: false, lit: false, glow: undefined, speed: 0 };

interface PlaySessionState {
    readonly feed: (id: string) => void;
    readonly remember: (creation?: string) => GroundPoint | undefined;
    readonly input: PlayerInput;
    readonly hud: Display;
    readonly restart: () => void;
}

export function usePlaySession(props: SessionProps): PlaySessionState {
    const { audio, studio, canvas, scene, demo, returnToPlay } = props;
    const solo = useRef<SoloPlay | undefined>(undefined);
    const [input] = useState(() => new PlayerInput());
    const [reset, setReset] = useState(0);

    const [hud, setHud] = useState<Display>(idleDisplay);
    useEffect(() => startSession({ audio, studio, canvas, scene, demo, returnToPlay }, input, setHud, solo), [
        audio,
        studio,
        canvas,
        scene,
        input,
        demo,
        reset,
        returnToPlay
    ]);
    function remember(creation?: string) {
        if (solo.current) {
            return returnToPlay?.remember(studio.snapshot().world, creation, solo.current);
        }
    }
    function feed(id: string) {
        solo.current?.feed(id);
    }
    return { input, hud, remember, feed, restart: () => setReset((value) => value + 1) };
}

function computeDisplay(
    frame: SoloFrame,
    colours: ReadonlyMap<string, string>
): Display {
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
    const depth = frame.depth;
    return {
        underwater: depth !== undefined && depth > 0,
        flightHeight: depth === undefined
            ? undefined
            : depth > 0
            ? 'Underwater · ' + depth.toFixed(1) + ' m deep'
            : Math.round(frame.camera.y) + ' m',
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
function previewMode({ testing }: StudioView) {
    if (testing?.label === 'Camera') {
        return true;
    }
    return testing?.candidate ? 'workshop' : false;
}

function createDisplayReader(view: StudioView) {
    const world = view.testing?.world ?? view.world;
    const colours = new Map(world.objects.map((item) => [item.id, item.light]));
    let lightUntil = 0;
    let glow: string | undefined;
    return (frame: PlayFrame, now: number) => {
        const display = computeDisplay(frame, colours);
        if (world.game?.diving && world.terrain) {
            const { x, y, z } = frame.camera;
            const cell = { x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) };
            while (terrainCell(world.terrain, cell) === 'Water') {
                cell.y++;
            }
            if (cell.y > y) {
                display.underwater = true;
                display.flightHeight = 'Underwater · ' + (cell.y - y).toFixed(1) + ' m deep';
            }
        }
        if (display.lit) {
            lightUntil = now + 550;
            glow = display.glow;
        }
        else if (now < lightUntil) {
            display.lit = true;
            display.glow = glow;
        }
        return display;
    };
}

function startSession(
    props: SessionProps,
    input: PlayerInput,
    publish: (display: Display) => void,
    solo: React.RefObject<SoloPlay | undefined>
) {
    const { scene, studio, canvas, audio } = props;
    const view = props.demo ?? studio.snapshot();
    const world = view.testing?.world ?? view.world;
    const play = studio.room && !view.testing
        ? undefined
        : new SoloPlay(world, view.testing?.source, previewMode(view), view.testing?.label);
    const sandbox = !view.testing && !props.demo && !world.game && !studio.room ? play : undefined;
    const released = studio.takeRelease();
    solo.current = play;
    if (released) {
        props.returnToPlay?.clear();
        if (world.objects.some((item) => item.id === released && item.swim)) {
            scene.water.release(released);
        }
        else {
            play?.startAtCreation(released, scene.aspect);
        }
    }
    else if (play && !view.testing && !props.demo) {
        props.returnToPlay?.resume(world, play);
    }
    const displayFor = createDisplayReader(view);
    const detach = input.bind(canvas);
    let then = performance.now();
    let handle = 0;
    let driving = false;
    let previous = '';
    let lastFrame: PlayFrame | undefined;
    function render(now: number) {
        const seconds = Math.max(0, (now - then) / 1000);
        const elapsed = play && !view.testing && !props.demo && !studio.room ? input.soloElapsed(seconds) : seconds;
        then = now;
        if (play && (input.previewing || elapsed === 0 && lastFrame)) {
            input.clear();
            handle = requestAnimationFrame(render);
            return;
        }
        if (!play && studio.room?.access.paused) {
            input.clear();
        }
        else if (document.hidden || !document.hasFocus() || document.querySelector('dialog[open]')) {
            input.controller.clear();
        }
        else {
            input.controller.poll(seconds);
        }
        const travel = input.takeTravel();
        const sample = input.sample(driving, scene.aspect);
        const frame = play ? play.advance(elapsed, sample, input.view) : studio.room?.play?.advance(elapsed, sample);
        handle = requestAnimationFrame(render);
        if (!frame) {
            if (previous !== 'waiting') {
                publish({ ...idleDisplay, message: 'Waiting for host…' });
                previous = 'waiting';
            }
            return;
        }

        const focus = input.view ? undefined : sandbox?.focus();
        if (play || studio.room?.host || lastFrame?.tick !== frame.tick) {
            scene.play(frame, elapsed, focus);
            lastFrame = frame;
        }
        for (const sound of frame.sounds) {
            audio.play(sound);
        }
        const display = displayFor(frame, now);
        display.controller = input.controller.connected;
        if (sandbox) {
            display.focus = focus;
            display.directions = input.navigation.update(frame, sandbox.walkingView(), input.view);
        }
        else if (!play && input.navigation.target) {
            display.directions = input.navigation.update(frame, undefined, undefined);
        }
        display.trialSuccess = play?.trialSuccess;
        if (play && !view.testing && !props.demo && !input.view && view.portals.length) {
            display.portal = play.nearbyPortal(view.portals);
        }
        if (
            travel && play && !props.demo && !view.testing && !input.view && !frame.occupied &&
            (display.portal || view.returnWorld)
        ) {
            void studio.travel(display.portal);
        }
        display.feeding = play?.feeding;
        display.jumping = input.view && input.view !== 'Fly' ? play?.jumping(input.view.id) : undefined;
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
