import { fantasyDestination } from '../../../games/fantasy/destination.ts';
import type { Display, Playback } from '../../use-play-session.ts';
import type { DisplayFrame } from './compute-display.ts';
import { createAdventureMemory } from './create-adventure-memory.ts';
import { createDisplayReader } from './create-display-reader.ts';
import { createShellMemory } from './create-shell-memory.ts';
import { createSoundscape } from './create-soundscape.ts';

interface FrameFeedback extends DisplayFrame {
    readonly dismiss?: () => void;
    readonly travel: boolean;
}

export function createFrameFeedback(playback: Playback, localPlay: Playback['play']) {
    const { session, play, sandbox, view } = playback;
    const { studio, audio, input } = session;
    const displayFor = createDisplayReader(playback);
    const visit = localPlay ? createAdventureMemory(playback.world, localPlay, studio.companion) : undefined;
    const shore = localPlay && sandbox ? createShellMemory(localPlay, studio.companion) : undefined;
    const soundscape = play ? createSoundscape(audio, fantasyDestination(playback.world.game)) : undefined;
    const falls = playback.world.terrain?.edits['1,3,-6'] === 'Water' &&
        playback.world.objects.some((o) => o.id === 'river-foam');
    let nextDrop = 0;

    return function feedback ({ frame, presented, now, focus, dismiss, travel }: FrameFeedback): Display {
        for (const sound of frame.sounds) {
            audio.play(sound);
        }
        soundscape?.(frame);
        if (falls && frame.tick >= nextDrop && Math.hypot(frame.camera.x - 2, frame.camera.z + 6) < 10) {
            audio.echo([742, 601, 412]);
            nextDrop = frame.tick + 172;
        }
        const display = displayFor({ frame, presented, now, focus });
        if (dismiss) {
            display.reunion = { dismiss };
        }
        const recall = visit?.(frame, studio.snapshot().worlds);
        if (shore && !input.view && 'shellBank' in frame) {
            const found = shore(frame, studio.snapshot().worlds);
            display.message ||= found ?? '';
        }
        if (recall && display.companionGuide) {
            display.companionGuide += ' · ' + recall;
        }
        if (travel && localPlay && !input.view && !frame.occupied && (display.portal || view.returnWorld)) {
            void studio.travel(display.portal);
        }

        return display;
    };
}
