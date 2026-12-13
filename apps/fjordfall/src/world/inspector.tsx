import {
    Copy,
    Plus,
    RotateCw,
    Trash2
} from 'lucide-react';
import { useState } from 'react';
import { EditCreation } from '../multiplayer/editing-preview.tsx';
import { Reconnect } from '../rules/reconnect.tsx';
import { PersonalityPicker } from '../swimming/personality-picker.tsx';
import { GroupTools, toggleMember } from './group-tools.tsx';

import { AbilityEditor } from '../abilities/ability-editor.tsx';
import type { SoundBank } from '../controls/sound-bank.ts';
import { mirrorAxes, shapes, type Brush } from '../drawing/block-stroke.ts';
import { Swatches } from '../drawing/drawing-tools.tsx';
import {
    computeSize,
    computeVolume,
    MAX_DEPTH
} from '../drawing/extrusion.ts';
import { GameEditor } from '../games/game-editor.tsx';
import { AnimateEditor } from '../parts/animate-editor.tsx';
import { PartEditor } from '../parts/part-editor.tsx';
import { BehaviorEditor } from '../play/behavior-editor.tsx';
import { Thumbnail, type RuleFocus } from '../rules/rule-editor.tsx';
import { SwimWorkshop } from '../swimming/swim-workshop.tsx';
import { TerrainEditor } from '../terrain/terrain-editor.tsx';
import { ruleDependsOnDeletion, type WorldObject } from './fjord-world.ts';
import { PhysicalProperties } from './physical-properties.tsx';
import type { Studio } from './studio.ts';

