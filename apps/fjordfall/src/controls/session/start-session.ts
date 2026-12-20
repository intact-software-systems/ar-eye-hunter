import { adventureFor } from '../../games/create-adventure.ts';
import { challengeName } from '../../games/creative/challenge.ts';
import { SoloPlay } from '../../play/solo-play.ts';
import type { Playback, SessionDependencies } from '../use-play-session.ts';
import { startRendering } from './rendering/start-rendering.ts';
import { startAtEntry } from './start-at-entry.ts';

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
    const resumed = !studio.room && !testing && !demo ? session.returnToPlay?.takeSession(world) : undefined;
    const play = studio.room && !testing
        ? undefined
        : resumed?.play ?? new SoloPlay(world, testing?.source, previewSettings(testing));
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
        session.selectSubject(startAtEntry(playback, entry, stopWatching));
    }
    else {
        session.selectSubject(resumed.swimmer?.id ?? resumed.subject);
        if (resumed.swimmer) {
            session.watch(resumed.swimmer);
        }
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
