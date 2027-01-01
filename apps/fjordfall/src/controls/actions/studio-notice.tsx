import {
    CircleAlert,
    CircleCheck,
    Hourglass,
    X
} from 'lucide-react';

import type { Studio } from '../../world/studio.ts';

interface StudioNoticeProps {
    readonly studio: Studio;
    readonly workshop: boolean;
}

interface WorkshopFeedbackProps {
    readonly studio: Studio;
    readonly children: React.ReactNode;
    readonly localAlert: boolean;
}

export function WorkshopFeedback({ studio, children, localAlert }: WorkshopFeedbackProps) {
    return (
        <>
            <div className="workshop-session" inert={studio.savingPlacement}>
                {children}
            </div>
            {!localAlert && <StudioNotice studio={studio} workshop />}
        </>
    );
}

export function StudioNotice({ studio, workshop }: StudioNoticeProps) {
    const { notice, noticeKind } = studio.snapshot();
    if (!notice) {
        return null;
    }
    const pending = noticeKind === 'saving-copy' || noticeKind === 'waiting';
    const accepted = noticeKind === 'success' || notice === studio.room?.edits.lastConfirmation;
    const Icon = pending ? Hourglass : accepted ? CircleCheck : CircleAlert;
    return (
        <div
            role={pending || accepted ? 'status' : 'alert'}
            className={workshop ? 'workshop-notice' : 'notice'}
            data-saving={pending}
        >
            <Icon aria-hidden="true" />
            <span>{notice}</span>
            {noticeKind !== 'saving-copy' && (
                <button aria-label="Dismiss notice" onClick={() => studio.message('')}>
                    <X />
                </button>
            )}
        </div>
    );
}
export function DraftNotice({ studio }: Pick<StudioNoticeProps, 'studio'>) {
    const view = studio.snapshot();
    return view.draftNotice
        ? (
            <div
                role="status"
                className="draft-warning"
                style={view.draftSaveFailed && view.mode === 'Create'
                    ? { top: '24%', bottom: 'auto' }
                    : undefined}
            >
                {view.draftNotice}
                {view.draftSaveFailed && !view.testing && view.status === 'Saved' && (
                    <button
                        disabled={view.draftSaving}
                        onClick={() => studio.retryWorkspace()}
                    >
                        Retry draft save
                    </button>
                )}
            </div>
        )
        : null;
}
