import { Music } from 'lucide-react';
import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import { setAbility } from '../abilities/ability.ts';
import { colours } from '../drawing/palette.ts';
import { effectTargets } from '../materials/surface-editor.tsx';
import { type RuleFocus } from '../rules/rule-editor.tsx';
import { Thumbnail } from '../rules/target-picker.tsx';
import {
    pitches,
    scoreOf,
    song,
    type Pitch,
    type Score
} from '../rules/tunes.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import type { SoundBank } from './sound-bank.ts';
import './music-maker.css';

interface MusicProps extends RuleFocus {
    readonly audio: SoundBank;
}

function paintScore(item: WorldObject): Score {
    const inks = effectTargets(item).filter((target) => target.count);
    function pitch(index: number) {
        const ink = inks[index]?.ink ?? inks[0]?.ink ?? 1;
        return pitches[((ink - 1) % colours.length + index * 2) % pitches.length];
    }
    return [pitch(0), pitch(1), pitch(2)];
}

export function MusicMaker(props: MusicProps) {
    const [open, show] = useState(false);
    return (
        <>
            <button onClick={() => show(true)}>
                <Music />Make music
            </button>
            {open && <Composer {...props} close={() => show(false)} />}
        </>
    );
}

interface KeyboardProps {
    readonly score: Score;
    readonly beat: number;
    readonly select: (index: number) => void;
    readonly play: (pitch: Pitch) => void;
}

function Keyboard({ score, beat, select, play }: KeyboardProps) {
    return (
        <>
            <div className="music-beats">
                {score.map((pitch, index) => (
                    <button
                        key={index}
                        aria-label={'Beat ' + (index + 1)}
                        aria-description={'Note ' + pitch}
                        aria-pressed={index === beat}
                        onClick={() => select(index)}
                    >
                        <small>{index + 1}</small>
                        {pitch}
                    </button>
                ))}
            </div>
            <div className="music-keys">
                {pitches.map((pitch) => (
                    <button key={pitch} aria-label={'Note ' + pitch} onClick={() => play(pitch)}>{pitch}</button>
                ))}
            </div>
        </>
    );
}

function Composer({ studio, item, audio, close }: MusicProps & { readonly close: () => void; }) {
    const dialog = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => dialog.current?.showModal(), []);
    const { listen, reset, issue, report } = useAudition(audio);
    const [source] = useState(item);
    const [paint] = useState(() => paintScore(source));
    const current = source.abilities?.enabled.includes('Play sound') ? source.abilities.sound : undefined;
    const [score, write] = useState<Score>(() => scoreOf(current ?? '') ?? paint);
    const [beat, select] = useState(0);

    function dismiss() {
        dialog.current?.close();
        close();
    }
    function play(pitch: Pitch) {
        const next: [Pitch, Pitch, Pitch] = [...score];
        next[beat] = pitch;
        write(next);
        select((beat + 1) % 3);
        listen([pitch]);
    }
    function fromColours() {
        reset();
        select(0);
        write(paint);
    }
    function keep() {
        const enabled = setAbility(source, 'Play sound', true);
        const abilities = { ...enabled.abilities!, sound: song(score) };
        if (studio.snapshot().draft === source && studio.update({ ...enabled, abilities })) {
            dismiss();
        }
        else {
            report('Could not keep the tune. Close and try again.');
        }
    }
    return (
        <dialog ref={dialog} className="music-maker" aria-label="Make music" onCancel={dismiss}>
            <div className="row">
                <strong>Make music</strong>
                <button onClick={dismiss}>Cancel</button>
            </div>
            <TuneHeader source={source} score={score} />
            <Keyboard score={score} beat={beat} select={select} play={play} />
            <div className="row">
                <button onClick={fromColours}>From colours</button>
                <button disabled={audio.muted} onClick={() => listen(score)}>Listen</button>
            </div>
            {audio.muted && <small>Muted · You can still save your tune.</small>}
            {current && <small>Current sound · {current}</small>}
            {issue && <small role="alert">{issue}</small>}
            <button className="primary" disabled={current === song(score)} onClick={keep}>Keep tune</button>
        </dialog>
    );
}

function TuneHeader({ source, score }: { readonly source: WorldObject; readonly score: Score; }) {
    return (
        <>
            <div className="music-score">
                <Thumbnail item={source} />
                <div>
                    <strong>{source.name}</strong>
                    <div role="status">{score.join(' · ')}</div>
                </div>
            </div>
            <small>Pick a beat, then tap a note. Play your drawing with Interact.</small>
        </>
    );
}

function useAudition(audio: SoundBank) {
    const request = useRef(0);
    const [issue, report] = useState('');
    useEffect(() => () => {
        request.current++;
        audio.stopPreview();
    }, [audio]);
    function reset() {
        request.current++;
        audio.stopPreview();
        report('');
    }
    async function listen(notes: readonly Pitch[]) {
        const id = ++request.current;
        const available = audio.muted || await audio.audition(notes);
        if (id === request.current) {
            report(available ? '' : 'Audio unavailable. Try Listen again.');
        }
    }
    return { listen, reset, issue, report };
}
