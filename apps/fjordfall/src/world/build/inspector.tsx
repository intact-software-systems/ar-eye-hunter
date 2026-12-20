import { Plus } from 'lucide-react';
import {
    useContext,
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import { AbilityEditor } from '../../abilities/ability-editor.tsx';
import { abilityLabel } from '../../abilities/ability.ts';
import { BuildTools, type BuildIntent } from '../../controls/build/build-tools.tsx';
import { ObjectCommands } from '../../controls/build/object-commands.tsx';
import type { SoundBank } from '../../controls/sound-bank.ts';
import { WorkshopPanel } from '../../controls/workshop-panel.tsx';
import { Depth } from '../../drawing/depth.tsx';
import { Swatches } from '../../drawing/drawing-tools.tsx';
import { LandmarkGallery } from '../../library/landmark-gallery.tsx';
import { SurfaceEditor } from '../../materials/surface-editor.tsx';
import { AnimateEditor } from '../../parts/animate-editor.tsx';
import { PartEditor } from '../../parts/part-editor.tsx';
import { BehaviorEditor } from '../../play/behavior-editor.tsx';
import { Reconnect } from '../../rules/reconnect.tsx';
import { RuleEditor, type RuleFocus } from '../../rules/rule-editor.tsx';
import { Thumbnail } from '../../rules/target-picker.tsx';
import type { GroundPoint, WorldObject } from '../fjord-world.ts';
import { Placement } from '../placement/placement.tsx';
import type { Studio } from '../studio.ts';
import { BrushTools } from './brush-tools.tsx';
import { BuildTray } from './build-tray.tsx';
import { GroupTools, toggleMember } from './group-tools.tsx';
import { MachineConnections, MachineTrace } from './machine-connections.tsx';
import { MovementSpeed, PhysicalProperties } from './physical-properties.tsx';
import { signalPick, TraceSignal } from './trace-signal.tsx';
import './arrival.css';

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
function ObjectPanel(focus: RuleFocus & { readonly audio: SoundBank; readonly intent: BuildIntent; }) {
    const { studio, item, audio } = focus;
    const { target, partTool, world, editing, mode } = studio.snapshot();
    const locked = !!target || !!partTool?.gesture;
    const [showObjectTools, setShowObjectTools] = useState(true);
    const [tabName, openTab] = useState(
        focus.intent === 'Machines' ? 'Animate' : focus.intent === 'Rules' ? 'Rules' : 'Abilities'
    );
    function tab(name: string) {
        studio.tool('Orbit');
        openTab(name);
    }
    function visit() {
        audio.unlock();
        studio.mode('Play', { visit: item.id, action: 'Visit' });
    }
    return (
        <>
            <div className="row selection-title">
                <strong>{item.name}</strong>
                {mode === 'Build' && !editing && tabName !== 'Rules' && (
                    <button
                        disabled={locked}
                        onClick={() => studio.beginPlacement('move')}
                    >
                        Reposition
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
                    <button aria-label="Visit creation" disabled={locked} onClick={visit}>Visit</button>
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
interface InspectorProps {
    readonly buildSpot?: GroundPoint;
    readonly studio: Studio;
    readonly audio: SoundBank;
}

type ObjectIntent = Exclude<BuildIntent, 'Nature' | 'Games'>;

interface WorkspaceToolsProps extends InspectorProps {
    readonly focusSelection: boolean;
    readonly list: ObjectIntent;
    readonly chooseList: (list: ObjectIntent) => void;
}

export function Inspector(props: InspectorProps) {
    const [list, chooseList] = useState<ObjectIntent>('My creations');
    const [editing, edit] = useState<WorldObject>();
    const { studio } = props;
    const { mode, testing, draft, pending } = studio.snapshot();
    const arrival = studio.arrival;
    const editorMode = testing?.libraryReturn?.mode ?? mode;
    if (draft && (editorMode === 'Create' || testing?.candidate)) {
        return (
            <WorkshopPanel key={draft.id} {...props} item={draft}>
                <Properties studio={props.studio} item={draft} />
            </WorkshopPanel>
        );
    }
    if (arrival && arrival !== editing) {
        return <Arrival studio={studio} item={arrival} edit={() => edit(arrival)} />;
    }
    return (
        <BuildTray key={pending ? 'placing' : 'editing'} studio={studio}>
            {pending
                ? <Placement studio={studio} item={pending} />
                : <WorkspaceTools {...props} focusSelection={!!arrival} list={list} chooseList={chooseList} />}
        </BuildTray>
    );
}

function Arrival({ studio, item, edit }: RuleFocus & { readonly edit: () => void; }) {
    const { world, status } = studio.snapshot();
    return (
        <aside className="placement-arrival">
            <small role={status === 'Saved' || status === 'Saving' ? 'status' : 'alert'}>
                {status === 'Saved'
                    ? item.name + ' lives here · Saved ✓'
                    : status === 'Saving'
                    ? 'Saving…'
                    : status === 'Conflict'
                    ? 'World changed · Check save'
                    : 'Couldn\'t save · Retry above'}
            </small>
            <button disabled={status !== 'Saved'} onClick={() => studio.beginPlacement('move')}>Move again</button>
            {studio.canUndo && (
                <button
                    onClick={() => {
                        if (studio.snapshot().world === world && studio.canUndo) {
                            studio.history(false);
                        }
                    }}
                >
                    Undo placement
                </button>
            )}
            <button onClick={edit}>Edit tools</button>
        </aside>
    );
}

function WorkspaceTools({ studio, audio, list, chooseList, focusSelection }: WorkspaceToolsProps) {
    const { multi, terrainTool, target, world } = studio.snapshot();
    const item = studio.selection;
    const [games, showGames] = useState(false);
    const intent = terrainTool ? 'Nature' : games ? 'Games' : list;
    const showObjects = !!multi || intent === list;
    const choosingTool = !item && !multi && list !== 'My creations';
    const choices = showObjects && <ObjectList key={list} studio={studio} list={multi ? 'My creations' : list} />;

    function chooseIntent(intent: BuildIntent) {
        showGames(intent === 'Games');
        chooseList(intent === 'Games' || intent === 'Nature' ? 'My creations' : intent);
    }

    const body = useRef<HTMLDivElement>(null);
    const previous = useRef<string | undefined>(undefined);
    useLayoutEffect(() => {
        const panel = body.current;
        if (!panel || multi) {
            return;
        }
        panel.scrollTop = 0;
        if (item && ((focusSelection && !previous.current) || panel.querySelector('.objects button:focus'))) {
            panel.querySelector<HTMLButtonElement>(
                '.machine-connections button[aria-pressed=true], .selection-title button'
            )?.focus({ preventScroll: true });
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

    if (item && target?.action === signalPick) {
        return <TraceSignal studio={studio} item={item} objects={world.objects} candidate={target.candidate} />;
    }
    return (
        <div className="build-body" ref={body}>
            <MachineConnections studio={studio} />
            <BuildTools studio={studio} intent={intent} chooseIntent={chooseIntent} />
            {choosingTool && choices}
            {(showObjects || item) && <GroupTools studio={studio} />}
            {!multi && item && <ObjectPanel audio={audio} key={item.id} item={item} studio={studio} intent={intent} />}
            {!terrainTool && <ObjectActions studio={studio} showObjects={showObjects} />}
            {!choosingTool && choices}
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

function buildCards(objects: readonly WorldObject[], list: ObjectIntent) {
    const cards = objects.map((object) => {
        if (list === 'My creations') {
            return { object, label: undefined, working: false };
        }
        if (list === 'Bring to life') {
            const label = object.abilities?.enabled.map(abilityLabel).join(' · ') || object.behavior?.kind;
            return { object, label, working: !!label };
        }
        const clip = object.parts?.find((part) => part.clip)?.clip;
        const count = object.rules.length;
        const rules = count ? count + (count === 1 ? ' rule' : ' rules') : undefined;
        const label = list === 'Machines' ? clip?.name ?? object.cargo ?? rules : rules ?? object.cargo;
        const working = list === 'Machines' ? !!clip : count > 0;
        return { object, label, working };
    });
    if (list !== 'My creations') {
        cards.sort((a, b) => Number(b.working) - Number(a.working) || Number(!!b.label) - Number(!!a.label));
    }
    return cards;
}

function ObjectList({ studio, list }: { readonly studio: Studio; readonly list: ObjectIntent; }) {
    const { selected, world, multi } = studio.snapshot();
    const trace = useContext(MachineTrace);
    function select(object: WorldObject) {
        if (multi) {
            studio.multi(toggleMember(multi, object.id));
        }
        else if (trace && object.id === selected) {
            trace.marker(object);
        }
        else {
            studio.select(object.id);
        }
    }
    return (
        <>
            <div className={list === 'My creations' ? 'objects' : 'objects build-cards'}>
                {buildCards(world.objects, list).map(({ object, label }) => (
                    <button
                        key={object.id}
                        value={object.id}
                        aria-label={object.name}
                        aria-description={label}
                        aria-pressed={multi ? multi.includes(object.id) : selected === object.id}
                        onClick={() => select(object)}
                    >
                        <Thumbnail item={object} />
                        <span>
                            {object.name}
                            {label && <small>{label}</small>}
                        </span>
                    </button>
                ))}
            </div>
            {!multi && !studio.selection && !world.objects.length && <p>Draw a shape or add a landmark.</p>}
        </>
    );
}
