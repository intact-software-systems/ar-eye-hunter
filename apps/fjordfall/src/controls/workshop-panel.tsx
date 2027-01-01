import {
    Boxes,
    Brush,
    Heart,
    Shapes
} from 'lucide-react';
import {
    useContext,
    useLayoutEffect,
    useState,
    type ReactNode
} from 'react';

import { ChallengeGoalContext, useWorkshopStep } from '../drawing/guide/challenge-hints.tsx';
import { Reconnect } from '../rules/reconnect.tsx';
import { chooseSculpt, localSculptName } from '../world/build/brush-tools.tsx';
import type { GroundPoint, WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { OutlineTools } from './outline-tools.tsx';
import { ShapeHandle } from './profiles/shape-handle.tsx';
import { DrawingModeContext, SpatialDrawing } from './profiles/spatial-drawing.tsx';
import { TrayVisible } from './settings/advanced-tools.tsx';
import { PinnedTools } from './settings/pinned-tools.tsx';
import type { WorkspacePins } from './settings/workspace-layout.ts';
import type { SoundBank } from './sound-bank.ts';
import {
    observeToolTray,
    ToolTrayHeader,
    useToolTray
} from './tool-tray.tsx';
import { WorkshopActions, WorkshopTools } from './workshop-tools.tsx';

import './shape-tools.css';
import './workshop-panel.css';

export interface WorkshopProps {
    readonly buildSpot?: GroundPoint;
    readonly studio: Studio;
    readonly audio: SoundBank;
    readonly item: WorldObject;
    readonly children: ReactNode;
}

const categories = { Shape: Shapes, Paint: Brush, Parts: Boxes, Powers: Heart };
type Category = keyof typeof categories;
export type Panel = Studio.WorkshopSelection | 'Sculpt' | 'Paint';

const panelCategory: Record<Panel, Category> = {
    Shape: 'Shape',
    Sculpt: 'Shape',
    Paint: 'Paint',
    Parts: 'Parts',
    Powers: 'Powers',
    Abilities: 'Powers',
    Animate: 'Powers'
};

export function WorkshopPanel(props: WorkshopProps) {
    const tools = useWorkshopTools(props);
    const drawing = useContext(DrawingModeContext)?.active;
    const { studio } = props;
    const { outline } = studio.snapshot();

    return (
        <>
            {outline && <OutlineTools studio={studio} preview={outline} />}
            <aside
                ref={observeToolTray}
                className="inspector workshop-panel"
                data-expanded={tools.tray.open && tools.tray.expanded}
                style={outline || drawing ? { display: 'none' } : undefined}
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
    const { tool, brush } = studio.snapshot();
    const { open, show } = tray;
    const goal = useContext(ChallengeGoalContext);
    const direct = !studio.room && !open && active === 'Shape' && !disabled;
    return (
        <>
            <PinnedTools
                mode="Create"
                disabled={() => disabled}
                active={(pin) => pin === active || pin === tool || active === 'Sculpt' && pin === brush.shape}
                choose={choose}
            />
            {direct && (
                <div className="workshop-direct" role="group" aria-label="Edit in 3D">
                    <SpatialDrawing compact studio={studio} item={item} />
                    <ShapeHandle compact studio={studio} item={item} />
                </div>
            )}
            <ToolTrayHeader tray={tray} closedLabel={direct ? false : 'More tools'}>
                <WorkshopStrip
                    guideActions={!!goal && goal !== 'Place in world' &&
                        (!open || (active !== 'Powers' && active !== 'Abilities'))}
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
                    <TrayVisible value={open}>
                        <WorkshopTools {...props} active={active} choose={choose} finishKept={() => show(false)} />
                    </TrayVisible>
                </ChallengeGoalContext>
            </div>
        </>
    );
}

function useWorkshopTools({ studio, item }: WorkshopProps) {
    const { tool, brush, partTool, target, world } = studio.snapshot();
    const saved = studio.workshopTray?.draft === item ? studio.workshopTray : undefined;
    const [panel, select] = useState<Studio.WorkshopSelection>(saved?.panel ?? 'Shape');
    const disabled = !!partTool?.gesture || !!target;
    const trial = studio.shapeTrial?.world === world.id && studio.shapeTrial.draft === item.id;
    const tray = useToolTray(trial || !!saved?.open, saved?.expanded);
    useLayoutEffect(() => {
        studio.shapeTrial = undefined;
    }, [studio]);
    useLayoutEffect(() => {
        studio.workshopTray = { draft: item, panel, open: tray.open, expanded: tray.expanded };
    }, [studio, item, panel, tray.open, tray.expanded]);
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
    const current = useWorkshopStep(guideActions ? 'Powers' : undefined);
    return (
        <div className="workshop-categories">
            {(Object.keys(categories) as Category[]).map((name) => {
                const Icon = categories[name];
                const operation = name === 'Shape' && !open ? sculpt : undefined;
                return (
                    <button
                        key={name}
                        aria-current={name === 'Powers' ? current : undefined}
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

function chooseTool(studio: Studio, next: WorkshopChoice, select: (panel: Studio.WorkshopSelection) => void) {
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
