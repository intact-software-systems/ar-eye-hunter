import { LibraryGift } from '../../multiplayer/make-gift.tsx';
import { UseCopy } from '../placement/use-copy.tsx';
import type { WorkingDraft } from '../working-drafts.ts';
import { PortraitCard, type CardProps } from './portrait-card.tsx';

export function WorkingDraftCard({ entry, actions, compact }: CardProps & { readonly entry: WorkingDraft; }) {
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
