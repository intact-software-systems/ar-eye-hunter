import { Plus } from 'lucide-react';
import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import { BuildTools, type BuildIntent } from '../../controls/build/build-tools.tsx';
import type { SoundBank } from '../../controls/sound-bank.ts';
import { WorkshopPanel } from '../../controls/workshop-panel.tsx';
import { LandmarkGallery } from '../../library/gallery/landmark-gallery.tsx';
import type { GroundPoint } from '../fjord-world.ts';
import { Placement } from '../placement/placement.tsx';
import type { Studio } from '../studio.ts';
import { BuildTray } from './build-tray.tsx';
import { GroupTools } from './group-tools.tsx';
import { MachineConnections } from './machine-connections.tsx';
import { ObjectList } from './object-list.tsx';
import {
    ObjectPanel,
    Properties,
    type ObjectIntent
} from './object-panel.tsx';
import { signalPick, TraceSignal } from './trace-signal.tsx';

interface InspectorProps {
    readonly headerPlaysSelection: boolean;
    readonly buildSpot?: GroundPoint;
    readonly studio: Studio;
    readonly audio: SoundBank;
}

interface WorkspaceToolsProps extends InspectorProps {
    readonly focusSelection: boolean;
    readonly list: ObjectIntent;
    readonly chooseList: (list: ObjectIntent) => void;
}

export function Inspector(props: InspectorProps) {
    const [list, chooseList] = useState<ObjectIntent>('My creations');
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
    return (
        <BuildTray audio={props.audio} key={pending ? 'placing' : 'editing'} studio={studio}>
            {pending
                ? <Placement studio={studio} item={pending} />
                : <WorkspaceTools {...props} focusSelection={!!arrival} list={list} chooseList={chooseList} />}
        </BuildTray>
    );
}

function WorkspaceTools({ studio, audio, list, chooseList, focusSelection, headerPlaysSelection }: WorkspaceToolsProps) {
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
            {!multi && item && (
                <ObjectPanel
                    audio={audio}
                    key={item.id}
                    item={item}
                    studio={studio}
                    intent={intent}
                    headerPlaysSelection={headerPlaysSelection}
                />
            )}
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
