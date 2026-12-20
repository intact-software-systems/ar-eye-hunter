import { adventureFor } from '../../games/create-adventure.ts';
import { challengeName } from '../../games/creative/challenge.ts';
import { SoloPlay } from '../../play/solo-play.ts';
import type { Studio } from '../../world/studio.ts';
import type { Playback, SessionDependencies } from '../use-play-session.ts';
import { startRendering } from './start-rendering.ts';

function previewSettings(testing: Playback['view']['testing']) {
    if (testing?.kind === 'object') {
        return {
            mode: testing.label === 'Camera' ? 'camera' : testing.candidate ? 'workshop' : 'trial',
            test: testing.label
        } as const;
    }
}

export function startSession(session: SessionDependencies) {
    const { studio, canvas, input, audio, demo, solo } = session;
    const view = demo ?? studio.snapshot();
    const { testing } = view;
    const world = testing?.world ?? view.world;
    const resumed = !studio.room && !testing && !demo ? session.returnToPlay?.takeAdventure(world) : undefined;
    const play = studio.room && !testing
        ? undefined
        : resumed ?? new SoloPlay(world, testing?.source, previewSettings(testing));
    solo.current = play;
    const soloPlay = !testing && !demo ? play : undefined;
    const sandbox = world.game ? undefined : soloPlay;
    if (sandbox) {
        input.navigation.spawn = sandbox.resetPoint();
    }

    const adventure = soloPlay && (adventureFor(world) || (sandbox && challengeName(world)));
    const ride = adventure ? 'ride' : undefined;
    const entry = studio.takeRelease() ?? ride;
    const launch = sandbox && entry !== ride ? entry : undefined;
    const filming = adventure ? undefined : sandbox;
    if (filming && world.terrain?.landscape === 'Archipelago') {
        filming.exploreShore();
    }
    const motion = sandbox ? window.matchMedia('(prefers-reduced-motion: reduce)') : undefined;
    const stopWatching = () => sandbox?.stopWatchingRelease();
    const shore = sandbox && !entry
        ? session.returnToPlay?.placedIdea(world)
        : sandbox && typeof entry === 'object' && entry.action === 'Ashore'
        ? entry.visit
        : undefined;
    const playback = { shore, session, view, world, play, sandbox, motion, filming };
    if (!resumed) {
        startAtEntry(playback, entry, stopWatching);
    }
    const detach = input.bind(canvas);
    const stop = startRendering(playback, launch);
    return () => {
        motion?.removeEventListener('change', stopWatching);
        stop();
        detach();
        audio.stop();
        solo.current = undefined;
    };
}

function startAtEntry(playback: Playback, entry: ReturnType<Studio['takeRelease']>, stopWatching: () => void) {
    const released = typeof entry === 'object' ? entry.visit : entry;
    const { session, view, world, play, sandbox, motion } = playback;
    const { returnToPlay, studio, canvas, scene, audio, demo } = session;
    const { testing } = view;
    if (!released) {
        if (testing?.libraryReturn && world.objects[0].swim) {
            session.watch({ id: testing.source, mode: 'Become' });
        }
        else if (testing?.label === 'World effect' || testing?.libraryReturn) {
            play?.startAtCreation(testing.source, scene.aspect);
        }
        else if (play && !testing && !demo) {
            returnToPlay?.resume(world, play);
        }
        return;
    }
    returnToPlay?.clear();
    const bond = studio.companion.snapshot().bond;
    // The camera may still have the workshop aspect until the next resize callback.
    const aspect = canvas.clientHeight ? canvas.clientWidth / canvas.clientHeight : scene.aspect;
    if (sandbox && bond?.world === world.id && bond.object === released) {
        sandbox.startAtCreation(released, aspect < 1 ? aspect * .68 : aspect, bond);
    }
    else if (sandbox && typeof entry === 'object' && entry.action === 'Nearby') {
        sandbox.visitCreation(released, aspect, 'nearby');
    }
    else if (sandbox && typeof entry === 'object' && (entry.action === 'Visit' || entry.action === 'Ashore')) {
        // Leave room to turn a landscape phone upright without moving the player after arrival.
        const fit = aspect > 1 && canvas.clientHeight <= 480 ? 1 / aspect : aspect;
        sandbox.visitCreation(released, fit);
    }
    else if (world.objects.some((item) => item.id === released && item.swim)) {
        if (sandbox && typeof entry === 'object' && entry.action === 'Become') {
            session.watch({ id: released, mode: 'Become' });
        }
        else if (sandbox && motion && !motion.matches) {
            sandbox.startAtCreation(released);
            motion.addEventListener('change', stopWatching, { once: true });
        }
        audio.cue('Release');
    }
    else {
        play?.startAtCreation(released, scene.aspect);
    }
}
