import {
    ArrowLeft,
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
import { ObjectCommands } from '../build/object-commands.tsx';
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
    const { mode, draft } = studio.snapshot();
    const workshop = mode === 'Create' && draft;
    const library = <LibraryMenu home={home} studio={studio} menu={menu} />;
    const play = <EnterWorld studio={studio} audio={audio} resume={resume} />;
    function tryDraft() {
        if (workshop) {
            audio.unlock();
            studio.tryObject(workshop, 'creation');
        }
    }

    return (
        <header onSubmitCapture={() => audio.unlock()}>
            <div className="studio-bar">
                {workshop
                    ? (
                        <>
                            <button aria-label="Draw" title="Back to drawing" onClick={() => studio.mode('Draw')}>
                                <ArrowLeft />Draw
                            </button>
                            <ObjectCommands studio={studio} item={workshop} />
                        </>
                    )
                    : library}
                <SaveState studio={studio} showWorlds={() => menu.current?.showModal()} />
                <History studio={studio} />
                {!workshop && play}
            </div>
            <nav>
                {workshop
                    ? (
                        <>
                            {library}
                            <button className="try-draft" onClick={tryDraft}>Try it</button>
                            {play}
                        </>
                    )
                    : (
                        <>
                            <button aria-pressed={mode === 'Draw'} onClick={() => studio.mode('Draw')}>
                                <Pencil />Draw
                            </button>
                            <button aria-pressed={mode === 'Create'} onClick={() => studio.mode('Create')}>
                                <Boxes />Create
                            </button>
                        </>
                    )}
                <button aria-pressed={mode === 'Build'} onClick={() => studio.mode('Build')}>
                    <Box />Build
                </button>
                <FieldGuide studio={studio} challengeState={challengeState} />
                {studio.room && !studio.room.offline && <QuickMessages room={studio.room} drawing={mode === 'Draw'} />}
            </nav>
        </header>
    );
}

function EnterWorld({ studio, audio, resume }: Pick<StudioHeaderProps, 'studio' | 'audio' | 'resume'>) {
    const room = studio.room;
    const { pending, mode } = studio.snapshot();
    const label = room && !room.host ? 'Host starts' : resume ? 'Resume play' : 'Enter world';
    return (
        <button
            className={mode === 'Create' ? 'enter-world' : 'primary'}
            aria-label={label}
            title={label}
            disabled={!!pending || room && (!room.host || room.offline || room.edits.saving)}
            onClick={() => {
                audio.unlock();
                studio.mode('Play');
            }}
        >
            <Play fill="currentColor" />
            <span>{label}</span>
        </button>
    );
}

function SaveState({ studio, showWorlds }: { studio: Studio; showWorlds: () => void; }) {
    const room = studio.room;
    const { status, draftSaving, mode, draftNotice } = studio.snapshot();
    if (room) {
        return (
            <button className="save" onClick={showWorlds}>
                {room.offline ? 'Offline' : room.edits.waitingForOwner
                    ? 'Awaiting owner'
                    : room.reviews.pending.length
                    ? 'Review ' + room.reviews.pending.length
                    : (room.host ? 'Host' : 'Guest') + ' · ' + room.head.revision}
            </button>
        );
    }
    const saving = (draftSaving || studio.savingPlacement) && status === 'Saved';
    const label = saving ? 'Saving' : status;
    return (
        <button
            className="save"
            disabled={status !== 'Retry'}
            onClick={() => void studio.files.save()}
            aria-label={draftNotice && mode === 'Create' ? 'Check draft' : label}
        >
            {mode !== 'Create' || status !== 'Saved'
                ? label
                : draftNotice
                ? 'Check draft'
                : saving
                ? 'Saving draft'
                : 'Draft saved'}
        </button>
    );
}
