import { useCallback, useState } from 'react';

import { idleInput, SoloPlay } from '../../play/solo-play.ts';
import { computePreviewBounds, computePreviewDistance } from '../../scene/camera/camera-fit.ts';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import { PreviewCanvas } from '../../scene/preview-canvas.tsx';
import type { Studio } from '../studio.ts';
import type { Launch } from './launch.ts';

interface LaunchPreviewProps {
    readonly trial: Launch;
    readonly studio: Studio;
}

export function LaunchPreview({ trial, studio }: LaunchPreviewProps) {
    const [paused, pause] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const start = useCallback((scene: FjordScene) => startPreview(scene, trial), [trial]);
    return (
        <div className="swim-window">
            <PreviewCanvas
                world={trial.world}
                label={trial.kind + ' placement preview'}
                quality={studio.graphics.choice}
                rate={paused ? 0 : 1}
                start={start}
            />
            <button onClick={() => pause(!paused)}>{paused ? 'Resume preview' : 'Pause preview'}</button>
        </div>
    );
}

function startPreview(scene: FjordScene, { world, item, kind }: Launch) {
    const size = computePreviewBounds(item);
    scene.show(world.objects, '', { ghosts: [item.id], invalid: false, isolated: false });
    function begin() {
        const play = new SoloPlay(world);
        play.startAtCreation(item.id, scene.aspect);
        return play;
    }
    let play = begin();
    let time = 0;
    return (dt: number) => {
        time += dt;
        if (time > 4) {
            play = begin();
            time = 0;
        }
        const frame = play.advance(dt, { ...idleInput, move: time < 1 ? .35 : 0 });
        const body = frame.poses.find((o) => o.id === item.id);
        if (!body) {
            play = begin();
            time = 0;
            return;
        }
        const distance = item.travelDesign || kind === 'Bird' || kind === 'Vehicle'
            ? computePreviewDistance(size, { yaw: .39, elevation: .45, aspect: scene.aspect })
            : Math.max(
                4,
                size.height * 1.6,
                Math.hypot(size.width, size.depth) * 1.35 / Math.min(1, scene.aspect)
            );
        const camera = {
            x: body.x + distance * .38,
            y: body.y + size.bottom + size.height / 2 + distance * .48,
            z: body.z + distance * .93,
            yaw: .39,
            pitch: -.45
        };
        scene.play({ ...frame, camera }, dt);
    };
}
