import {
    useId,
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import type { Studio } from '../../world/studio.ts';
import type { LibraryActions } from '../collection/library-panel.tsx';
import type { LibraryVersion } from '../library-version.ts';
import type { WorkingDraft } from '../working-drafts.ts';
import { copyWorld } from './copy-world.ts';
import { externalReferences, requiresLinks } from './external-references.ts';

interface UseCopyProps {
    readonly draftLabel?: string;
    readonly placed?: boolean;
    readonly entry: LibraryVersion | WorkingDraft;
    readonly actions: Pick<LibraryActions, 'studio' | 'message' | 'close' | 'cardNotice'>;
    readonly locked: boolean;
}

export function UseCopy(props: UseCopyProps) {
    const { entry, actions } = props;
    const [links, setLinks] = useState(new Map<string, string>());
    const missing = externalReferences(entry.world);
    function link(id: string, value: string) {
        const next = new Map(links);
        for (const key of next.keys()) {
            if (key.startsWith(id + '/')) {
                next.delete(key);
            }
        }
        next.set(id, value);
        setLinks(next);
    }
    return (
        <>
            {missing.length > 0 && (
                <small>Choose object to reconnect each missing link. Linked actions stay disabled until then.</small>
            )}
            {missing.map((ref) => (
                <label key={ref}>
                    Choose {ref.includes('/') ? 'clip' : 'target'} · {ref}
                    <select value={links.get(ref) ?? ''} onChange={(event) => link(ref, event.target.value)}>
                        <option value="">Select…</option>
                        {targets(actions.studio, ref, links).map((target) => (
                            <option key={target.id} value={target.id}>{target.name}</option>
                        ))}
                    </select>
                </label>
            ))}
            <CopyActions {...props} links={links} />
        </>
    );
}

function CopyActions({ entry, actions, locked, placed, draftLabel, links }: UseCopyProps & {
    readonly links: ReadonlyMap<string, string>;
}) {
    const { studio, close, message, cardNotice } = actions;
    const cardId = useId();
    const view = studio.snapshot();
    const editorMode = view.testing?.libraryReturn?.mode ?? view.mode;
    const privateCopy = !studio.room && editorMode !== 'Play' &&
        (entry.kind === 'Draft' || entry.kind === 'Creation' || entry.kind === 'Autosave');
    const disabled = locked || requiresLinks(entry.world, links);

    function closeUnlessBlocked(issue: string) {
        if (issue) {
            message(issue, cardId);
        }
        else {
            close();
        }
    }
    return (
        <div className="library-actions">
            {entry.kind !== 'Autosave' && (
                <button
                    className={placed || disabled ? undefined : 'primary'}
                    disabled={disabled}
                    onClick={() => closeUnlessBlocked(placeCopy(entry, studio, links))}
                >
                    {copyLabel(entry, draftLabel)}
                </button>
            )}
            {privateCopy && (
                <>
                    <button
                        className={entry.kind === 'Autosave' ? 'primary' : undefined}
                        disabled={disabled || view.draftSaving}
                        onClick={(event) => {
                            event.currentTarget.focus({ preventScroll: true });
                            const issue = studio.playLibraryCopy(entry, links);
                            if (issue) {
                                message(issue, cardId);
                            }
                        }}
                    >
                        Try a copy
                    </button>
                    <button disabled={disabled} onClick={() => closeUnlessBlocked(studio.openDraftCopy(entry, links))}>
                        {entry.kind === 'Autosave' ? 'Edit autosaved copy' : 'Edit a copy'}
                    </button>
                </>
            )}
            {cardNotice?.cardId === cardId && <CopyAlert notice={cardNotice} actions={actions} />}
        </div>
    );
}

function copyLabel(entry: LibraryVersion, draftLabel: string | undefined) {
    if (entry.kind === 'Draft') {
        return draftLabel ?? 'Place draft copy';
    }
    return entry.kind === 'Creation' || entry.kind === 'Collection' ? 'Place a copy' : 'Open a copy';
}

function CopyAlert({ notice, actions }: {
    readonly actions: UseCopyProps['actions'];
    readonly notice: NonNullable<LibraryActions['cardNotice']>;
}) {
    const { studio, close } = actions;
    const destination = studio.unfinishedWork;
    function resume() {
        if (destination && studio.snapshot().mode !== destination) {
            studio.mode(destination);
        }
        close();
    }
    const alert = useRef<HTMLParagraphElement>(null);
    useLayoutEffect(() => {
        alert.current?.scrollIntoView({ block: 'nearest' });
    }, [notice]);
    return (
        <p ref={alert} role="alert">
            {notice.text}
            <button onClick={resume}>
                {destination === 'Build' ? 'Back to placement' : destination ? 'Back to drawing' : 'Back to editor'}
            </button>
        </p>
    );
}

function placeCopy(entry: LibraryVersion, studio: Studio, links: ReadonlyMap<string, string>) {
    const result = copyWorld(entry.world, links, () => studio.nextId());
    if (!result.right) {
        return result.left!;
    }
    if (entry.kind === 'Collection' || entry.kind === 'Creation' || entry.kind === 'Draft') {
        if (entry.kind === 'Collection') {
            studio.beginCollection(result.right.objects);
        }
        else {
            studio.beginCopy({ ...result.right.objects[0], libraryVersion: entry.id });
        }
        const { pending, notice } = studio.snapshot();
        if (!pending) {
            // The card owns the refusal and its return action. Avoid a second alert behind the library.
            studio.message('');
            return notice || 'Could not place this copy.';
        }
    }
    else {
        void studio.files.switchWorld(result.right);
    }
    return '';
}

function targets(studio: Studio, ref: string, links: Map<string, string>) {
    const objects = studio.snapshot().world.objects;
    if (!ref.includes('/')) {
        return objects;
    }
    return objects.find((item) => item.id === links.get(ref.split('/')[0]))?.parts?.filter((part) => part.clip) ?? [];
}
