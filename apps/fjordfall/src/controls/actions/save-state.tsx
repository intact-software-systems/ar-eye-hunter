import type { Studio } from '../../world/studio.ts';

export function resolveSaveStatus(studio: Studio) {
    const { status, mode, draftSaveFailed, draftNotice } = studio.snapshot();
    if (status === 'Saved' && (draftSaveFailed || mode === 'Create' && draftNotice)) {
        return 'Check draft';
    }
    return studio.savingWorld ? 'Saving' : status;
}

export function SaveState({ studio, showWorlds }: { studio: Studio; showWorlds: () => void; }) {
    const room = studio.room;
    if (room) {
        return (
            <button className="save" onClick={showWorlds}>
                {room.offline ? 'Offline' : room.edits.waitingForOwner
                    ? 'In review'
                    : room.reviews.pending.length
                    ? 'Review ' + room.reviews.pending.length
                    : (room.host ? 'Host' : 'Guest') + ' · ' + room.head.revision}
            </button>
        );
    }
    const { pending, placement, mode, noticeKind, editing, status: worldStatus } = studio.snapshot();
    const status = resolveSaveStatus(studio);
    const creating = mode === 'Create';
    const failed = status === 'Retry' || status === 'Conflict' || status === 'Check draft';
    const preview = mode === 'Build' && pending && status === 'Saved';
    const canSaveVersion = creating && status === 'Saved';
    const label = preview ? 'Preview' : canSaveVersion && editing ? 'Editing' : status;
    const libraryHint = canSaveVersion ? 'Open My library to save a version' : undefined;
    let detail: string = label;
    if (studio.savingPlacement) {
        detail = pending && placement === 'move' ? 'Moving' : 'Saving copy';
    }
    else if (creating && worldStatus === 'Saved' && !failed && !editing) {
        detail = status === 'Saving' ? 'Saving draft' : 'Draft saved';
    }

    return (
        <div
            className="save"
            aria-live={noticeKind === 'saving-copy' ? 'off' : undefined}
            role={failed ? 'alert' : 'status'}
            data-saving={studio.savingWorld}
            data-preview={!!preview}
        >
            {status === 'Retry' && <span>Failed</span>}
            <button
                disabled={status !== 'Retry' && !canSaveVersion}
                title={libraryHint}
                aria-description={libraryHint}
                onClick={() => status === 'Retry' ? void studio.files.save() : showWorlds()}
                aria-label={label}
            >
                <span>{detail}</span>
            </button>
        </div>
    );
}
