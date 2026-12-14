import { findSpot, surfaces, type Surface } from './find-spot.ts';
import { SnapTools, type Attachment } from './snap-tools.tsx';
import './placement.css';
import {
    Plus,
    RotateCw
} from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { ObjectCommands } from '../controls/object-commands.tsx';
import { PinnedTools } from '../controls/pinned-tools.tsx';
import { WorkshopPanel } from '../controls/workshop-panel.tsx';
import { Depth } from '../drawing/depth.tsx';
import { SurfaceEditor } from '../materials/surface-editor.tsx';
import { EditCreation } from '../multiplayer/editing-preview.tsx';
import { Reconnect } from '../rules/reconnect.tsx';
import { GroupTools, toggleMember } from './group-tools.tsx';

import { AbilityEditor } from '../abilities/ability-editor.tsx';
import type { SoundBank } from '../controls/sound-bank.ts';
import { allowsShape, mirrorAxes, shapes, type Brush } from '../drawing/block-stroke.ts';
import { Swatches } from '../drawing/drawing-tools.tsx';

import { BuildTools } from '../controls/build-tools.tsx';
import { AnimateEditor } from '../parts/animate-editor.tsx';
import { PartEditor } from '../parts/part-editor.tsx';
import { BehaviorEditor } from '../play/behavior-editor.tsx';
import { Thumbnail, type RuleFocus } from '../rules/rule-editor.tsx';
import type { GroundPoint, WorldObject } from './fjord-world.ts';
import { PhysicalProperties } from './physical-properties.tsx';
import type { Studio } from './studio.ts';

