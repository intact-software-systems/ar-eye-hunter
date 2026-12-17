import {
    Boxes,
    Brush,
    ChevronDown,
    Hammer,
    Heart,
    Shapes
} from 'lucide-react';
import {
    useRef,
    useState,
    type ReactNode
} from 'react';

import { AbilityEditor } from '../abilities/ability-editor.tsx';
import { TravelParts } from '../abilities/travel-workshop.tsx';
import { Depth } from '../drawing/depth.tsx';
import { Swatches } from '../drawing/drawing-tools.tsx';
import { EditFace } from '../drawing/face-workshop.tsx';
import { MagicPaint } from '../materials/magic-paint.tsx';
import { PatternStudio } from '../materials/pattern-studio.tsx';
import { SurfaceEditor } from '../materials/surface-editor.tsx';
import { AnimateEditor } from '../parts/animate-editor.tsx';
import { Combine } from '../parts/assembly/combine.tsx';
import { FindPairs } from '../parts/pairs/find-pairs.tsx';
import { PartEditor } from '../parts/part-editor.tsx';
import { BehaviorEditor } from '../play/behavior-editor.tsx';
import { Reconnect } from '../rules/reconnect.tsx';
import { EditSwimming } from '../swimming/edit-swimming.tsx';
import { PersonalityPicker } from '../swimming/personality-picker.tsx';
import { RestControls } from '../swimming/rest-controls.tsx';
import { SwimWorkshop } from '../swimming/swim-workshop.tsx';
import {
    BrushTools,
    chooseSculpt,
    localSculptName
} from '../world/build/brush-tools.tsx';
import { PhysicalProperties } from '../world/build/physical-properties.tsx';
import type { GroundPoint, WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { MusicMaker } from './music-maker.tsx';
import { OutlineTools } from './outline-tools.tsx';
import { DrawInSpace } from './profiles/draw-in-space.tsx';
import { ProfileEditor } from './profiles/profile-editor.tsx';
import { Reshape } from './reshape.tsx';
import { PinnedTools } from './settings/pinned-tools.tsx';
import type { WorkspacePins } from './settings/workspace-layout.ts';
import type { SoundBank } from './sound-bank.ts';
import './workshop-panel.css';

interface WorkshopProps {
    readonly buildSpot?: GroundPoint;
    readonly studio: Studio;
    readonly audio: SoundBank;
    readonly item: WorldObject;
    readonly children: ReactNode;
}

const categories = { Shape: Shapes, Paint: Brush, Parts: Boxes, Life: Heart };
type Category = keyof typeof categories;
type Panel = Category | 'Sculpt' | 'Animate' | 'Abilities';

const panelCategory: Record<Panel, Category> = {
    Shape: 'Shape',
    Sculpt: 'Shape',
    Paint: 'Paint',
    Parts: 'Parts',
    Life: 'Life',
    Abilities: 'Life',
    Animate: 'Life'
};

export function WorkshopPanel(props: WorkshopProps) {
    const { studio, item } = props;
    const { tool, brush, partTool, target, outline } = studio.snapshot();
    const [panel, select] = useState<Panel>('Shape');
    const disabled = !!partTool?.gesture || !!target;
    const [open, show] = useState(false);
    if (outline) {
        return <OutlineTools studio={studio} preview={outline} />;
    }
    const sculpt = tool === 'Add' || tool === 'Remove' ? localSculptName(brush.shape) ?? tool : undefined;
    const active = tool === 'Paint' ? 'Paint' : sculpt ? 'Sculpt' : panel;
    const category = panelCategory[active];

    function choose(next: WorkshopChoice) {
        show(true);
        chooseTool(studio, next, select);
    }

    return (
        <aside className="inspector workshop-panel">
            <PinnedTools
                mode="Create"
                disabled={() => disabled}
                active={(pin) => pin === active || pin === tool || active === 'Sculpt' && pin === brush.shape}
                choose={choose}
            />
            <WorkshopStrip
                category={category}
                open={open}
                choose={choose}
                show={show}
                disabled={disabled}
                sculpt={sculpt}
            />
            <div className="workshop-tools" key={active} hidden={!open}>
                <Reconnect studio={studio} item={item} />
                <WorkshopTools {...props} active={active} choose={choose} />
            </div>
            <WorkshopActions {...props} />
        </aside>
    );
}

interface WorkshopStripProps {
    readonly category: Category;
    readonly open: boolean;
    readonly disabled: boolean;
    readonly sculpt: string | undefined;
    readonly choose: (name: Category) => void;
    readonly show: (open: boolean) => void;
}

function WorkshopStrip({ category, open, disabled, sculpt, choose, show }: WorkshopStripProps) {
    const trigger = useRef<HTMLButtonElement>(null);
    return (
        <div className="workshop-strip">
            {(Object.keys(categories) as Category[]).map((name) => {
                const Icon = categories[name];
                const operation = name === 'Shape' && !open ? sculpt : undefined;
                return (
                    <button
                        key={name}
                        aria-label={name}
                        aria-description={operation}
                        ref={category === name ? trigger : undefined}
                        disabled={(open || name !== category) && disabled}
                        aria-pressed={category === name}
                        aria-expanded={open && category === name}
                        onClick={() => !open && name === category ? show(true) : choose(name)}
                    >
                        {operation
                            ? (
                                <span className="sculpt-mode">
                                    {name}
                                    <strong>{operation}</strong>
                                </span>
                            )
                            : (
                                <>
                                    <Icon />
                                    {name}
                                </>
                            )}
                    </button>
                );
            })}
            {open && (
                <button
                    aria-label="Hide tools"
                    onClick={() => {
                        show(false);
                        trigger.current?.focus();
                    }}
                >
                    <ChevronDown />Hide
                </button>
            )}
        </div>
    );
}

type WorkshopChoice = Panel | WorkspacePins['Create'][number];

function chooseTool(studio: Studio, next: WorkshopChoice, select: (panel: Panel) => void) {
    switch (next) {
        case 'Raise':
        case 'Carve':
        case 'Smooth':
            select('Shape');
            chooseSculpt(studio, next);
            return;
        case 'Sculpt':
            select('Shape');
            chooseSculpt(studio, 'Raise');
            return;
        case 'Paint':
        case 'Orbit':
        case 'Pan':
            select('Shape');
            studio.tool(next);
            return;
        default:
            select(next);
            studio.tool('Orbit');
    }
}

interface ToolsProps extends WorkshopProps {
    readonly active: Panel;
    readonly choose: (panel: Panel) => void;
}

function WorkshopTools({ studio, item, audio, active, children, choose }: ToolsProps) {
    const { editing } = studio.snapshot();
    const focus = { studio, item };
    switch (active) {
        case 'Shape':
            return (
                <>
                    <div className="row shape-actions">
                        {!studio.room && <Reshape {...focus} />}
                        <button onClick={() => choose('Sculpt')}>
                            <Hammer />Sculpt
                        </button>
                        {!studio.room && (
                            <>
                                <button onClick={() => studio.outline('open')}>Preview shape</button>
                                <ProfileEditor {...focus} />
                                <DrawInSpace {...focus} />
                            </>
                        )}
                    </div>
                    <Depth {...focus} />
                    {children}
                    <PhysicalProperties {...focus} />
                </>
            );
        case 'Paint':
        case 'Sculpt':
            return <StrokeTools {...focus} />;
        case 'Parts':
            return (
                <>
                    {!studio.room && <FindPairs {...focus} />}
                    {!studio.room && (
                        <div className="add-parts" role="group" aria-label="Add parts">
                            <Combine {...focus} />
                            <TravelParts {...focus} />
                        </div>
                    )}
                    {editing && !studio.room && <EditFace studio={studio} source={item} />}
                    <PartEditor {...focus} />
                </>
            );
        case 'Abilities':
            return <AbilityEditor {...focus} audio={audio} />;
        case 'Animate':
            return <AnimateEditor {...focus} />;
        case 'Life':
            return (
                <>
                    <button onClick={() => choose('Abilities')}>Abilities</button>
                    <button onClick={() => choose('Animate')}>Animate</button>
                    {!studio.room && <MusicMaker {...focus} audio={audio} />}
                    {!studio.room && item.swim && <SwimmerTools {...focus} />}
                    {editing && !studio.room && (item.swim || item.swimDesign) && (
                        <SwimWorkshop audio={audio} {...focus} />
                    )}
                    <BehaviorEditor {...focus} />
                </>
            );
    }
}

function WorkshopActions({ studio, item, audio, buildSpot }: WorkshopProps) {
    const { editing } = studio.snapshot();
    return (
        <div className="workshop-actions">
            {editing
                ? (
                    <>
                        <button className="primary" onClick={() => studio.applyChanges()}>Apply changes</button>
                        <button onClick={() => studio.saveAsNew()}>Save as new</button>
                        <button onClick={() => studio.cancelEdit()}>Cancel</button>
                    </>
                )
                : <NewCreationActions audio={audio} studio={studio} item={item} buildSpot={buildSpot} />}
        </div>
    );
}

function SwimmerTools({ studio, item }: Pick<WorkshopProps, 'studio' | 'item'>) {
    const swim = item.swim!;
    return (
        <>
            {studio.snapshot().editing && <EditSwimming studio={studio} item={item} />}
            <PersonalityPicker
                value={swim.personality}
                choose={(personality) => studio.update({ ...item, swim: { ...swim, personality } })}
            />
            <RestControls
                schedule={swim.schedule}
                change={(schedule) => {
                    const { schedule: previous, ...movement } = swim;
                    studio.update({ ...item, swim: schedule ? { ...movement, schedule } : movement });
                }}
            />
        </>
    );
}

function NewCreationActions(
    { studio, item, buildSpot, audio }: Pick<WorkshopProps, 'audio' | 'studio' | 'item' | 'buildSpot'>
) {
    function place() {
        studio.beginPlacement('new');
        if (buildSpot && studio.snapshot().pending?.id === item.id) {
            studio.placeAt(buildSpot);
        }
    }
    return (
        <>
            <button className={studio.room ? 'primary' : undefined} onClick={place}>Place in world</button>
            {!studio.room && <SwimWorkshop audio={audio} studio={studio} item={item} />}
        </>
    );
}

function StrokeTools({ studio, item }: Pick<WorkshopProps, 'studio' | 'item'>) {
    const focus = { studio, item };
    const { tool } = studio.snapshot();
    return (
        <>
            {tool === 'Paint' && <Swatches studio={studio} />}
            <BrushTools studio={studio} />
            {tool === 'Add' && !localSculptName(studio.snapshot().brush.shape) && <Swatches studio={studio} />}
            {tool === 'Paint' && (
                <>
                    {!studio.room && <MagicPaint {...focus} />}
                    <PatternStudio studio={studio} />
                    <SurfaceEditor {...focus} />
                </>
            )}

            <Depth {...focus} />
        </>
    );
}
