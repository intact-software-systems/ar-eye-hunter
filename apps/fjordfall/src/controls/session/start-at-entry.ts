import type { Studio } from '../../world/studio.ts';
import type { Playback } from '../use-play-session.ts';

export function startAtEntry(playback: Playback, entry: ReturnType<Studio['takeRelease']>, stopWatching: () => void) {
    const released = typeof entry === 'object' ? entry.visit : entry;
    const { session, view, world, play, sandbox, motion } = playback;
    const { returnToPlay, studio, canvas, scene, audio, demo } = session;
    const { testing } = view;
    if (!released) {
        if (testing?.label === 'creation' && (testing.libraryReturn || testing.candidate) && world.objects[0].swim) {
            session.watch({ id: testing.source, mode: 'Become' });
        }
        else if (testing?.label === 'World effect' || testing?.libraryReturn) {
            play?.startAtCreation(testing.source, scene.aspect);
        }
        else if (play && !testing && !demo) {
            return returnToPlay?.resume(world, play);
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
    return released;
}