function Depth({ studio, item }: { studio: Studio; item: WorldObject; }) {
    const sketch = item.sketch;
    const [drag, setDrag] = useState<number>();
    function change(next: typeof sketch) {
        const changed = { ...item, sketch: next };
        if (studio.snapshot().pending) {
            studio.preview(changed);
        }
        else {
            studio.update(changed);
        }
    }
    const volume = computeVolume(sketch);
    const size = computeSize(volume);
    return (
        <>
            <label>
                Depth · {drag ?? sketch.depth} blocks<input
                    type="range"
                    min="1"
                    max={MAX_DEPTH}
                    value={drag ?? sketch.depth}
                    onPointerDown={(event) => {
                        event.currentTarget.setPointerCapture(event.pointerId);
                        setDrag(sketch.depth);
                    }}
                    onChange={(event) => {
                        const depth = event.target.valueAsNumber;
                        if (drag === undefined) {
                            studio.depth(depth);
                        }
                        else {
                            setDrag(depth);
                        }
                    }}
                    onPointerUp={(event) => {
                        setDrag(undefined);
                        if (event.currentTarget.valueAsNumber !== sketch.depth) {
                            studio.depth(event.currentTarget.valueAsNumber);
                        }
                    }}
                    onLostPointerCapture={() => setDrag(undefined)}
                />
            </label>
            <small>{volume.count} blocks · {size.width.toFixed(1)} × {size.depth.toFixed(1)} m footprint</small>
            {Object.keys(sketch.overrides).length > 0 && (
                <div>
                    {volume.hidden} hidden edits
                    <button
                        onClick={() => change({ ...sketch, overrides: {} })}
                    >
                        Reset blocks
                    </button>
                </div>
            )}
        </>
    );
}
function Placement({ studio, item }: { studio: Studio; item: WorldObject; }) {
    const { invalid } = studio.snapshot();
    return (
        <>
            <h2>Place {item.name}</h2>
            <p>Drag to position. Tap a creation to stack. Keep the spawn pad clear.</p>
            <div className="row">
                {(['x', 'z'] as const).map((axis) => (
                    <label key={axis}>
                        {axis.toUpperCase()}
                        <input
                            type="number"
                            value={item[axis]}
                            step="0.1"
                            onChange={(event) =>
                                studio.placeAt({
                                    ...item,
                                    [axis]: studio.gridSnap
                                        ? Math.round(event.target.valueAsNumber || 0)
                                        : Number(event.target.value)
                                })}
                        />
                    </label>
                ))}
                <button aria-label="Rotate" onClick={() => studio.preview({ ...item, turns: (item.turns + 1) % 4 })}>
                    <RotateCw />
                </button>
            </div>
            <label>
                Height (m)<input
                    type="number"
                    min="0"
                    max="64"
                    step="0.1"
                    value={item.height ?? 0}
                    onChange={(event) =>
                        studio.preview({ ...item, height: Math.min(64, Math.max(0, Number(event.target.value))) })}
                />
            </label>
            <label>
                <input
                    type="checkbox"
                    checked={studio.gridSnap}
                    onChange={(event) => {
                        studio.gridSnap = event.target.checked;
                        studio.preview(
                            studio.gridSnap ? { ...item, x: Math.round(item.x), z: Math.round(item.z) } : item
                        );
                    }}
                />Grid snap
            </label>
            <Depth studio={studio} item={item} />
            {invalid && <p className="warning">{invalid}</p>}
            <div className="row">
                <button onClick={() => studio.cancelPlacement()}>Cancel</button>
                <button className="primary" disabled={!!invalid} onClick={() => studio.place()}>Place</button>
            </div>
        </>
    );
}
function Properties({ studio, item }: RuleFocus) {
    return (
        <details>
            <summary>Properties</summary>
            <label>
                Solid<input
                    type="checkbox"
                    checked={item.solid}
                    onChange={() => studio.update({ ...item, solid: !item.solid })}
                />
            </label>
            <label>
                Speed · {item.speed} m/s<input
                    type="range"
                    min="1"
                    max="16"
                    value={item.speed}
                    onChange={(event) => studio.update({ ...item, speed: Number(event.target.value) })}
                />
            </label>
            <label>
                Forward<select
                    value={item.forward}
                    onChange={(event) => studio.update({ ...item, forward: Number(event.target.value) })}
                >
                    {['Front', 'Left', 'Back', 'Right'].map((value, index) => (
                        <option key={value} value={index}>{value}</option>
                    ))}
                </select>
            </label>
            <label>
                Light colour<input
                    type="color"
                    value={item.light}
                    onChange={(event) => studio.update({ ...item, light: event.target.value })}
                />
            </label>
        </details>
    );
}
function ObjectPanel(focus: RuleFocus & { audio: SoundBank; }) {
    const [tabName, openTab] = useState(focus.studio.snapshot().mode === 'Create' ? 'Shape' : 'Abilities');
    function tab(name: string) {
        focus.studio.tool('Orbit');
        openTab(name);
    }
    return (
        <>
            <Reconnect studio={focus.studio} item={focus.item} />
            <div className="row object-tabs">
                {['Shape', 'Abilities', 'Parts', 'Animate'].map((name) => (
                    <button
                        key={name}
                        aria-pressed={tabName === name}
                        onClick={() => tab(name)}
                    >
                        {name}
                    </button>
                ))}
            </div>
            {tabName === 'Animate' ? <AnimateEditor {...focus} /> : tabName === 'Parts'
                ? <PartEditor {...focus} />
                : tabName === 'Shape'
                ? <Shape {...focus} />
                : <AbilityEditor {...focus} />}
        </>
    );
}
function Shape(focus: RuleFocus) {
    const { studio, item } = focus;
    const { tool } = studio.snapshot();
    return (
        <>
            <ObjectCommands {...focus} />
            <Depth studio={studio} item={item} />
            <div className="row" style={{ flexWrap: 'wrap' }}>
                {(['Orbit', 'Pan', 'Add', 'Paint', 'Remove'] as const).map((value) => (
                    <button
                        key={value}
                        aria-pressed={tool === value}
                        onClick={() => studio.tool(value)}
                    >
                        {value}
                    </button>
                ))}
            </div>
            {tool !== 'Orbit' && tool !== 'Pan' && tool !== 'Camera' && (
                <>
                    {studio.snapshot().mode === 'Create'
                        ? <BrushTools studio={studio} />
                        : <small>Tap a face to {tool.toLowerCase()}. Drag to orbit.</small>}
                    <Swatches studio={studio} />
                </>
            )}
            <Properties {...focus} />
            <PhysicalProperties {...focus} />
            <BehaviorEditor {...focus} />
        </>
    );
}
function BrushTools({ studio }: { studio: Studio; }) {
    const { brush } = studio.snapshot();
    return (
        <>
            <label>
                Stroke shape<select
                    value={brush.shape}
                    onChange={(event) => studio.brush({ ...brush, shape: event.target.value as Brush['shape'] })}
                >
                    {shapes.filter((shape) =>
                        shape !== 'Push' && shape !== 'Pull' ||
                        studio.snapshot().tool === (shape === 'Pull' ? 'Add' : 'Remove')
                    ).map((shape) => <option key={shape}>{shape}</option>)}
                </select>
            </label>
            {['Line', 'Brush', 'Rectangle'].includes(brush.shape) && (
                <label>
                    Brush size<select
                        value={brush.size}
                        onChange={(event) => studio.brush({ ...brush, size: Number(event.target.value) })}
                    >
                        {[1, 3, 5, 7].map((size) => <option key={size} value={size}>{size} × {size}</option>)}
                    </select>
                </label>
            )}
            <label>
                Mirror across<select
                    value={brush.mirror}
                    onChange={(event) => studio.brush({ ...brush, mirror: event.target.value as Brush['mirror'] })}
                >
                    {mirrorAxes.map((axis) => <option key={axis}>{axis}</option>)}
                </select>
            </label>
            <small>Drag on a face to edit. Drag the background to orbit. Pull with Add or push with Remove.</small>
        </>
    );
}

interface InspectorProps {
    readonly studio: Studio;
    readonly audio: SoundBank;
}

export function Inspector({ studio, audio }: InspectorProps) {
    const [collapsed, collapse] = useState(false);
    const [expanded, expand] = useState(false);
    return (
        <aside className={collapsed ? 'inspector collapsed' : expanded ? 'inspector expanded' : 'inspector'}>
            <button className="sheet" aria-expanded={!collapsed} onClick={() => collapse(!collapsed)}>
                {collapsed ? 'Show tools' : 'Hide tools'}
            </button>
            <button className="expand" onClick={() => expand(!expanded)}>
                {expanded ? 'Shrink tools' : 'Expand tools'}
            </button>
            <WorkspaceTools studio={studio} audio={audio} />
        </aside>
    );
}

