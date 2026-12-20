import { useEffect, useState } from 'react';

import { LibraryGift } from '../../multiplayer/make-gift.tsx';
import type { FjordWorld } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';
import type { LibraryVersion } from '../library-version.ts';
import { UseCopy } from '../placement/use-copy.tsx';
import type { WorkingDraft, WorkingDraftList } from '../working-drafts.ts';
import type { LibraryActions } from './library-panel.tsx';
import { PortraitCard, type CardProps } from './portrait-card.tsx';

function WorkingDraftCard({ entry, actions, compact }: CardProps & { readonly entry: WorkingDraft; }) {
    const { mode, testing } = actions.studio.snapshot();
    const editorMode = testing?.libraryReturn?.mode ?? mode;
    return (
        <PortraitCard entry={entry} compact={compact}>
            {editorMode === 'Play'
                ? <small>Return to editing to open a copy.</small>
                : <UseCopy entry={entry} actions={actions} locked={false} />}
            <LibraryGift item={entry.world.objects[0]} />
            <button onClick={() => void actions.save(entry)}>Keep as version</button>
        </PortraitCard>
    );
}

interface WorkingDraftState {
    readonly result: WorkingDraftList | undefined;
    readonly retry: () => void;
}

interface LoadedDrafts {
    readonly attempt: number;
    readonly studio: Studio;
    readonly versions: LibraryVersion[];
    readonly worlds: readonly FjordWorld[];
    readonly result: WorkingDraftList;
}

export function useWorkingDrafts(studio: Studio, versions: LibraryVersion[], ready: boolean): WorkingDraftState {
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
                setLoaded({ attempt, studio, worlds, versions, result });
            }
        });
        return () => {
            current = false;
        };
    }, [studio, versions, worlds, active, attempt]);
    // Reopening Home after trying a copy refreshes the same cards without dropping focus or expansion.
    const current = active && loaded?.attempt === attempt && loaded.studio === studio &&
        loaded.worlds === worlds && loaded.versions === versions;
    return { result: current ? loaded.result : undefined, retry: () => retry(attempt + 1) };
}

interface WorkingDraftProps {
    readonly result: WorkingDraftList;
    readonly actions: LibraryActions;
    readonly retry: () => void;
}

export function WorkingDrafts({ result, actions, retry }: WorkingDraftProps) {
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
