import {
    Box,
    Boxes,
    Pencil,
    Play,
    Redo2,
    Undo2
} from 'lucide-react';
import { useRef, type MouseEvent } from 'react';

import { FieldGuide } from '../../drawing/guide/field-guide.tsx';
import type { useChallenge } from '../../drawing/guide/use-challenge.ts';
import { LibraryMenu } from '../../library/library-menu.tsx';
import { QuickMessages } from '../../multiplayer/quick-messages.tsx';
import type { Studio } from '../../world/studio.ts';
import { ObjectCommands } from '../build/object-commands.tsx';
import type { SoundBank } from '../sound-bank.ts';
import { HomeButton } from './home-button.tsx';
import { ResumePaper } from './resume-paper.tsx';
import { SaveState } from './save-state.tsx';
import { useCreationBack } from './use-creation-back.ts';

interface StudioHeaderProps {
    readonly resume: boolean;
    readonly home: () => void;
    readonly studio: Studio;
    readonly audio: SoundBank;
    readonly challengeState: ReturnType<typeof useChallenge>;
}

export function StudioHeader({ studio, audio, challengeState, home, resume }: StudioHeaderProps) {
    const menu = useRef<HTMLDialogElement>(null);
    const { mode, draft, pending, world } = studio.snapshot();
    const workshop = mode === 'Create' && draft;
    const back = useCreationBack(studio, home);
    const placing = mode === 'Build' && pending;
    const previous = !studio.room && mode !== 'Draw' &&
        <button className="creation-back" aria-label="Back one stage" onClick={back}>Back</button>;

    function tryDraft() {
        if (workshop) {
            audio.unlock();
            studio.tryObject(workshop, 'creation');
        }
    }

    return (
        <header onSubmitCapture={() => audio.unlock()}>
            <div className="studio-bar">
                <HomeButton studio={studio} home={home} />
                {(placing || workshop) && previous}
                <LibraryMenu home={home} studio={studio} menu={menu} />
                {placing
                    ? (
                        <div className="placement-world">
                            <strong>Place {placing.name}</strong>
                            <small>{world.name}</small>
                        </div>
                    )
                    : <History studio={studio} />}
                {workshop && <ObjectCommands studio={studio} item={workshop} />}
                <SaveState studio={studio} showWorlds={() => showWorlds(menu.current, studio)} />
                {!placing && <EnterWorld studio={studio} audio={audio} resume={resume} />}
            </div>
            <nav>
                {!placing && !workshop && previous}
                <button aria-pressed={mode === 'Draw'} onClick={() => studio.mode('Draw')}>
                    <Pencil />Draw
                </button>
                {!studio.room && !studio.snapshot().world.game && (mode === 'Build'
                    ? <button className="another-drawing" onClick={() => void studio.freshPaper()}>Draw another</button>
                    : mode === 'Draw'
                    ? <ResumePaper studio={studio} />
                    : null)}
                <button className="create-tab" aria-pressed={mode === 'Create'} onClick={() => studio.mode('Create')}>
                    <Boxes />
                    <span>Create 3D</span>
                </button>
                {mode === 'Draw' && !studio.room && !studio.snapshot().editing && <PaperActions studio={studio} />}
                <button aria-pressed={mode === 'Build'} onClick={() => studio.mode('Build')}>
                    <Box />Build
                </button>
                <FieldGuide studio={studio} challengeState={challengeState} />
                {workshop && <button className="try-draft" onClick={tryDraft}>Try it</button>}
                {studio.room && !studio.room.offline && <QuickMessages room={studio.room} drawing={mode === 'Draw'} />}
            </nav>
        </header>
    );
}

function showWorlds(dialog: HTMLDialogElement | null, studio: Studio) {
    dialog?.showModal();
    if (!studio.room) {
        const library = dialog?.querySelector<HTMLDetailsElement>('details.library');
        if (library) {
            library.open = true;
            library.querySelector('summary')?.focus();
            library.scrollIntoView({ block: 'start' });
        }
        return;
    }
    const review = dialog?.querySelector<HTMLElement>('[data-workshop-review]');
    review?.focus({ preventScroll: true });
    review?.scrollIntoView({ block: 'center' });
}

function PaperActions({ studio }: { studio: Studio; }) {
    function animateDrawing() {
        studio.create();
        const view = studio.snapshot();
        if (view.mode === 'Create' && view.draft && !view.editing && !view.outline) {
            studio.animateFromPaper = view.draft.id;
        }
    }
    return (
        <>
            <button className="paper-animate" onClick={animateDrawing}>Animate</button>
            <button className="paper-place" aria-label="Place drawing" onClick={() => studio.beginPlacement('new')}>
                Place
            </button>
        </>
    );
}

function History({ studio }: { readonly studio: Studio; }) {
    const { pending } = studio.snapshot();
    function step(event: MouseEvent<HTMLButtonElement>, redo: boolean) {
        const button = event.currentTarget;
        studio.history(redo);
        if (event.detail === 0) {
            requestAnimationFrame(() => {
                if (
                    button.disabled && (document.activeElement === button || document.activeElement === document.body)
                ) {
                    button.parentElement?.querySelector<HTMLButtonElement>('button:enabled')?.focus();
                }
            });
        }
    }

    return (
        <div
            className="row history"
            onKeyDown={(event) => {
                if (event.key === 'Enter' && event.repeat) {
                    event.preventDefault();
                }
            }}
        >
            <button
                disabled={!studio.canUndo || !!pending}
                aria-label="Undo"
                onClick={(event) => step(event, false)}
            >
                <Undo2 />
            </button>
            <button
                disabled={!studio.canRedo || !!pending}
                aria-label="Redo"
                onClick={(event) => step(event, true)}
            >
                <Redo2 />
            </button>
        </div>
    );
}

function EnterWorld({ studio, audio, resume }: Pick<StudioHeaderProps, 'studio' | 'audio' | 'resume'>) {
    const room = studio.room;
    const { pending, mode } = studio.snapshot();
    const [label, shortLabel, action = label] = room && !room.host
        ? ['Host starts', 'Host']
        : resume
        ? ['Resume play', 'Resume']
        : ['Enter world', 'Play', 'Play · Enter world'];
    return (
        <button
            className={mode === 'Build' && !pending ? 'enter-world primary' : 'enter-world'}
            aria-label={action}
            title={label}
            disabled={!!pending || room && (!room.host || room.offline || room.edits.saving)}
            onClick={() => {
                audio.unlock();
                const arrival = !resume && studio.arrival;
                studio.mode('Play', arrival ? { visit: arrival.id, action: 'Nearby' } : undefined);
            }}
        >
            <Play fill="currentColor" />
            <span className="full-label">{label}</span>
            <span className="short-label">{shortLabel}</span>
        </button>
    );
}