function WorkspaceTools({ studio, audio }: InspectorProps) {
    const { pending, selected, world, mode: active, multi, testing, draft } = studio.snapshot();
    const mode = testing?.candidate ? 'Create' : testing ? 'Build' : active;
    const item = mode === 'Create' ? draft : studio.selection;
    if (mode === 'Create' && item) {
        return <Workshop studio={studio} audio={audio} item={item} />;
    }
    if (pending) {
        return <Placement studio={studio} item={pending} />;
    }
    return (
        <>
            <div className="row object-heading">
                <h2>Objects · {world.objects.length}</h2>
                <button
                    onClick={() => {
                        studio.select('');
                        studio.mode('Draw');
                    }}
                >
                    <Plus />Draw
                </button>
            </div>
            {!item && <GameEditor studio={studio} />}
            {!item && <TerrainEditor studio={studio} />}
            <GroupTools studio={studio} />
            <div className="objects">
                {world.objects.map((object) => (
                    <button
                        key={object.id}
                        aria-pressed={multi ? multi.includes(object.id) : selected === object.id}
                        onClick={() => multi ? studio.multi(toggleMember(multi, object.id)) : studio.select(object.id)}
                    >
                        <Thumbnail item={object} />
                        {object.name}
                    </button>
                ))}
            </div>
            {item && !multi && <EditCreation studio={studio} id={item.id} />}
            {multi ? null : item
                ? <ObjectPanel audio={audio} key={mode + item.id} item={item} studio={studio} />
                : <p>Draw a shape or select an object. Drag to orbit, pinch to zoom.</p>}
        </>
    );
}

function ObjectCommands({ studio, item }: RuleFocus) {
    const { world } = studio.snapshot();
    function remove() {
        const losesRule = ruleDependsOnDeletion(world, item.id);
        const affected = world.objects.flatMap((source) =>
            source.rules.filter((rule) => losesRule(source, rule)).map((rule) => source.name + ' · ' + rule.trigger)
        );
        for (const source of world.objects) {
            if (source.abilities?.destination === item.id) {
                affected.push(source.name + ' · Teleport');
            }
            if (source.behavior?.target === item.id || source.behavior?.destination === item.id) {
                affected.push(source.name + ' · ' + source.behavior.kind);
            }
        }
        if (world.game?.objectives.some((goal) => goal.object === item.id)) {
            affected.push('Game objective');
        }
        if (
            !affected.length ||
            window.confirm('Delete ' + item.name + ' and these links?\n' + affected.join('\n'))
        ) {
            studio.remove();
        }
    }
    return (
        <>
            <input
                key={item.name}
                aria-label="Object name"
                maxLength={48}
                defaultValue={item.name}
                onBlur={(event) => {
                    const name = event.target.value.trim();
                    if (name && name !== item.name) {
                        studio.update({ ...item, name });
                    }
                    else {
                        event.target.value = item.name;
                    }
                }}
                onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                        event.currentTarget.blur();
                    }
                }}
            />
            {studio.snapshot().mode !== 'Create' && (
                <div className="row">
                    <button onClick={() => studio.beginPlacement('move')}>Move object</button>
                    <button aria-label="Rotate" onClick={() => studio.update({ ...item, turns: (item.turns + 1) % 4 })}>
                        <RotateCw />
                    </button>
                    <button aria-label="Duplicate" onClick={() => studio.beginPlacement('copy')}>
                        <Copy />
                    </button>
                    <button aria-label="Delete" onClick={remove}>
                        <Trash2 />
                    </button>
                </div>
            )}
        </>
    );
}

function Workshop({ studio, audio, item }: InspectorProps & { readonly item: WorldObject; }) {
    return (
        <>
            <div className="row">
                <strong>Workshop</strong>
                <small>Private draft</small>
                <button
                    onClick={() => {
                        audio.unlock();
                        studio.tryObject(item, 'creation');
                    }}
                >
                    Try it
                </button>
            </div>
            {studio.snapshot().editing
                ? (
                    <div className="row">
                        <button className="primary" onClick={() => studio.applyChanges()}>Apply changes</button>
                        <button onClick={() => studio.saveAsNew()}>Save as new</button>
                        <button onClick={() => studio.cancelEdit()}>Cancel</button>
                    </div>
                )
                : <button className="primary" onClick={() => studio.beginPlacement('new')}>Place in world</button>}
            {!studio.room && item.swim && (
                <PersonalityPicker
                    value={item.swim.personality}
                    choose={(personality) => studio.update({ ...item, swim: { ...item.swim!, personality } })}
                />
            )}
            {!studio.room && !studio.snapshot().editing && <SwimWorkshop studio={studio} item={item} />}
            <ObjectPanel audio={audio} key={item.id} item={item} studio={studio} />
        </>
    );
}
