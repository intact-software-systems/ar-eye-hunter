import { useMemo, useState } from 'react';

import { MotionPreview } from '../../abilities/motion-preview.tsx';
import { followingCompanion } from '../../play/companions/travelling-companion.ts';
import { prepareIsland } from '../../swimming/prepare-island.ts';
import { SwimPreview } from '../../swimming/swim-preview.tsx';
import type { WorldObject } from '../fjord-world.ts';
import type { Studio } from '../studio.ts';

interface PreviewProps {
    readonly studio: Studio;
    readonly model: WorldObject;
    readonly tryWater: () => void;
    readonly disabled: boolean;
    readonly movement: 'Fly' | 'Swim';
    readonly extraWings: boolean;
    readonly addWings: (extra: boolean) => void;
}

export function CompanionPreview({ studio, model, movement, extraWings, addWings, tryWater, disabled }: PreviewProps) {
    const [paused, pause] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const item = useMemo(() => followingCompanion(model, movement, !extraWings), [model, movement, extraWings]);
    const water = useMemo(() => {
        if (!item.swim) {
            return;
        }
        const preview = prepareIsland({ studio, item }, 'Preview');
        if (preview.island) {
            return { ...preview.island, objects: [preview.fish] };
        }
    }, [studio, item]);
    if (movement === 'Swim') {
        return water
            ? (
                <div className="friend-preview">
                    <div className="swim-window">
                        <SwimPreview
                            sideView
                            world={water}
                            quality={studio.graphics.choice}
                            paused={paused}
                            placement={false}
                        />
                    </div>
                    <button onClick={() => pause(!paused)}>{paused ? 'Resume preview' : 'Pause preview'}</button>
                    <button className="primary" disabled={disabled} onClick={tryWater}>Try Archipelago</button>
                </div>
            )
            : null;
    }
    return (
        <div className="friend-preview">
            <MotionPreview studio={studio} item={item} choice="Fly" />
            <button aria-pressed={extraWings} onClick={() => addWings(!extraWings)}>Extra wings</button>
        </div>
    );
}
