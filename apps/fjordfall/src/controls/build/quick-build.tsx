import {
    useEffect,
    useRef,
    useState
} from 'react';

import { Preview } from '../../library/collection/portrait-card.tsx';
import { versionHeads, type LibraryVersion } from '../../library/library-version.ts';
import { UseCopy } from '../../library/placement/use-copy.tsx';
import { groundLevel } from '../../terrain/voxel-world.ts';
import type { GroundPoint } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';
import { NewIdea } from '../encounters/draw-together.tsx';
import type { PlayerInput } from '../input/player-input.ts';
import { IdeasHere } from './ideas-here.tsx';
import { VillageTools } from './village-tools.tsx';
import './quick-build.css';

interface Props {
    readonly marketReady: () => boolean;
    readonly studio: Studio;
    readonly input: PlayerInput;
    readonly remember: (creation?: string, idea?: string) => GroundPoint | undefined;
}
function QuickLibrary({ studio, remember }: Pick<Props, 'studio' | 'remember'>) {
    const [entries, setEntries] = useState<LibraryVersion[]>();
    const [notice, message] = useState('');
    useEffect(() => {
        let active = true;
        void studio.files.readVersions().then((result) => {
            if (!active) {
                return;
            }
            result.fold(
                message,
                (versions) =>
                    setEntries(
                        versionHeads(versions).filter((entry) =>
                            entry.kind === 'Draft' || entry.kind === 'Collection' || entry.kind === 'Creation'
                        )
                    )
            );
        });
        return () => {
            active = false;
        };
    }, [studio]);
    function close() {
        const point = remember();
        if (point) {
            studio.placeAt(point);
        }
    }
    const view = studio.snapshot();
    return (
        <div className="library">
            {notice && <span role="alert">{notice}</span>}
            {!entries && !notice && <span>Opening your library…</span>}
            {entries?.length === 0 && <span>Place your first drawing to save it here.</span>}
            {entries?.map((entry) => (
                <article key={entry.id}>
                    <Preview entry={entry} />
                    <UseCopy
                        entry={entry}
                        locked={view.status !== 'Saved' || view.busy || !!view.editing}
                        actions={{ studio, close, message }}
                    />
                </article>
            ))}
        </div>
    );
}
export function QuickBuild({ studio, input, remember, marketReady }: Props) {
    const tools = useQuickBuild({ studio, input, remember, marketReady });
    const { dialog, trigger, paper, draw, open, finish, ideas, offer, library, showLibrary } = tools;
    return (
        <>
            {paper && (
                <NewIdea
                    remember={remember}
                    studio={studio}
                    input={input}
                    spot={paper}
                    close={() => draw(undefined)}
                />
            )}
            <button className="quick-build" aria-label="Quick build" ref={trigger} onClick={open}>
                <span>＋</span>Build
            </button>
            <dialog
                className="quick-tools"
                ref={dialog}
                aria-label="Quick build"
                onClose={(event) => finish(event.currentTarget.returnValue)}
            >
                <div className="row">
                    <strong>{library ? 'My library' : 'Quick build'}</strong>
                    <button
                        onClick={() =>
                            ideas ? offer(undefined) : library ? showLibrary(false) : dialog.current?.close('')}
                    >
                        Back
                    </button>
                </div>
                {ideas
                    ? (
                        <IdeasHere
                            studio={studio}
                            input={input}
                            spot={ideas}
                            close={(action) => dialog.current?.close(action)}
                            library={() => {
                                offer(undefined);
                                showLibrary(true);
                            }}
                        />
                    )
                    : library
                    ? <QuickLibrary studio={studio} remember={remember} />
                    : <BuildChoices tools={tools} studio={studio} remember={remember} />}
            </dialog>
        </>
    );
}

function useQuickBuild({ studio, input, remember, marketReady }: Props) {
    const [delivery, setDelivery] = useState<boolean>();
    const [ideas, offer] = useState<GroundPoint>();
    const [paper, draw] = useState<GroundPoint>();
    const [library, showLibrary] = useState(false);
    const dialog = useRef<HTMLDialogElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    function open() {
        setDelivery(marketReady());
        input.clear();
        input.previewing = true;
        document.exitPointerLock?.();
        if (dialog.current) {
            dialog.current.returnValue = '';
            dialog.current.showModal();
        }
    }
    function finish(action: string) {
        setDelivery(undefined);
        offer(undefined);
        showLibrary(false);
        input.clear();
        input.previewing = action === 'idea';
        if (action === 'idea') {
            draw(ideas);
            return;
        }
        trigger.current?.focus();
        if (!action) {
            return;
        }
        const point = remember();
        if (!point) {
            return;
        }
        if (action === 'draw') {
            studio.mode('Draw');
            return;
        }
        studio.mode('Build');
        const { pending, world } = studio.snapshot();
        if (pending) {
            studio.message('Finish your placement before editing terrain.');
            return;
        }
        studio.select('');
        const x = Math.floor(point.x), z = Math.floor(point.z);
        const y = world.terrain ? groundLevel(world.terrain, { x, z }) : 0;
        studio.terrainTool({ center: { x, y, z }, mode: 'Raise', radius: 1, material: 'Grass' });
    }
    return { delivery, dialog, trigger, paper, draw, open, finish, ideas, offer, library, showLibrary };
}

function BuildChoices(
    { tools, studio, remember }: Pick<Props, 'studio' | 'remember'> & {
        readonly tools: ReturnType<typeof useQuickBuild>;
    }
) {
    const { dialog, showLibrary, delivery, offer } = tools;
    return (
        <>
            <span>Build ahead of you. Return here with Explore from Draw or Resume from Build.</span>
            <button className="primary" onClick={() => dialog.current?.close('draw')}>
                Draw a creation
            </button>
            <button onClick={() => showLibrary(true)}>Place from library</button>
            {delivery !== undefined && (
                <VillageTools
                    ready={delivery}
                    studio={studio}
                    remember={remember}
                    close={() => dialog.current?.close('')}
                />
            )}
            <button onClick={() => dialog.current?.close('terrain')}>Edit terrain</button>
            <button onClick={() => offer(remember())}>Ideas here</button>
        </>
    );
}
