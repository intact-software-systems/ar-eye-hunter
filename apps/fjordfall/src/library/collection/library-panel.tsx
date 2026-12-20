import { BookOpen } from 'lucide-react';
import {
    useEffect,
    useRef,
    useState,
    type ReactNode
} from 'react';

import { RecipeLibrary } from '../../abilities/recipes/recipe-library.tsx';
import { LibraryPostcards } from '../../controls/album/photo-album.tsx';
import { FinishLibrary, PatternLibrary } from '../../materials/patterns/pattern-library.tsx';
import { Thumbnail } from '../../rules/target-picker.tsx';
import type { FjordWorld } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';
import { LibraryBackupPanel } from '../backup/library-backup-panel.tsx';
import { LivingGallery } from '../gallery/living-gallery.tsx';
import { LibraryAccount } from '../library-account.tsx';
import { versionHeads, type LibraryVersion } from '../library-version.ts';
import { SaveVersionControls } from '../save-version-controls.tsx';
import type { WorkingDraft, WorkingDraftList } from '../working-drafts.ts';
import { LibraryCard } from './library-card.tsx';
import { WorkingDraftCard } from './working-draft-card.tsx';

import './library.css';
import { useVersions } from './use-versions.ts';

export interface LibraryActions {
    readonly studio: Studio;
    readonly close: () => void;
    readonly save: (draft: Omit<LibraryVersion, 'id'> | WorkingDraft) => Promise<void>;
    readonly message: (notice: string, cardId?: string) => void;
    readonly cardNotice?: CardNotice;
}

interface LibraryProps {
    readonly expanded?: boolean;
    readonly visible?: boolean;
    readonly studio: Studio;
    readonly close: () => void;
    readonly children: ReactNode;
}

export interface CardNotice {
    readonly cardId: string;
    readonly text: string;
}

interface CollectionProps {
    readonly children: ReactNode;
    readonly versions: LibraryVersion[];
    readonly ready: boolean;
    readonly actions: LibraryActions;
}

function useLibraryPanel({ studio, close, children, expanded, visible }: LibraryProps) {
    const [open, setOpen] = useState(expanded ?? false);
    const [showFiles, setShowFiles] = useState(false);
    const active = open && (visible ?? true);
    const { versions, notice, message, busy, change, fileSession } = useVersions(studio, active);
    const view = studio.snapshot();
    function play() {
        if (studio.snapshot().mode !== 'Play') {
            studio.mode('Play');
        }
        if (studio.snapshot().mode === 'Play') {
            close();
        }
    }
    const [account, setAccount] = useState(false);
    const actions: LibraryActions = {
        studio,
        close,
        message,
        cardNotice: typeof notice === 'string' ? undefined : notice,
        save: async (draft) => {
            const result = await change(studio.files.saveVersion(draft));
            if (result.left) {
                message(result.left);
            }
        }
    };
    return {
        panel: { account, children, open, setOpen, expanded, setAccount },
        collection: { busy, notice, versions, actions, active, view, studio, play },
        backup: { showFiles, setShowFiles, fileSession, message, change }
    };
}

export function LibraryPanel(props: LibraryProps) {
    const model = useLibraryPanel(props);
    const {
        panel: { account, children, open, setOpen, expanded, setAccount },
        collection: { busy, notice, versions, actions, active, view, studio, play },
        backup: { showFiles, setShowFiles, fileSession, message, change }
    } = model;
    return (
        <>
            {!account && children}
            <details
                className="library"
                open={open}
                onToggle={(event) => {
                    const panel = event.currentTarget;
                    setOpen(panel.open);
                    if (panel.open && !expanded) {
                        panel.scrollIntoView({ block: 'start' });
                    }
                }}
            >
                <summary hidden={expanded}>
                    <BookOpen />My library
                </summary>
                <fieldset disabled={busy}>
                    {typeof notice === 'string' && notice && <p role="alert">{notice}</p>}
                    <Collection versions={versions} actions={actions} ready={active && !busy}>
                        {active && (
                            <LibraryPostcards
                                versions={versions}
                                play={view.pending || view.busy || studio.room ? undefined : play}
                            />
                        )}
                    </Collection>
                    {expanded && (
                        <button aria-expanded={showFiles} onClick={() => setShowFiles(!showFiles)}>
                            Import, backup and transfer
                        </button>
                    )}
                    {(!expanded || showFiles) && (
                        <LibraryBackupPanel
                            key={fileSession}
                            studio={studio}
                            versions={versions}
                            clearNotice={() => message('')}
                            change={change}
                        />
                    )}
                    <PatternLibrary />
                    <FinishLibrary />
                    <RecipeLibrary />
                    <LibraryAccount versions={versions} actions={actions} setAccount={setAccount} />
                </fieldset>
            </details>
        </>
    );
}

function useCollection({ versions, actions, ready, children }: CollectionProps) {
    const saveHeading = useRef<HTMLHeadingElement>(null);
    const { result, retry } = useWorkingDrafts(actions.studio, versions, ready);
    const heads = versionHeads(versions);
    const { studio } = actions;
    const { world, mode, editing, busy, pending } = studio.snapshot();
    const families = Map.groupBy(studio.room ? [] : world.objects, (item) => item.variationFamily);
    families.delete(undefined);
    const count = heads.length + (result?.drafts.length ?? 0);
    return {
        children,
        ready,
        heads,
        count,
        saveHeading,
        result,
        families,
        actions,
        versions,
        retry,
        world,
        busy,
        editing,
        pending,
        mode,
        studio
    };
}

