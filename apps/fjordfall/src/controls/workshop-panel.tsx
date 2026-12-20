import {
    Boxes,
    Brush,
    Hammer,
    Heart,
    Shapes
} from 'lucide-react';
import {
    useContext,
    useLayoutEffect,
    useMemo,
    useState,
    type ReactNode
} from 'react';

import { AbilityEditor } from '../abilities/ability-editor.tsx';
import { LifeTools } from '../abilities/life-tools.tsx';
import { proposeGait, proposeTravel } from '../abilities/travel-design.ts';
import { TravelParts } from '../abilities/travel-workshop.tsx';
import { Depth } from '../drawing/depth.tsx';
import { Swatches } from '../drawing/drawing-tools.tsx';
import { EditFace } from '../drawing/face-workshop.tsx';
import {
    ChallengeGoalContext,
    placementLabel,
    useWorkshopStep
} from '../drawing/guide/challenge-hints.tsx';
import { isLittleFjordVillage } from '../games/little-fjord-village.ts';
import { ProjectionEditor } from '../layers/projection-editor.tsx';
import { FinishDrawing } from '../materials/finish-drawing.tsx';
import { MagicPaint } from '../materials/magic-paint.tsx';
import { PatternStudio } from '../materials/pattern-studio.tsx';
import { SurfaceEditor } from '../materials/surface-editor.tsx';
import { DraftAudience } from '../multiplayer/edit-creation.tsx';
import { AnimateEditor } from '../parts/animate-editor.tsx';
import { Combine } from '../parts/assembly/combine.tsx';
import { FindPairs } from '../parts/pairs/find-pairs.tsx';
import { PartEditor } from '../parts/part-editor.tsx';
import { Reconnect } from '../rules/reconnect.tsx';
import { SuggestedFlight } from '../swimming/quick-moves/suggested-flight.tsx';
import { SwimWorkshop } from '../swimming/swim-workshop.tsx';
import {
    BrushTools,
    chooseSculpt,
    localSculptName
} from '../world/build/brush-tools.tsx';
import { PhysicalProperties } from '../world/build/physical-properties.tsx';
import type { GroundPoint, WorldObject } from '../world/fjord-world.ts';
import { WorkshopDestination } from '../world/launch/workshop-destination.tsx';
import { findSpot } from '../world/release/find-spot.ts';
import type { Studio } from '../world/studio.ts';
import { canTryRoundBody } from '../world/studio/outline-preview.ts';
import { OutlineTools } from './outline-tools.tsx';
import { DrawInSpace } from './profiles/draw-in-space.tsx';
import { FamilyPicker } from './profiles/family-picker.tsx';
import { ProfileEditor } from './profiles/profile-editor.tsx';
import { ShapeHandle } from './profiles/shape-handle.tsx';
import { Reshape } from './reshape.tsx';
import { TrayVisible } from './settings/advanced-tools.tsx';
import { PinnedTools } from './settings/pinned-tools.tsx';
import type { WorkspacePins } from './settings/workspace-layout.ts';
import type { SoundBank } from './sound-bank.ts';
import {
    observeToolTray,
    ToolTrayHeader,
    useToolTray
} from './tool-tray.tsx';
import './workshop-panel.css';
import './shape-tools.css';

interface WorkshopProps {
    readonly buildSpot?: GroundPoint;
    readonly studio: Studio;
    readonly audio: SoundBank;
    readonly item: WorldObject;
    readonly children: ReactNode;
}

const categories = { Shape: Shapes, Paint: Brush, Parts: Boxes, Moves: Heart };
type Category = keyof typeof categories;
type Panel = Category | 'Sculpt' | 'Animate' | 'Abilities';

const panelCategory: Record<Panel, Category> = {
    Shape: 'Shape',
    Sculpt: 'Shape',
    Paint: 'Paint',
    Parts: 'Parts',
    Moves: 'Moves',
    Abilities: 'Moves',
    Animate: 'Moves'
};

export function WorkshopPanel(props: WorkshopProps) {
    const tools = useWorkshopTools(props);
    const { studio } = props;
    const { outline } = studio.snapshot();

    return (
        <>
            {outline && <OutlineTools studio={studio} preview={outline} />}
            <aside
                ref={observeToolTray}
                className="inspector workshop-panel"
                data-expanded={tools.tray.open && tools.tray.expanded}
                style={outline ? { display: 'none' } : undefined}
            >
                {!outline && <WorkshopTray {...props} tools={tools} />}
                {/* Shape previews temporarily replace the tools. Keep parked destinations and paths alive. */}
                <WorkshopActions {...props} />
            </aside>
        </>
    );
}

