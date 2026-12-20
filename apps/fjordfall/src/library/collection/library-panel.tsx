import { BookOpen } from 'lucide-react';
import {
    useRef,
    useState,
    type ReactNode
} from 'react';

import { RecipeLibrary } from '../../abilities/recipes/recipe-library.tsx';
import { LibraryPostcards } from '../../controls/album/photo-album.tsx';
import { FinishLibrary, PatternLibrary } from '../../materials/patterns/pattern-library.tsx';
import { Thumbnail } from '../../rules/target-picker.tsx';
import type { Studio } from '../../world/studio.ts';
import { LibraryBackupPanel } from '../backup/library-backup-panel.tsx';
import { LivingGallery } from '../gallery/living-gallery.tsx';
import { LibraryAccount } from '../library-account.tsx';
import { versionHeads, type LibraryVersion } from '../library-version.ts';
import { SaveVersionControls } from '../save-version-controls.tsx';
import type { WorkingDraft } from '../working-drafts.ts';
import { LibraryCard } from './library-card.tsx';
import { useWorkingDrafts, WorkingDrafts } from './working-draft-card.tsx';

import { useVersions } from './use-versions.ts';
import './library.css';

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

function libraryCount(saved: number, autosaves: number) {
    const labels = [];
    if (saved) {
        labels.push(saved + '\u00a0saved');
    }
    if (autosaves) {
        labels.push(autosaves === 1 ? '1\u00a0autosave' : autosaves + '\u00a0autosaves');
    }
    return labels.join(' · ');
}

function useCollection({ versions, actions, ready, children }: CollectionProps) {
    const saveHeading = useRef<HTMLHeadingElement>(null);
    const { result, retry } = useWorkingDrafts(actions.studio, versions, ready);
    const heads = versionHeads(versions);
    const { studio } = actions;
    const { world, mode, editing, busy, pending } = studio.snapshot();
    const families = Map.groupBy(studio.room ? [] : world.objects, (item) => item.variationFamily);
    families.delete(undefined);
    const autosaves = result?.drafts.length ?? 0;
    return {
        children,
        ready,
        heads,
        autosaves,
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
    const { children, ready, heads, autosaves, saveHeading, result, families, actions, versions, retry } = model;
    const exhibits = heads.filter(({ kind }) => kind === 'Creation' || kind === 'Draft');
    const hasItems = heads.length + autosaves > 0;
    return (
        <>
            <div className="library-tools">
                {children}
                {ready && <LivingGallery exhibits={exhibits} />}
                {hasItems && (
                    <div className="library-heading">
                        <strong>{libraryCount(heads.length, autosaves)}</strong>
                        <button
                            disabled={!result}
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
            {model.pending && (
                <section>
                    <p>Finish placing your creation first.</p>
                    <button className="primary" onClick={actions.close}>Back to placement</button>
                </section>
            )}
            <VersionChanges {...model} />

            {result && !result.incomplete && !hasItems && !model.pending && !families.size && (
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
            <Folders exhibits={exhibits} heads={heads} versions={versions} actions={actions} />
            {result && (result.drafts.length > 0 || result.incomplete) && (
                <WorkingDrafts result={result} actions={actions} retry={retry} />
            )}
            <h3 ref={saveHeading} tabIndex={-1}>Save a version</h3>
            <small>Versions stay in this browser. Open a copy to try changes.</small>
            <small>Draft keeps the drawing. Creation saves the selected object. World saves the whole scene.</small>
            <SaveVersionControls actions={actions} versions={versions} loadingDrafts={!result} />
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
    readonly exhibits: LibraryVersion[];
    readonly heads: LibraryVersion[];
    readonly versions: LibraryVersion[];
    readonly actions: LibraryActions;
}

function Folders({ heads, versions, actions, exhibits }: FolderProps) {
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
                            galleryNumber={exhibits.length > 1 ? exhibits.indexOf(head) + 1 : undefined}
                            versions={versions}
                            actions={actions}
                        />
                    ))}
                </section>
            ))}
        </>
    );
}
