import { useState, type ReactNode } from 'react';

import { useAvailableDrawings, type DrawingChoice } from '../library/available-drawings.ts';
import { drawingGift } from '../library/drawing-gift.ts';
import { Thumbnail } from '../rules/target-picker.tsx';
import type { FjordWorld } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { validateWorld } from '../world/world-file.ts';
import { showStage } from './show-stage.ts';

interface DrawingProps {
    readonly gift?: boolean;
    readonly studio: Studio;
    readonly back: () => void;
    readonly next: (copy: FjordWorld) => void;
    readonly preview: ReactNode;
}

export function ChooseDrawings({ studio, back, next, preview, gift }: DrawingProps) {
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
        const copy = gift ? drawingGift(star.item) : showStage(star.item, moon?.item);
        const problem = validateWorld(copy)[0];
        if (problem) {
            explain(problem);
            return;
        }
        next(copy);
    }
    return (
        <div className="room-setup">
            <strong>{gift ? 'Choose a gift' : 'Choose one or two performers'}</strong>
            <small>
                {gift
                    ? 'Pick one drawing. Your other work stays here.'
                    : 'Check the miniatures before sharing. Your other drawings stay here.'}
            </small>
            {drawings?.notice && <p role="alert">{drawings.notice}</p>}
            {issue && <p role="alert">{issue}</p>}
            <Choices
                drawings={drawings}
                selected={selected}
                gift={gift}
                change={(items) => {
                    explain('');
                    select(items);
                }}
            />
            <div className="room-actions">
                <button onClick={back}>Back</button>
                <button className="primary" disabled={!selected.length} onClick={prepare}>
                    {gift ? 'Preview gift' : 'Preview stage'}
                </button>
            </div>
        </div>
    );
}

interface ChoicesProps {
    readonly drawings: ReturnType<typeof useAvailableDrawings>;
    readonly selected: DrawingChoice[];
    readonly gift?: boolean;
    readonly change: (items: DrawingChoice[]) => void;
}
function Choices({ drawings, selected, gift, change }: ChoicesProps) {
    return (
        <div className="performers">
            {!drawings ? 'Opening drawings…' : !drawings.choices.length
                ? 'Place a drawing in your world first.'
                : drawings.choices.map((choice, i) => {
                    const chosen = selected.includes(choice);
                    return (
                        <button
                            key={i}
                            aria-pressed={chosen}
                            disabled={!chosen && !gift && selected.length === 2}
                            onClick={() => {
                                change(
                                    chosen
                                        ? selected.filter((entry) => entry !== choice)
                                        : gift
                                        ? [choice]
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
    );
}