interface WorkshopTrayProps extends WorkshopProps {
    readonly tools: ReturnType<typeof useWorkshopTools>;
}

function WorkshopTray({ tools, ...props }: WorkshopTrayProps) {
    const { tray, active, choose, sculpt, disabled } = tools;
    const { studio, item } = props;
    const { tool, brush, editing } = studio.snapshot();
    const { open, show } = tray;
    const goal = useContext(ChallengeGoalContext);
    return (
        <>
            <PinnedTools
                mode="Create"
                disabled={() => disabled}
                active={(pin) => pin === active || pin === tool || active === 'Sculpt' && pin === brush.shape}
                choose={choose}
            />
            <ToolTrayHeader tray={tray} closedLabel="More tools">
                <WorkshopStrip
                    guideActions={!!goal && goal !== 'Place in world' &&
                        (!open || (active !== 'Moves' && active !== 'Abilities'))}
                    category={panelCategory[active]}
                    open={open}
                    choose={choose}
                    show={show}
                    disabled={disabled}
                    sculpt={sculpt}
                />
            </ToolTrayHeader>
            <div className="workshop-tools" key={active} hidden={!open}>
                <Reconnect studio={studio} item={item} />
                <ChallengeGoalContext value={open && goal !== 'Place in world' ? goal : undefined}>
                    {tool === 'Paint' && !studio.room && (
                        <FinishDrawing
                            studio={studio}
                            item={item}
                            kept={() => show(false)}
                        />
                    )}
                    {active === 'Moves' && !goal && !studio.room && !editing &&
                        <SuggestedFlight studio={studio} source={item} />}
                    <TrayVisible value={open}>
                        <WorkshopTools {...props} active={active} choose={choose} />
                    </TrayVisible>
                </ChallengeGoalContext>
            </div>
        </>
    );
}

function useWorkshopTools({ studio, item }: WorkshopProps) {
    const { tool, brush, partTool, target, world } = studio.snapshot();
    const [panel, select] = useState<Panel>('Shape');
    const disabled = !!partTool?.gesture || !!target;
    const tray = useToolTray(studio.shapeTrial?.world === world.id && studio.shapeTrial.draft === item.id);
    useLayoutEffect(() => {
        studio.shapeTrial = undefined;
    }, [studio]);
    const sculpt = tool === 'Add' || tool === 'Remove' ? localSculptName(brush.shape) ?? tool : undefined;
    const active: Panel = tool === 'Paint' ? 'Paint' : sculpt ? 'Sculpt' : panel;

    function choose(next: WorkshopChoice) {
        tray.show(true);
        chooseTool(studio, next, select);
    }
    return { tray, active, choose, sculpt, disabled };
}

interface WorkshopStripProps {
    readonly guideActions: boolean;
    readonly category: Category;
    readonly open: boolean;
    readonly disabled: boolean;
    readonly sculpt: string | undefined;
    readonly choose: (name: Category) => void;
    readonly show: (open: boolean) => void;
}