function Placement({ studio, item }: { studio: Studio; item: WorldObject; }) {
    const { invalid, placement, world, companions } = studio.snapshot();
    const [result, report] = useState<{ item: WorldObject; message: string; surface?: Surface; }>();
    const [preview, attach] = useState<Attachment>();
    const aligned = preview?.world === world && preview.item === item ? preview : undefined;
    const attachment = aligned?.attach ? aligned.snap : undefined;
    const confirm = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        if (aligned) {
            confirm.current?.focus();
            confirm.current?.scrollIntoView({ block: 'nearest' });
        }
    }, [aligned]);
    const current = result?.item === item ? result : undefined;
    function snap(surface: Surface) {
        const next = findSpot(world, { pending: item, companions, gridSnap: studio.gridSnap }, surface);
        if (typeof next === 'string') {
            report({ item, message: next });
            return;
        }
        studio.preview(next);
        const view = studio.snapshot();
        if (view.pending && !view.invalid && !view.notice) {
            report({ item: view.pending, surface, message: surface + ' spot found. Adjust or place.' });
        }
        else {
            report(undefined);
        }
    }
    const saving = studio.savingPlacement;
    const scale = item.scale ?? 1;
    const sizes = [...new Set([.5, .75, 1, 1.25, 1.5, 1.75, 2, scale])].sort((a, b) => a - b);
    function fitsGroup(size: number) {
        const ratio = size / scale;
        return !companions?.some((member) => {
            const value = (member.scale ?? 1) * ratio;
            return value < .5 || value > 2;
        });
    }
    return (
        <>
            <div className="placement-tools">
                <h2>Place {item.name}</h2>
                <div className="spot-tools">
                    <strong>Find a spot</strong>
                    <div className="spot-options">
                        {surfaces.map((surface) => (
                            <button
                                key={surface}
                                disabled={saving}
                                aria-pressed={current?.surface === surface}
                                onClick={() => snap(surface)}
                            >
                                {surface}
                            </button>
                        ))}
                    </div>
                    <small role="status">
                        {aligned
                            ? 'Aligned with ' + aligned.snap.target.name + ' · ' + aligned.snap.face + '. ' +
                                (attachment ? 'Adjusting clears the link.' : 'Place separately.')
                            : current?.message ?? (!invalid && 'Tap or drag to move. Tap a creation to stack.')}
                    </small>
                </div>
                {!studio.room && placement === 'new' && <small>Placing saves an editable copy in My library.</small>}

                <SnapTools studio={studio} item={item} onPreview={attach} />
                <label>
                    {companions?.length ? 'Group size' : 'Creation size'}
                    <select
                        value={scale}
                        disabled={saving}
                        onChange={(event) => studio.preview({ ...item, scale: Number(event.target.value) })}
                    >
                        {sizes.map((size) => (
                            <option value={size} disabled={!fitsGroup(size)} key={size}>
                                {Number((size * 100).toFixed(2))}%
                            </option>
                        ))}
                    </select>
                </label>
                <strong>Fine adjustments</strong>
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
                    <button
                        aria-label="Rotate"
                        onClick={() => studio.preview({ ...item, turns: (item.turns + 1) % 4 })}
                    >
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
            </div>
            <div className="placement-actions">
                {invalid && <small role="status" className="warning">{invalid}</small>}
                <div className="row">
                    <button onClick={() => studio.cancelPlacement()}>Cancel</button>
                    <button
                        className="primary"
                        ref={confirm}
                        disabled={!!invalid || saving}
                        onClick={() => void studio.confirmPlacement(attachment)}
                    >
                        {saving ? 'Saving…' : attachment ? 'Attach & place' : 'Place'}
                    </button>
                </div>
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
    const { studio } = focus;
    const view = studio.snapshot();
    const [tabName, openTab] = useState(focus.studio.snapshot().mode === 'Create' ? 'Shape' : 'Abilities');
    function tab(name: string) {
        focus.studio.tool('Orbit');
        openTab(name);
    }
    return (
        <>
            <Reconnect studio={focus.studio} item={focus.item} />
            {view.mode === 'Create' && (
                <PinnedTools
                    mode="Create"
                    disabled={() => !!view.partTool?.gesture || !!view.target}
                    active={(pin) =>
                        pin === tabName || tabName === 'Shape' && (pin === view.tool ||
                                (view.tool === 'Add' || view.tool === 'Remove') && pin === view.brush.shape)}
                    choose={(pin) => {
                        if (pin === 'Shape' || pin === 'Abilities' || pin === 'Animate' || pin === 'Parts') {
                            tab(pin);
                            return;
                        }
                        openTab('Shape');
                        if (pin === 'Raise' || pin === 'Carve' || pin === 'Smooth') {
                            studio.tool(pin === 'Carve' ? 'Remove' : 'Add');
                            studio.brush({ ...view.brush, shape: pin });
                        }
                        else {
                            studio.tool(pin);
                        }
                    }}
                />
            )}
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
            <div role="group" aria-label="Shape tools" className="shape-tools">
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
            <SurfaceEditor {...focus} />
            <PhysicalProperties {...focus} />
            <BehaviorEditor {...focus} />
        </>
    );
}
const sculptHints: Partial<Record<Brush['shape'], string>> = {
    Raise: 'Drag to build up the surface in its own colours.',
    Lower: 'Drag to shave blocks off the surface.',
    Carve: 'Drag to cut a groove. Use a bigger brush for rounded sides.',
    Smooth: 'Drag over bumps and dips to soften them.',
    Flatten: 'Start at the level you want, then drag across uneven blocks.',
    Pull: 'Tap a flat face to bring the whole connected area out.',
    Push: 'Tap a flat face to press the whole connected area in.'
};
function BrushTools({ studio }: { studio: Studio; }) {
    const { brush } = studio.snapshot();
    return (
        <>
            <label>
                Stroke shape<select
                    value={brush.shape}
                    onChange={(event) => studio.brush({ ...brush, shape: event.target.value as Brush['shape'] })}
                >
                    {shapes.filter((shape) => allowsShape(studio.snapshot().tool, shape)).map((shape) => (
                        <option key={shape}>{shape}</option>
                    ))}
                </select>
            </label>
            {!['Fill', 'Push', 'Pull'].includes(brush.shape) && (
                <label>
                    Brush size<select
                        value={brush.size}
                        onChange={(event) => studio.brush({ ...brush, size: Number(event.target.value) })}
                    >
                        {[1, 3, 5, 7].map((size) => <option key={size} value={size}>{size} × {size}</option>)}
                    </select>
                </label>
            )}
            {!['Line', 'Brush', 'Rectangle', 'Fill'].includes(brush.shape) && (
                <label>
                    Sculpt strength<select
                        value={brush.strength}
                        onChange={(event) => studio.brush({ ...brush, strength: Number(event.target.value) })}
                    >
                        {[1, 2, 3, 4].map((value) => (
                            <option key={value} value={value}>{value} {value === 1 ? 'block' : 'blocks'}</option>
                        ))}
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
            <small>{sculptHints[brush.shape] ?? 'Drag on a face to edit. Drag the background to orbit.'}</small>
        </>
    );
}

interface InspectorProps {
    readonly buildSpot?: GroundPoint;
    readonly studio: Studio;
    readonly audio: SoundBank;
}

export function Inspector(props: InspectorProps) {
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
            <WorkspaceTools {...props} />
        </aside>
    );
}

function WorkspaceTools({ studio, audio, buildSpot }: InspectorProps) {
    const { pending, selected, world, mode: active, multi, testing, draft } = studio.snapshot();
    const mode = testing?.candidate ? 'Create' : testing ? 'Build' : active;
    const item = mode === 'Create' ? draft : studio.selection;
    if (mode === 'Create' && item) {
        return (
            <WorkshopPanel studio={studio} audio={audio} item={item} buildSpot={buildSpot}>
                <ObjectPanel audio={audio} key={item.id} item={item} studio={studio} />
            </WorkshopPanel>
        );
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
            <BuildTools key={world.id} studio={studio} />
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
