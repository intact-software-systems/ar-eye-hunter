import { useEffect, useState } from 'react';

import type { RuleFocus } from '../rules/rule-editor.tsx';
import { SelectionTools } from './column-picker.tsx';
import { MotionSettings } from './motion-settings.tsx';
import { type ObjectPart, type PartTool } from './part-selection.ts';
import { Timeline } from './timeline.tsx';

interface PartFocus extends RuleFocus {
    readonly part: ObjectPart;
    readonly tool: PartTool;
}
interface SelectionFocus extends RuleFocus {
    readonly tool: PartTool;
    readonly part?: ObjectPart;
}

function focusTool(object: string, part?: ObjectPart, current?: PartTool): PartTool {
    return {
        object,
        part: part?.id ?? '',
        blocks: part?.hidden ? [] : part?.blocks ?? [],
        isolate: !!part && !part.hidden && !!current?.isolate,
        shape: part?.locked || part?.hidden ? 'Orbit' : current?.shape ?? 'Brush',
        subtract: current?.subtract ?? false
    };
}

export function PartEditor({ studio, item }: RuleFocus) {
    const tool = studio.snapshot().partTool;
    const part = item.parts?.find((entry) => entry.id === tool?.part);
    useEffect(() => () => studio.partTool(), [studio]);
    useEffect(() => {
        const current = studio.snapshot().partTool;
        const entry = item.parts?.find((other) => other.id === current?.part);
        studio.partTool(focusTool(item.id, entry, current));
    }, [studio, item]);
    if (!tool || tool.object !== item.id) {
        return null;
    }
    return (
        <>
            <PartPicker studio={studio} item={item} tool={tool} />
            {part && <PartVisibility studio={studio} item={item} part={part} tool={tool} />}
            {part?.hidden ? <small>Show this part to edit it.</small> : (
                <>
                    {!part?.locked && (
                        <SelectionEditor key={tool.part} studio={studio} item={item} tool={tool} part={part} />
                    )}
                    {part && (
                        <MotionSettings
                            part={part}
                            save={(next) => savePart({ studio, item, part, tool }, next)}
                        />
                    )}
                    {part && (
                        <Timeline
                            key={part.id}
                            studio={studio}
                            part={part}
                            save={(next) => savePart({ studio, item, part, tool }, next)}
                        />
                    )}
                </>
            )}
        </>
    );
}

function PartPicker({ studio, item, tool }: SelectionFocus) {
    return (
        <label>
            Edit part<select
                value={tool.part}
                style={{ maxWidth: '65%' }}
                onChange={(event) =>
                    studio.partTool(
                        focusTool(item.id, item.parts?.find((entry) => entry.id === event.target.value))
                    )}
            >
                <option value="">New part</option>
                {item.parts?.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                        {entry.name}
                        {entry.locked ? ' · Locked' : ''}
                        {entry.hidden ? ' · Hidden' : ''}
                    </option>
                ))}
            </select>
        </label>
    );
}
function savePart({ studio, item, part }: PartFocus, next: ObjectPart) {
    if (studio.selection !== item) {
        return false;
    }
    return studio.update({ ...item, parts: item.parts?.map((entry) => entry.id === part.id ? next : entry) });
}

function PartVisibility(focus: PartFocus) {
    const { studio, tool, part, item } = focus;
    function remove() {
        const parts = item.parts?.filter((entry) => entry.id !== part.id);
        const { parts: removed, ...rest } = item;
        if (studio.update(parts?.length ? { ...rest, parts } : rest)) {
            studio.partTool(focusTool(item.id));
        }
    }

    return (
        <>
            <div className="row">
                <button onClick={() => savePart(focus, { ...part, locked: !part.locked })}>
                    {part.locked ? 'Unlock' : 'Lock'}
                </button>
                <button onClick={() => savePart(focus, { ...part, hidden: !part.hidden })}>
                    {part.hidden ? 'Show' : 'Hide'}
                </button>
                <button
                    disabled={part.hidden}
                    aria-pressed={tool.isolate}
                    onClick={() => studio.partTool({ ...tool, isolate: !tool.isolate })}
                >
                    Isolate
                </button>
            </div>
            <button disabled={part.locked || part.hidden} onClick={remove}>Ungroup part</button>
        </>
    );
}

function SelectionEditor({ studio, item, tool, part }: SelectionFocus) {
    const [name, setName] = useState(part?.name ?? '');
    useEffect(() => setName(part?.name ?? ''), [part?.name]);
    function commit() {
        const { blocks } = tool;
        if (!blocks.length || !name.trim() || studio.selection !== item) {
            return;
        }
        const next: ObjectPart = part ? { ...part, name: name.trim(), blocks } : {
            id: studio.nextId(),
            name: name.trim(),
            blocks,
            pivot: blocks[Math.floor(blocks.length / 2)],
            locked: false,
            hidden: false,
            ability: 'Manual',
            axis: 'y',
            travel: 3,
            light: item.light
        };
        const updated = part
            ? savePart({ studio, item, part, tool }, next)
            : studio.update({ ...item, parts: [...item.parts ?? [], next] });
        if (updated) {
            studio.partTool(focusTool(item.id, next));
        }
    }
    return (
        <>
            <SelectionTools studio={studio} item={item} tool={tool} />
            <label>
                Part name<input
                    maxLength={48}
                    style={{ width: '65%' }}
                    value={name}
                    placeholder="e.g. Rotor"
                    onChange={(event) => setName(event.target.value)}
                />
            </label>
            <button className="primary" disabled={!tool.blocks.length || !name.trim()} onClick={commit}>
                {part ? 'Save selection and name' : 'Create part'}
            </button>
        </>
    );
}
