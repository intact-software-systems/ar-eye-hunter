import { Plus } from 'lucide-react';
import { useState } from 'react';

import { AbilityEditor } from '../../abilities/ability-editor.tsx';
import { BuildTools } from '../../controls/build/build-tools.tsx';
import { ObjectCommands } from '../../controls/build/object-commands.tsx';
import { PinnedTools } from '../../controls/settings/pinned-tools.tsx';
import type { SoundBank } from '../../controls/sound-bank.ts';
import { WorkshopPanel } from '../../controls/workshop-panel.tsx';
import type { WorkspacePins } from '../../controls/settings/workspace-layout.ts';
import { Depth } from '../../drawing/depth.tsx';
import { Swatches } from '../../drawing/drawing-tools.tsx';
import { LandmarkGallery } from '../../library/landmark-gallery.tsx';
import { SurfaceEditor } from '../../materials/surface-editor.tsx';
import { EditCreation } from '../../multiplayer/edit-creation.tsx';
import { AnimateEditor } from '../../parts/animate-editor.tsx';
import { PartEditor } from '../../parts/part-editor.tsx';
import { BehaviorEditor } from '../../play/behavior-editor.tsx';
import { Reconnect } from '../../rules/reconnect.tsx';
import { Thumbnail } from '../../rules/target-picker.tsx';
import { type RuleFocus } from '../../rules/rule-editor.tsx';
import { BrushTools } from './brush-tools.tsx';
import type { GroundPoint } from '../fjord-world.ts';
import { GroupTools, toggleMember } from './group-tools.tsx';
import { PhysicalProperties } from './physical-properties.tsx';
import { Placement } from '../placement/placement.tsx';
import type { Studio } from '../studio.ts';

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
    const [tabName, openTab] = useState(view.mode === 'Create' ? 'Shape' : 'Abilities');
    function tab(name: string) {
        studio.tool('Orbit');
        openTab(name);
    }
    function choose(pin: WorkspacePins['Create'][number]) {
        switch (pin) {
            case 'Shape':
            case 'Abilities':
            case 'Animate':
            case 'Parts':
                tab(pin);
                return;
            case 'Raise':
            case 'Carve':
            case 'Smooth':
                openTab('Shape');
                studio.tool(pin === 'Carve' ? 'Remove' : 'Add');
                studio.brush({ ...view.brush, shape: pin });
                return;
            default:
                openTab('Shape');
                studio.tool(pin);
        }
    }
    const shapeTool = view.tool === 'Add' || view.tool === 'Remove' ? view.brush.shape : view.tool;
    return (
        <>
            <Reconnect studio={studio} item={focus.item} />
            {view.mode === 'Create' && (
                <PinnedTools
                    mode="Create"
                    disabled={() => !!view.partTool?.gesture || !!view.target}
                    active={(pin) => pin === tabName || tabName === 'Shape' && pin === shapeTool}
                    choose={choose}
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
    const { tool, mode, dragBrush } = studio.snapshot();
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
                    {mode === 'Build' && (
                        <button
                            aria-pressed={!!dragBrush}
                            onClick={() =>
                                studio.dragBrush(
                                    dragBrush ? undefined : {
                                        shape: 'Brush',
                                        strength: 1,
                                        size: 1,
                                        mirror: 'Off'
                                    }
                                )}
                        >
                            Drag brush
                        </button>
                    )}
                    {mode === 'Create' || dragBrush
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
                {active === 'Build' && <LandmarkGallery studio={studio} />}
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
