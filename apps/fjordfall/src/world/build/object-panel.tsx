import { useState } from 'react';

import { AbilityEditor } from '../../abilities/ability-editor.tsx';
import type { BuildIntent } from '../../controls/build/build-tools.tsx';
import { ObjectCommands } from '../../controls/build/object-commands.tsx';
import type { SoundBank } from '../../controls/sound-bank.ts';
import { Depth } from '../../drawing/depth.tsx';
import { Swatches } from '../../drawing/drawing-tools.tsx';
import { SurfaceEditor } from '../../materials/surface-editor.tsx';
import { AnimateEditor } from '../../parts/animation/animate-editor.tsx';
import { PartEditor } from '../../parts/part-editor.tsx';
import { BehaviorEditor } from '../../play/behavior-editor.tsx';
import { Reconnect } from '../../rules/reconnect.tsx';
import { RuleEditor, type RuleFocus } from '../../rules/rule-editor.tsx';
import { computeFootprint } from '../geometry/footprint.ts';
import { computeWaterDepth } from '../geometry/placement-bounds.ts';
import { BrushTools } from './brush-tools.tsx';
import { MovementSpeed, PhysicalProperties } from './physical-properties.tsx';

export function Properties({ studio, item }: RuleFocus) {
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
            <MovementSpeed speed={item.speed} change={(speed) => studio.update({ ...item, speed })} />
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

interface ObjectPanelProps extends RuleFocus {
    readonly audio: SoundBank;
    readonly intent: BuildIntent;
    readonly headerPlaysSelection: boolean;
}

export function ObjectPanel(focus: ObjectPanelProps) {
    const { studio, item } = focus;
    const { target, partTool, world, editing, mode } = studio.snapshot();
    const locked = !!target || !!partTool?.gesture;
    const launch = !studio.room && !world.game && !item.group && !item.height &&
        item.abilities?.enabled.includes('Float') && !computeWaterDepth(world.terrain, computeFootprint(item));
    const [showObjectTools, setShowObjectTools] = useState(true);
    const [tabName, openTab] = useState(
        focus.intent === 'Machines' ? 'Animate' : focus.intent === 'Rules' ? 'Rules' : 'Abilities'
    );
    function tab(name: string) {
        studio.tool('Orbit');
        openTab(name);
    }
    return (
        <>
            <div className="row selection-title">
                <strong>{item.name}</strong>
                {mode === 'Build' && !editing && tabName !== 'Rules' && (
                    <button
                        disabled={locked}
                        onClick={() => studio.beginPlacement('move', launch ? { surface: 'Water', gridSnap: studio.gridSnap } : undefined)}
                    >
                        {launch ? 'Move to water' : 'Reposition'}
                    </button>
                )}
                <button onClick={() => studio.select('')} disabled={locked}>
                    {tabName === 'Rules' && focus.intent === 'Rules' ? 'Back to Rules' : 'Deselect'}
                </button>
                {tabName === 'Rules' && (
                    <button
                        aria-expanded={showObjectTools}
                        onClick={() => setShowObjectTools(!showObjectTools)}
                    >
                        {showObjectTools ? 'Hide object tools' : 'Show object tools'}
                    </button>
                )}
                {tabName !== 'Rules' && !studio.room && !world.game && !editing && mode === 'Build' && (
                    <VisitCreation {...focus} locked={locked} />
                )}
            </div>
            {showObjectTools && <Reconnect studio={studio} item={focus.item} />}
            {showObjectTools && <ObjectTabs tabName={tabName} choose={tab} intent={focus.intent} />}
            {tabName === 'Animate' ? <AnimateEditor {...focus} /> : tabName === 'Parts'
                ? <PartEditor {...focus} />
                : tabName === 'Shape'
                ? <Shape {...focus} />
                : tabName === 'Rules'
                ? <RuleEditor {...focus} />
                : <AbilityEditor {...focus} />}
        </>
    );
}

function VisitCreation({ studio, item, audio, headerPlaysSelection, locked }: ObjectPanelProps & { readonly locked: boolean; }) {
    const { separateView, actor } = studio.resolveResidentPlay(item);
    if (headerPlaysSelection && !separateView) {
        return null;
    }
    const label = headerPlaysSelection ? 'Watch' : actor === 'Resident' && !separateView ? 'Steer' : 'Visit';
    function visit() {
        audio.unlock();
        studio.mode('Play', { visit: item.id, action: 'Visit' });
    }
    return (
        <button
            aria-label={label === 'Visit' ? 'Visit creation' : undefined}
            aria-description={headerPlaysSelection ? 'Enter the world with ' + item.name + ' in view from farther away' : undefined}
            disabled={locked}
            onClick={visit}
        >
            {label}
        </button>
    );
}

interface ObjectTabsProps {
    readonly tabName: string;
    readonly choose: (name: string) => void;
    readonly intent: BuildIntent;
}

function ObjectTabs({ tabName, choose, intent }: ObjectTabsProps) {
    const machine = intent === 'Machines' || intent === 'Rules';
    const tabs = ['Shape', 'Abilities', 'Parts', 'Animate'];
    if (machine) {
        tabs.push('Rules');
    }
    return (
        <div className={machine ? 'row object-tabs machine-tabs' : 'row object-tabs'}>
            {tabs.map((name) => (
                <button
                    key={name}
                    aria-pressed={tabName === name}
                    onClick={() => choose(name)}
                >
                    {name}
                </button>
            ))}
        </div>
    );
}

function Shape(focus: RuleFocus) {
    const { studio, item } = focus;
    const { tool, dragBrush } = studio.snapshot();
    return (
        <>
            <ObjectCommands {...focus} />
            <Depth
                studio={studio}
                item={item}
                advanced={
                    <>
                        <Properties {...focus} />
                        <PhysicalProperties {...focus} />
                        <BehaviorEditor {...focus} />
                    </>
                }
            >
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
                <SurfaceEditor {...focus} />
            </Depth>
        </>
    );
}

export type ObjectIntent = Exclude<BuildIntent, 'Nature' | 'Games'>;