function Collection(props: CollectionProps) {
    const model = useCollection(props);
    const { children, ready, heads, count, saveHeading, result, families, actions, versions, retry } = model;
    return (
        <>
            <div className="library-tools">
                {children}
                {ready && <LivingGallery heads={heads} />}
                {count > 0 && (
                    <div className="library-heading">
                        <strong>{count === 1 ? '1 item' : count + ' items'}</strong>
                        <button
                            onClick={() => {
                                saveHeading.current?.focus();
                                saveHeading.current?.scrollIntoView({ block: 'start' });
                            }}
                        >
                            Go to save options
                        </button>
                    </div>
                )}
            </div>
            <VersionChanges {...model} />

            {result && !result.incomplete && !count && !families.size && (
                <>
                    <button
                        className="primary"
                        onClick={() => {
                            actions.studio.mode('Draw');
                            actions.close();
                        }}
                    >
                        Draw
                    </button>
                    <p>Make a drawing, tap Make 3D, then open Worlds → My library → Save draft.</p>
                    <small>For saved places, open Play → My worlds from Home.</small>
                </>
            )}
            <Folders heads={heads} versions={versions} actions={actions} />
            {result && (result.drafts.length > 0 || result.incomplete) && (
                <WorkingDrafts result={result} actions={actions} retry={retry} />
            )}
            <h3 ref={saveHeading} tabIndex={-1}>Save a version</h3>
            <small>Versions stay in this browser. Open a copy to try changes.</small>
            <small>Draft keeps the drawing. Creation saves the selected object. World saves the whole scene.</small>
            <SaveVersionControls actions={actions} versions={versions} />
        </>
    );
}
function VersionChanges(
    { families, world, busy, editing, pending, mode, studio, actions }: ReturnType<typeof useCollection>
) {
    return (
        <>
            {families.size > 0 && (
                <>
                    <h3>Look how it grew · {world.name}</h3>
                    <small>Pick a picture to open that drawing in Build.</small>
                    {Array.from(families, ([id, items]) => (
                        <fieldset key={id} className="variation-family">
                            <legend>Variations of {items[0].name}</legend>
                            {items.map((item) => (
                                <button
                                    key={item.id}
                                    disabled={busy || !!editing || !!pending || mode === 'Play'}
                                    onClick={() => {
                                        studio.mode('Build');
                                        if (studio.snapshot().mode === 'Build') {
                                            studio.select(item.id);
                                            actions.close();
                                        }
                                    }}
                                >
                                    <Thumbnail item={item} fit />
                                    {item.name}
                                    {item.abilities?.enabled.length
                                        ? <small>{item.abilities.enabled.join(' · ')}</small>
                                        : null}
                                </button>
                            ))}
                        </fieldset>
                    ))}
                </>
            )}
        </>
    );
}

interface FolderProps {
    readonly heads: LibraryVersion[];
    readonly versions: LibraryVersion[];
    readonly actions: LibraryActions;
}

function Folders({ heads, versions, actions }: FolderProps) {
    return (
        <>
            {[...new Set(heads.map((entry) => entry.folder))].map((folder) => (
                <section key={folder} className="library-grid">
                    <h3>{folder}</h3>
                    {heads.filter((entry) =>
                        entry.folder === folder
                    ).map((head) => (
                        <LibraryCard
                            key={head.id}
                            compact={heads.length > 2}
                            head={head}
                            versions={versions}
                            actions={actions}
                        />
                    ))}
                </section>
            ))}
        </>
    );
}

interface WorkingDraftState {
    readonly result: WorkingDraftList | undefined;
    readonly retry: () => void;
}

interface LoadedDrafts {
    readonly studio: Studio;
    readonly versions: LibraryVersion[];
    readonly worlds: readonly FjordWorld[];
    readonly result: WorkingDraftList;
}

function useWorkingDrafts(studio: Studio, versions: LibraryVersion[], ready: boolean): WorkingDraftState {
    const [loaded, setLoaded] = useState<LoadedDrafts>();
    const [attempt, retry] = useState(0);
    const { worlds, busy, status, draftSaving } = studio.snapshot();
    const active = ready && !busy && status === 'Saved' && !draftSaving;
    useEffect(() => {
        if (!active) {
            setLoaded(undefined);
            return;
        }
        let current = true;
        void studio.files.readWorkingDrafts(versions).then((result) => {
            if (current) {
                setLoaded({ studio, worlds, versions, result });
            }
        });
        return () => {
            current = false;
        };
    }, [studio, versions, worlds, active, attempt]);
    // Reopening Home after trying a copy refreshes the same cards without dropping focus or expansion.
    const current = active && loaded?.studio === studio && loaded.worlds === worlds && loaded.versions === versions;
    return { result: current ? loaded.result : undefined, retry: () => retry(attempt + 1) };
}

interface WorkingDraftProps {
    readonly result: WorkingDraftList;
    readonly actions: LibraryActions;
    readonly retry: () => void;
}

function WorkingDrafts({ result, actions, retry }: WorkingDraftProps) {
    return (
        <section className="library-grid">
            <h3>Working drafts</h3>
            {result.drafts.map((entry) => (
                <WorkingDraftCard
                    key={entry.world.id}
                    entry={entry}
                    actions={actions}
                    compact={result.drafts.length > 2}
                />
            ))}
            {result.drafts.length > 0 && (
                <small>Autosaved on this device. Keep a version to back it up or share it.</small>
            )}
            {result.incomplete && (
                <>
                    <small>
                        Some drafts could not open. Check their saved worlds or reload after saving your work.
                    </small>
                    <button onClick={retry}>Retry drafts</button>
                </>
            )}
        </section>
    );
}
