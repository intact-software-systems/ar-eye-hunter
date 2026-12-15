import { useState } from 'react';

import type { SoundBank } from '../controls/sound-bank.ts';
import { Stage } from '../scene/stage.tsx';
import { openStudioView } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { createLagoon } from './lagoon.ts';

interface LagoonDemoProps {
    readonly studio: Studio;
    readonly audio: SoundBank;
    readonly close: () => void;
}

export function LagoonDemo({ studio, audio, close }: LagoonDemoProps) {
    const [view] = useState(() => openStudioView(createLagoon(), true));
    const [lit, setLit] = useState(false);
    return (
        <div className="studio play">
            <Stage studio={studio} audio={audio} view={view} backHome={close} onLantern={setLit} />
            <output
                aria-label="Shore lantern"
                className="play-status"
                style={{ top: 'calc(env(safe-area-inset-top) + 76px)', bottom: 'auto' }}
            >
                {lit && 'Lantern lit'}
            </output>
        </div>
    );
}
