import { BookOpen } from 'lucide-react';
import {
    useEffect,
    useRef,
    useState,
    type ReactNode
} from 'react';

import type { Either } from '@shared/resilience/Either.ts';

import { RecipeLibrary } from '../abilities/recipes/recipe-library.tsx';
import { LibraryPostcards } from '../controls/album/photo-album.tsx';
import { FinishLibrary, PatternLibrary } from '../materials/pattern-library.tsx';
import { Thumbnail } from '../rules/target-picker.tsx';
import type { Studio } from '../world/studio.ts';
import { LibraryBackupPanel } from './backup/library-backup-panel.tsx';
import { LibraryAccount } from './library-account.tsx';
import { LibraryCard, WorkingDraftCard } from './library-card.tsx';
import { versionHeads, type LibraryVersion } from './library-version.ts';
import { LivingGallery } from './living-gallery.tsx';
import { SaveVersionControls } from './save-version-controls.tsx';
import type { WorkingDraft, WorkingDraftList } from './working-drafts.ts';
import './library.css';

export type ChangeVersions = (
    work: Promise<Either<string, LibraryVersion[]>>
) => Promise<Either<string, LibraryVersion[]>>;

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

interface Versions {
    readonly versions: LibraryVersion[];
    readonly notice: string | CardNotice;
    readonly message: LibraryActions['message'];
    readonly busy: boolean;
    readonly fileSession: number;
    readonly change: ChangeVersions;
}

interface CardNotice {
    readonly cardId: string;
    readonly text: string;
}

interface CollectionProps {
    readonly children: ReactNode;
    readonly versions: LibraryVersion[];
    readonly ready: boolean;
    readonly actions: LibraryActions;
}

interface LoadedLibrary {
    readonly studio: Studio;
    readonly revision: number;
}

export function LibraryPanel({ studio, close, children, expanded, visible }: LibraryProps) {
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

function useVersions(studio: Studio, active: boolean): Versions {
    const [versions, setVersions] = useState<LibraryVersion[]>([]);
    const [notice, setNotice] = useState<string | CardNotice>('');
    function message(text: string, cardId?: string) {
        setNotice(cardId ? { cardId, text } : text);
    }
    const [fileSession, resetFiles] = useState(0);
    const [loaded, setLoaded] = useState<LoadedLibrary>();
    const [saving, setSaving] = useState(false);
    const revision = studio.files.libraryRevision;
    const ready = loaded?.studio === studio && loaded.revision === revision;
    useEffect(() => {
        if (!active) {
            resetFiles((session) => session + 1);
        }
    }, [active]);
    useEffect(() => {
        if (!active) {
            setLoaded(undefined);
            setNotice((notice) => typeof notice === 'string' ? notice : '');
            return;
        }
        if (saving || ready) {
            return;
        }
        let current = true;
        void studio.files.readVersions().then((result) => {
            if (current) {
                result.fold(message, setVersions);
                setLoaded({ studio, revision });
            }
        });
        return () => {
            current = false;
        };
    }, [studio, revision, active, saving, ready]);
    const change: ChangeVersions = async (work) => {
        setSaving(true);
        message('');
        const result = await work;
        if (result.right) {
            setVersions(result.right);
            // The result covers this write only. Reopening or a concurrent revision still needs a fresh read.
            setLoaded((previous) => previous && { studio, revision: revision + 1 });
        }
        setSaving(false);
        return result;
    };
    return { versions, notice, message, busy: saving || !ready, change, fileSession };
}

function Collection({ versions, actions, ready, children }: CollectionProps) {
    const saveHeading = useRef<HTMLHeadingElement>(null);
    const { result, retry } = useWorkingDrafts(actions.studio, versions, ready);
    const heads = versionHeads(versions);
    const { studio } = actions;
    const { world, mode, editing, busy, pending } = studio.snapshot();
    const families = Map.groupBy(studio.room ? [] : world.objects, (item) => item.variationFamily);
    families.delete(undefined);
    const count = heads.length + (result?.drafts.length ?? 0);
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

function useWorkingDrafts(studio: Studio, versions: LibraryVersion[], ready: boolean): WorkingDraftState {
    const [result, setResult] = useState<WorkingDraftList>();
    const [attempt, retry] = useState(0);
    const { worlds, busy, status, draftSaving } = studio.snapshot();
    const active = ready && !busy && status === 'Saved' && !draftSaving;
    useEffect(() => {
        if (!active) {
            setResult(undefined);
            return;
        }
        let current = true;
        setResult(undefined);
        void studio.files.readWorkingDrafts(versions).then((list) => {
            if (current) {
                setResult(list);
            }
        });
        return () => {
            current = false;
        };
    }, [studio, versions, worlds, active, attempt]);
    return { result: active ? result : undefined, retry: () => retry(attempt + 1) };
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
