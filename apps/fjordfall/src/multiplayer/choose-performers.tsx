import { useState, type ReactNode } from 'react';

import { useAvailableDrawings, type DrawingChoice } from '../library/available-drawings.ts';
import { Thumbnail } from '../rules/target-picker.tsx';
import type { FjordWorld } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { validateWorld } from '../world/world-file.ts';
import { showStage } from './show-stage.ts';

interface PerformerProps {
    readonly studio: Studio;
    readonly back: () => void;
    readonly next: (stage: FjordWorld) => void;
    readonly preview: ReactNode;
}

export function ChoosePerformers({ studio, back, next, preview }: PerformerProps) {
    const drawings = useAvailableDrawings(studio);
    const [selected, select] = useState<DrawingChoice[]>([]);
    const [issue, explain] = useState('');
    if (preview) {
        return preview;
    }
    function prepare() {
        const [star, moon] = selected;
        if (!star) {
            return;
        }
        const stage = showStage(star.item, moon?.item);
        const problem = validateWorld(stage)[0];
        if (problem) {
            explain(problem);
            return;
        }
        next(stage);
    }
    return (
        <div className="room-setup">
            <strong>Choose one or two performers</strong>
            <small>Preview dancing miniatures before sharing. Your other drawings stay here.</small>
            {drawings?.notice && <p role="alert">{drawings.notice}</p>}
            {issue && <p role="alert">{issue}</p>}
            <div className="performers">
                {!drawings ? 'Opening drawings…' : !drawings.choices.length
                    ? 'Place a drawing in your world first.'
                    : drawings.choices.map((choice, i) => {
                        const chosen = selected.includes(choice);
                        return (
                            <button
                                key={i}
                                aria-pressed={chosen}
                                disabled={!chosen && selected.length === 2}
                                onClick={() => {
                                    explain('');
                                    select(
                                        chosen
                                            ? selected.filter((entry) => entry !== choice)
                                            : [...selected, choice]
                                    );
                                }}
                            >
                                <Thumbnail item={choice.item} fit />
                                {choice.label}
                            </button>
                        );
                    })}
            </div>
            <div className="room-actions">
                <button onClick={back}>Back</button>
                <button className="primary" disabled={!selected.length} onClick={prepare}>Preview stage</button>
            </div>
        </div>
    );
}
