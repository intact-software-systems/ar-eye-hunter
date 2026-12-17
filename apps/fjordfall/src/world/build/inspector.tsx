import { Plus } from 'lucide-react';
import {
    type ReactNode,
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import { AbilityEditor } from '../../abilities/ability-editor.tsx';
import { BuildTools, type BuildIntent } from '../../controls/build/build-tools.tsx';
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
function ObjectPanel(focus: RuleFocus & { readonly audio: SoundBank; readonly intent: BuildIntent; }) {
    const { studio } = focus;
    const { target, partTool } = studio.snapshot();
    const [tabName, openTab] = useState(focus.intent === 'Machines' ? 'Animate' : 'Abilities');
    function tab(name: string) {
        studio.tool('Orbit');
        openTab(name);
    }
    return (
        <>
            <div className="row selection-title">
                <strong>{focus.item.name}</strong>
                <button onClick={() => studio.select('')} disabled={!!target || !!partTool?.gesture}>
                    Deselect
                </button>
            </div>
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
                : <AbilityEditor {...focus} startInRules={focus.intent === 'Rules'} />}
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

type ObjectIntent = Exclude<BuildIntent, 'Landscape' | 'Games'>;

interface WorkspaceToolsProps extends InspectorProps {
    readonly list: ObjectIntent;
    readonly chooseList: (list: ObjectIntent) => void;
}

export function Inspector(props: InspectorProps) {
    const [list, chooseList] = useState<ObjectIntent>('Objects');
    const { studio } = props;
    const { mode, testing, draft, pending } = studio.snapshot();
    if (draft && (mode === 'Create' || testing?.candidate)) {
        return (
            <WorkshopPanel key={draft.id} {...props} item={draft}>
                <Properties studio={props.studio} item={draft} />
            </WorkshopPanel>
        );
    }
    return (
        <BuildTray key={pending ? 'placing' : 'editing'} studio={studio}>
            {pending
                ? <Placement studio={studio} item={pending} />
                : <WorkspaceTools {...props} list={list} chooseList={chooseList} />}
        </BuildTray>
    );
}

function BuildTray({ studio, children }: { readonly studio: Studio; readonly children: ReactNode; }) {
    const tray = useToolTray(true);
    const { pending, editing, multi } = studio.snapshot();
    const item = pending || multi ? undefined : studio.selection;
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
            {children}
        </aside>
    );
}

function WorkspaceTools({ studio, audio, list, chooseList }: WorkspaceToolsProps) {
    const { multi, terrainTool } = studio.snapshot();
    const item = studio.selection;
    const [games, showGames] = useState(false);
    const intent = terrainTool ? 'Landscape' : games ? 'Games' : list;
    const showObjects = !!multi || intent === list;

    function chooseIntent(intent: BuildIntent) {
        showGames(intent === 'Games');
        chooseList(intent === 'Games' || intent === 'Landscape' ? 'Objects' : intent);
    }

    const body = useRef<HTMLDivElement>(null);
    const previous = useRef<string | undefined>(undefined);
    useLayoutEffect(() => {
        const panel = body.current;
        if (!panel || multi) {
            return;
        }
        panel.scrollTop = 0;
        if (item && panel.querySelector('.objects button:focus')) {
            panel.querySelector<HTMLButtonElement>('.selection-title button')?.focus({ preventScroll: true });
        }
        if (!item && previous.current) {
            const row = Array.from(panel.querySelectorAll<HTMLButtonElement>('.objects button')).find(
                (button) => button.value === previous.current
            );
            row?.focus({ preventScroll: true });
            row?.scrollIntoView({ block: 'nearest' });
        }
        previous.current = item?.id;
    }, [item?.id, !!multi, intent]);

    return (
        <div className="build-body" ref={body}>
            <BuildTools studio={studio} intent={intent} chooseIntent={chooseIntent} />
            {(showObjects || item) && <GroupTools studio={studio} />}
            {!multi && item && <ObjectPanel audio={audio} key={item.id} item={item} studio={studio} intent={intent} />}
            {!terrainTool && <ObjectActions studio={studio} showObjects={showObjects} />}
            {showObjects && <ObjectList studio={studio} />}
        </div>
    );
}

function ObjectActions({ studio, showObjects }: { readonly studio: Studio; readonly showObjects: boolean; }) {
    const { world, mode } = studio.snapshot();
    return (
        <div className="row object-heading">
            {showObjects && <h2>Objects · {world.objects.length}</h2>}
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
    );
}

function ObjectList({ studio }: { readonly studio: Studio; }) {
    const { selected, world, multi } = studio.snapshot();
    return (
        <>
            <div className="objects">
                {world.objects.map((object) => (
                    <button
                        key={object.id}
                        value={object.id}
                        aria-pressed={multi ? multi.includes(object.id) : selected === object.id}
                        onClick={() => multi ? studio.multi(toggleMember(multi, object.id)) : studio.select(object.id)}
                    >
                        <Thumbnail item={object} />
                        {object.name}
                    </button>
                ))}
            </div>
            {!multi && !studio.selection && !world.objects.length && <p>Draw a shape or add a landmark.</p>}
        </>
    );
}
