import { useEffect, useMemo, useState } from 'react';
import { PartAbility } from './motion-settings.tsx';

import { AREA, computeVolume, GRID_SIZE } from '../drawing/extrusion.ts';
import type { RuleFocus } from '../rules/rule-editor.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import type { ObjectPart, PartTool } from './part-selection.ts';
import { focusTool } from './selection-draft.ts';
import { RecordingPreview, Timeline } from './timeline.tsx';
import './animate-editor.css';

function wholeCreation(item: WorldObject): ObjectPart {
    const volume = computeVolume(item.sketch);
    const x = Math.floor((volume.minX + volume.maxX) / 2);
    const row = Math.floor((volume.minRow + volume.maxRow) / 2);
    const layer = Math.floor((volume.minZ + volume.maxZ) / 2);
    return {
        whole: true,
        id: '',
        name: 'Whole creation',
        blocks: [],
        pivot: layer * AREA + row * GRID_SIZE + x,
        axis: 'y',
        travel: 3,
        light: item.light,
        ability: 'Manual',
        hidden: false,
        locked: false
    };
}

function saveAnimation({ studio, item }: RuleFocus, next: ObjectPart) {
    if (studio.selection !== item) {
        return false;
    }
    const tracks = item.parts ?? [];
    if (next.whole && !next.clip) {
        const parts = tracks.filter((track) => !track.whole);
        const { parts: removed, ...rest } = item;
        return studio.update(parts.length ? { ...rest, parts } : rest);
    }
    if (!next.id && tracks.length >= 32) {
        studio.message('Free a part slot before adding whole creation motion.');
        return false;
    }
    const parts = next.id
        ? tracks.map((track) => track.id === next.id ? next : track)
        : [...tracks, { ...next, id: studio.nextId() }];
    return studio.update({ ...item, parts });
}

export function AnimateEditor({ studio, item }: RuleFocus) {
    const [target, select] = useState('');
    const part = useMemo(
        () => item.parts?.find((entry) => target ? entry.id === target : entry.whole) ?? wholeCreation(item),
        [item, target]
    );
    useEffect(() => {
        studio.partTool({ ...focusTool(item.id, part), shape: 'Orbit' });
        return () => studio.partTool();
    }, [studio, item.id, part]);
    const save = (next: ObjectPart) => saveAnimation({ studio, item }, next);
    const tool = studio.snapshot().partTool;
    if (tool?.gesture) {
        return <GestureReview studio={studio} item={item} part={part} tool={tool} />;
    }
    return (
        <>
            <label>
                Animate target<select
                    value={part.whole ? '' : part.id}
                    onChange={(event) => select(event.target.value)}
                >
                    <option value="">Whole creation</option>
                    {item.parts?.filter((track) => !track.whole).map((track) => (
                        <option key={track.id} value={track.id}>{track.name}</option>
                    ))}
                </select>
            </label>
            <small>Choose a motion or use Parts to select a tail, wing or wheel.</small>
            {part.hidden || part.locked
                ? <p>Show and unlock this part in Parts to animate it.</p>
                : (
                    <>
                        {tool && (
                            <button
                                onClick={() =>
                                    studio.partTool({ ...tool, pose: undefined, gesture: { kind: 'Record' } })}
                            >
                                Record movement
                            </button>
                        )}
                        {part.clip && tool && (
                            <>
                                <PartAbility part={part} save={save} animate />
                                <button
                                    onClick={() =>
                                        studio.partTool({ ...tool, pose: undefined, gesture: { kind: 'Pivot' } })}
                                >
                                    Pick pivot
                                </button>
                            </>
                        )}
                        <Timeline key={part.id} studio={studio} part={part} save={save} />
                    </>
                )}
        </>
    );
}

function GestureReview(
    { studio, item, part, tool }: RuleFocus & { readonly part: ObjectPart; readonly tool: PartTool; }
) {
    const save = (next: ObjectPart) => saveAnimation({ studio, item }, next);
    if (tool?.gesture?.kind === 'Record') {
        const clip = tool.gesture.clip;
        const close = () => studio.partTool({ ...tool, gesture: undefined, pose: undefined });
        return (
            <>
                <p>Drag across the view to move left, right, up or down. Use Front for the closest match.</p>
                {clip && <p>{clip.duration.toFixed(1)} seconds · {clip.keys.length} keys. Drag again to replace.</p>}
                {clip && <RecordingPreview studio={studio} clip={clip} part={part} save={save} />}
                <button
                    disabled={!clip}
                    onClick={() => {
                        if (
                            clip &&
                            save({
                                ...part,
                                clip,
                                ability: !part.clip && part.ability === 'Manual' ? 'Automatic' : part.ability
                            })
                        ) {
                            close();
                        }
                    }}
                >
                    Keep recording
                </button>
                <button onClick={close}>Discard recording</button>
            </>
        );
    }
    if (tool?.gesture) {
        const hit = tool.gesture.hit;
        return (
            <>
                <p>Tap a block to set the centre of rotation.</p>
                <button
                    disabled={!hit}
                    onClick={() => {
                        if (hit) {
                            save({ ...part, pivot: hit.block });
                            studio.partTool({ ...tool, gesture: undefined });
                        }
                    }}
                >
                    Use pivot
                </button>
                <button onClick={() => studio.partTool({ ...tool, gesture: undefined })}>Cancel</button>
            </>
        );
    }
    return null;
}
