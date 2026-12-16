import {
    Box,
    Boxes,
    Pencil,
    Play,
    Redo2,
    Undo2
} from 'lucide-react';
import { useRef } from 'react';

import { FieldGuide } from '../../drawing/guide/field-guide.tsx';
import type { useChallenge } from '../../drawing/guide/use-challenge.ts';
import { LibraryMenu } from '../../library/library-menu.tsx';
import { QuickMessages } from '../../multiplayer/quick-messages.tsx';
import type { Studio } from '../../world/studio.ts';
import type { SoundBank } from '../sound-bank.ts';

function History({ studio }: { studio: Studio; }) {
    const { pending } = studio.snapshot();
    return (
        <div className="row history">
            <button
                disabled={!studio.canUndo || !!pending}
                aria-label="Undo"
                onClick={() => studio.history(false)}
            >
                <Undo2 />
            </button>
            <button
                disabled={!studio.canRedo || !!pending}
                aria-label="Redo"
                onClick={() => studio.history(true)}
            >
                <Redo2 />
            </button>
        </div>
    );
}

interface StudioHeaderProps {
    readonly resume: boolean;
    readonly home: () => void;
    readonly studio: Studio;
    readonly audio: SoundBank;
    readonly challengeState: ReturnType<typeof useChallenge>;
}
export function StudioHeader({ studio, audio, challengeState, home, resume }: StudioHeaderProps) {
    const menu = useRef<HTMLDialogElement>(null);
    const room = studio.room;
    const { mode, status, pending, draftSaving } = studio.snapshot();
    return (
        <header onSubmitCapture={() => audio.unlock()}>
            <div className="studio-bar">
                <LibraryMenu home={home} studio={studio} menu={menu} />
                <History studio={studio} />
                {room
                    ? (
                        <button className="save" onClick={() => menu.current?.showModal()}>
                            {room.offline ? 'Offline' : room.edits.waitingForOwner
                                ? 'Awaiting owner'
                                : room.reviews.pending.length
                                ? 'Review ' + room.reviews.pending.length
                                : (room.host ? 'Host' : 'Guest') + ' · ' + room.head.revision}
                        </button>
                    )
                    : (
                        <button className="save" disabled={status !== 'Retry'} onClick={() => void studio.files.save()}>
                            {(draftSaving || studio.savingPlacement) && status === 'Saved' ? 'Saving' : status}
                        </button>
                    )}
                <button
                    className="primary"
                    disabled={!!pending || room && (!room.host || room.offline || room.edits.saving)}
                    onClick={() => {
                        audio.unlock();
                        studio.mode('Play');
                    }}
                >
                    <Play fill="currentColor" />
                    {room && !room.host ? 'Host starts' : resume ? 'Resume play' : 'Enter world'}
                </button>
            </div>
            <nav>
                <button aria-pressed={mode === 'Draw'} onClick={() => studio.mode('Draw')}>
                    <Pencil />Draw
                </button>
                <button aria-pressed={mode === 'Create'} onClick={() => studio.mode('Create')}>
                    <Boxes />Create
                </button>
                <button aria-pressed={mode === 'Build'} onClick={() => studio.mode('Build')}>
                    <Box />Build
                </button>
                <FieldGuide studio={studio} challengeState={challengeState} />
                {room && !room.offline && <QuickMessages room={room} drawing={mode === 'Draw'} />}
            </nav>
        </header>
    );
}
