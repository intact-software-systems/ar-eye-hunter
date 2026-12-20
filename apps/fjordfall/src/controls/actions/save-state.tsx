import type { Studio } from '../../world/studio.ts';

export function SaveState({ studio, showWorlds }: { studio: Studio; showWorlds: () => void; }) {
    const room = studio.room;
    const { pending, status, draftSaving, draftSaveFailed, mode, draftNotice, noticeKind } = studio.snapshot();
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
    const creating = mode === 'Create';
    const checking = status === 'Saved' && (draftSaveFailed || creating && !!draftNotice);
    const saving = status === 'Saving' || status === 'Saved' && (draftSaving || studio.savingPlacement);
    const failed = status === 'Retry' || status === 'Conflict' || checking;
    const preview = mode === 'Build' && pending && !saving && !failed;
    const label = checking ? 'Check draft' : saving ? 'Saving' : preview ? 'Preview' : status;
    let detail: string = label;
    if (studio.savingPlacement) {
        detail = 'Saving copy';
    }
    else if (creating && status === 'Saved' && !checking) {
        detail = draftSaving ? 'Saving draft' : 'Draft saved';
    }

    return (
        <div
            className="save"
            aria-live={noticeKind === 'saving-copy' ? 'off' : undefined}
            role={failed ? 'alert' : 'status'}
            data-saving={saving}
            data-preview={!!preview}
        >
            {status === 'Retry' && <span>Failed</span>}
            <button
                disabled={status !== 'Retry' && (failed || saving || !creating || status !== 'Saved')}
                title={detail === 'Draft saved' ? 'Open My library to save a version' : undefined}
                aria-description={detail === 'Draft saved' ? 'Open My library to save a version' : undefined}
                onClick={() => status === 'Retry' ? void studio.files.save() : showWorlds()}
                aria-label={label}
            >
                <span>{detail}</span>
            </button>
        </div>
    );
}