function WorkshopStrip({ guideActions, category, open, disabled, sculpt, choose, show }: WorkshopStripProps) {
    const current = useWorkshopStep(guideActions ? 'Moves' : undefined);
    return (
        <div className="workshop-categories">
            {(Object.keys(categories) as Category[]).map((name) => {
                const Icon = categories[name];
                const operation = name === 'Shape' && !open ? sculpt : undefined;
                return (
                    <button
                        key={name}
                        aria-current={name === 'Moves' ? current : undefined}
                        aria-label={name}
                        aria-description={operation}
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

function TryMotion({ studio, item, audio }: Pick<WorkshopProps, 'studio' | 'item' | 'audio'>) {
    const current = studio.snapshot();
    const blocked = !!(current.busy || current.pending || current.revision || current.partTool?.gesture);
    function start(role: string) {
        const view = studio.snapshot();
        if (
            studio.room || view.mode !== 'Create' || view.draft !== item || view.busy || view.pending ||
            view.revision || view.partTool?.gesture
        ) {
            return;
        }
        const travel = role === 'Fly' ? 'Fly' : 'Drive';
        const model = role === 'Walk' ? proposeGait(view.world, item, 'Walk') : proposeTravel(view.world, item, travel);
        if (typeof model === 'string') {
            studio.message(model);
            return;
        }
        audio.unlock();
        studio.tryObject(model, travel);
        if (studio.snapshot().testing?.candidate === model) {
            studio.shapeTrial = { world: view.world.id, draft: item.id };
        }
    }
    return (
        <label>
            Try motion
            <select disabled={blocked} aria-label="Try motion" value="" onChange={(event) => start(event.target.value)}>
                <option disabled value="">Choose a test</option>
                <option>Walk</option>
                <option>Fly</option>
                <option>Drive</option>
            </select>
        </label>
    );
}

function ShapeTools({ studio, item, audio, children, choose }: Omit<ToolsProps, 'active'>) {
    const { draftSource } = studio.snapshot();
    const focus = { studio, item };
    const round = useMemo(() => !studio.room && !!draftSource && canTryRoundBody(item, draftSource), [
        studio.room,
        item,
        draftSource
    ]);
    return (
        <>
            {round && (
                <div className="model-views">
                    <button onClick={() => studio.outline('try shapes')}>Try shapes</button>
                    <button onClick={() => studio.outline('polish')}>Polish 3D</button>
                </div>
            )}
            <div className="shape-actions" role="group" aria-label="Shape by hand">
                {!studio.room && <ShapeHandle {...focus} />}
                {!studio.room && <Reshape {...focus} start="Stretch" />}
                <button onClick={() => choose('Sculpt')}>
                    <Hammer />Sculpt
                </button>
            </div>
            <Depth
                round={round}
                {...focus}
                advanced={
                    <>
                        {children}
                        <PhysicalProperties {...focus} />
                    </>
                }
            >
                <div className="model-views" role="group" aria-label="Explore shapes and views">
                    {!studio.room && <button onClick={() => studio.outline('open')}>Preview shape</button>}
                    {round && <FamilyPicker {...focus} />}
                    {!studio.room && <ProfileEditor {...focus} />}
                    {!studio.room && <DrawInSpace {...focus} />}
                    <ProjectionEditor {...focus} />
                </div>
                {!studio.room && <TryMotion {...focus} audio={audio} />}
            </Depth>
        </>
    );
}

function WorkshopTools({ studio, item, audio, active, children, choose }: ToolsProps) {
    const { editing } = studio.snapshot();
    const focus = { studio, item };
    switch (active) {
        case 'Shape':
            return <ShapeTools studio={studio} item={item} audio={audio} choose={choose}>{children}</ShapeTools>;
        case 'Paint':
        case 'Sculpt':
            return <StrokeTools {...focus} />;
        case 'Parts':
            return (
                <>
                    {!studio.room && (
                        <div className="add-parts" role="group" aria-label="Add parts">
                            <Combine {...focus} />
                            <TravelParts {...focus} />
                            <FindPairs {...focus} />
                        </div>
                    )}
                    {editing && studio.room && !studio.room.host && studio.room.leases.token(editing.id) && (
                        <Combine {...focus} />
                    )}
                    {editing && !studio.room && <EditFace studio={studio} source={item} />}
                    <PartEditor {...focus} />
                </>
            );
        case 'Abilities':
            return <AbilityEditor {...focus} audio={audio} />;
        case 'Animate':
            return <AnimateEditor {...focus} />;
        case 'Moves':
            return <LifeTools {...focus} audio={audio} choose={choose} />;
    }
}

function WorkshopActions({ studio, item, audio, buildSpot }: WorkshopProps) {
    const { editing } = studio.snapshot();
    return (
        <div className="workshop-actions">
            <DraftAudience studio={studio} />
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

function NewCreationActions(
    { studio, item, buildSpot, audio }: Pick<WorkshopProps, 'audio' | 'studio' | 'item' | 'buildSpot'>
) {
    const goal = useContext(ChallengeGoalContext);
    function place() {
        studio.beginPlacement('new');
        if (buildSpot && studio.snapshot().pending?.id === item.id) {
            studio.placeAt(buildSpot);
            // The first spot ahead of the workshop can overlap the doorstep.
            // Once the maker starts adjusting, leave the position entirely to them.
            const { world, pending, companions, invalid } = studio.snapshot();
            if (invalid && pending && !studio.room && isLittleFjordVillage(world)) {
                const land = findSpot(world, { pending, companions, gridSnap: studio.gridSnap }, 'Land');
                if (typeof land !== 'string') {
                    studio.preview(land);
                }
            }
        }
    }
    return (
        <>
            <button
                aria-current={goal === 'Place in world' ? 'step' : undefined}
                className="primary"
                onClick={place}
            >
                {placementLabel(studio, 'Place in world')}
            </button>
            {!studio.room && (
                <>
                    <WorkshopDestination studio={studio} item={item} />
                    <SwimWorkshop audio={audio} studio={studio} item={item} />
                </>
            )}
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
