import { useMemo, useState, type ReactNode } from 'react';

import { useAvailableDrawings, type DrawingChoice, type SavedDrawing } from '../library/available-drawings.ts';
import { drawingGift } from '../library/drawing-gift.ts';
import { Thumbnail } from '../rules/target-picker.tsx';
import type { FjordWorld } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { validateWorld } from '../world/world-file.ts';
import { firstFlight, flightPlaces } from './first-flight.ts';
import { showStage } from './show-stage.ts';

interface DrawingProps {
    readonly intent: 'Gift' | 'Show' | 'Story';
    readonly studio: Studio;
    readonly back: () => void;
    readonly next: (copy: FjordWorld) => void;
    readonly preview: ReactNode;
}

export function ChooseDrawings({ studio, back, next, preview, intent }: DrawingProps) {
    const gift = intent === 'Gift';
    const story = intent === 'Story';
    const [place, choosePlace] = useState<typeof flightPlaces[number]>(flightPlaces[0]);
    const drawings = useAvailableDrawings(studio);
    const [separate, showAll] = useState(false);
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
        const copy = story
            ? firstFlight(star.item, place)
            : gift
            ? drawingGift(star.item)
            : showStage(star.item, moon?.item);
        const problem = validateWorld(copy)[0];
        if (problem) {
            explain(problem);
            return;
        }
        next(copy);
    }
    return (
        <div className="room-setup">
            <strong>{story ? 'First flight' : gift ? 'Choose a gift' : 'Choose one or two performers'}</strong>
            <small>
                {intent !== 'Show'
                    ? 'Pick one drawing. Your other work stays here.'
                    : 'Check the miniatures before sharing. Your other drawings stay here.'}
            </small>
            {story && <StorySetting value={place} onChange={choosePlace} />}
            {drawings?.notice && <p role="alert">{drawings.notice}</p>}
            {issue && <p role="alert">{issue}</p>}
            <Choices
                drawings={drawings}
                separate={separate}
                showAll={() => showAll(true)}
                selected={selected}
                single={intent !== 'Show'}
                change={(items) => {
                    explain('');
                    select(items);
                }}
            />
            <div className="room-actions">
                <button onClick={back}>Back</button>
                <button className="primary" disabled={!selected.length} onClick={prepare}>
                    {story ? 'Preview story' : gift ? 'Preview gift' : 'Preview stage'}
                </button>
            </div>
        </div>
    );
}

interface StorySettingProps {
    readonly value: typeof flightPlaces[number];
    readonly onChange: (place: typeof flightPlaces[number]) => void;
}

function StorySetting({ value, onChange }: StorySettingProps) {
    return (
        <label className="story-setting">
            Story setting
            <select value={value} onChange={(event) => onChange(flightPlaces[event.target.selectedIndex])}>
                {flightPlaces.map((setting) => <option key={setting}>{setting}</option>)}
            </select>
        </label>
    );
}

interface ChoicesProps {
    readonly separate: boolean;
    readonly showAll: () => void;
    readonly drawings: ReturnType<typeof useAvailableDrawings>;
    readonly selected: DrawingChoice[];
    readonly single: boolean;
    readonly change: (items: DrawingChoice[]) => void;
}
function groupDrawings(choices: readonly SavedDrawing[]) {
    const groups = new Map<string, SavedDrawing[]>();
    for (const choice of choices) {
        const { id, x, z, height, turns, libraryVersion, ...drawing } = choice.item;
        const key = JSON.stringify(drawing);
        const group = groups.get(key);
        if (group) {
            group.push(choice);
        }
        else {
            groups.set(key, [choice]);
        }
    }
    return [...groups.values()];
}

function Choices({ drawings, selected, single, change, separate, showAll }: ChoicesProps) {
    const groups = useMemo(() => groupDrawings(drawings?.choices ?? []), [drawings]);
    const cards = separate ? drawings?.choices.map((choice) => [choice]) ?? [] : groups;
    return (
        <div className="performers">
            {!drawings ? 'Opening drawings…' : !drawings.choices.length
                ? 'Place a drawing in your world first.'
                : cards.map((group, i) => {
                    const choice = group[0];
                    const chosen = selected.includes(choice);
                    return (
                        <button
                            key={i}
                            aria-pressed={chosen}
                            disabled={!chosen && !single && selected.length === 2}
                            onClick={() => {
                                change(
                                    chosen
                                        ? selected.filter((entry) => entry !== choice)
                                        : single
                                        ? [choice]
                                        : [...selected, choice]
                                );
                            }}
                        >
                            <Thumbnail item={choice.item} fit />
                            <small>{[...new Set(group.map((copy) => copy.source))].join(' · ')}</small>
                            {choice.item.name}
                        </button>
                    );
                })}
            {drawings && !separate && groups.length < drawings.choices.length && (
                <button onClick={showAll}>Show separate copies</button>
            )}
        </div>
    );
}
