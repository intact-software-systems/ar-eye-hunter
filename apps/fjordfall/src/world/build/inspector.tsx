import { Plus } from 'lucide-react';
import { useState } from 'react';

import { AbilityEditor } from '../../abilities/ability-editor.tsx';
import { BuildTools } from '../../controls/build/build-tools.tsx';
import { ObjectCommands } from '../../controls/build/object-commands.tsx';
import type { SoundBank } from '../../controls/sound-bank.ts';
import {
    observeToolTray,
    ToolTrayHeader,
    useToolTray
} from '../../controls/tool-tray.tsx';
import { WorkshopPanel } from '../../controls/workshop-panel.tsx';
import { Depth } from '../../drawing/depth.tsx';
import { Swatches } from '../../drawing/drawing-tools.tsx';
import { LandmarkGallery } from '../../library/landmark-gallery.tsx';
import { SurfaceEditor } from '../../materials/surface-editor.tsx';
import { EditCreation } from '../../multiplayer/edit-creation.tsx';
import { AnimateEditor } from '../../parts/animate-editor.tsx';
import { PartEditor } from '../../parts/part-editor.tsx';
import { BehaviorEditor } from '../../play/behavior-editor.tsx';
import { Reconnect } from '../../rules/reconnect.tsx';
import { type RuleFocus } from '../../rules/rule-editor.tsx';
import { Thumbnail } from '../../rules/target-picker.tsx';
import type { GroundPoint } from '../fjord-world.ts';
import { Placement } from '../placement/placement.tsx';
import { RepeatButton } from '../repeat/repeat-button.tsx';
import type { Studio } from '../studio.ts';
import { BrushTools } from './brush-tools.tsx';
import { GroupTools, toggleMember } from './group-tools.tsx';
import { PhysicalProperties } from './physical-properties.tsx';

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
    const [tabName, openTab] = useState('Abilities');
    function tab(name: string) {
        studio.tool('Orbit');
        openTab(name);
    }
    return (
        <>
            <Reconnect studio={studio} item={focus.item} />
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
    const { tool, dragBrush } = studio.snapshot();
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
                    {dragBrush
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
    const tray = useToolTray(true);
    const { studio } = props;
    const { mode, testing, draft, pending, editing, multi } = studio.snapshot();
    const item = pending || multi ? undefined : studio.selection;
    if (draft && (mode === 'Create' || testing?.candidate)) {
        return (
            <WorkshopPanel key={draft.id} {...props} item={draft}>
                <Properties studio={props.studio} item={draft} />
            </WorkshopPanel>
        );
    }
    return (
        <aside
            ref={observeToolTray}
            className={!tray.open ? 'inspector collapsed' : tray.expanded ? 'inspector expanded' : 'inspector'}
        >
            {item ? (
                <div className="selection-actions">
                    {tray.open && !editing && <RepeatButton studio={studio} item={item} />}
                    {tray.open && <EditCreation studio={studio} id={item.id} />}
                    <ToolTrayHeader tray={tray} />
                </div>
            ) : <ToolTrayHeader tray={tray} />}
            {pending ? <Placement studio={props.studio} item={pending} /> : <WorkspaceTools {...props} />}
        </aside>
    );
}

function WorkspaceTools({ studio, audio }: InspectorProps) {
    const { selected, world, mode, multi } = studio.snapshot();
    const item = studio.selection;
    return (
        <div className="build-body">
            <div className="row object-heading">
                <h2>Objects · {world.objects.length}</h2>
                {mode === 'Build' && <LandmarkGallery studio={studio} />}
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
            {multi ? null : item
                ? <ObjectPanel audio={audio} key={item.id} item={item} studio={studio} />
                : <p>Draw a shape or select an object. Drag to orbit, pinch to zoom.</p>}
        </div>
    );
}
