import {
    useId,
    useRef,
    useState,
    type CompositionEvent,
    type FormEvent
} from 'react';

import { beaconWarmup, matchesBeaconWord, normalizeBeaconInput, type BeaconWord } from '../beacon-course.ts';
import type { BeaconCourse } from '../public-description.ts';
import type { BeaconLanguage } from './beacon-catalogue.ts';
import './beacon-input.css';

interface BeaconWarmupProps {
    readonly language: BeaconLanguage;
    readonly course: BeaconCourse;
}

interface NorwegianKeysProps {
    readonly disabled: boolean;
    readonly insert: (key: string) => void;
}

interface BeaconGuide {
    readonly guide: string;
    readonly matched: number;
}

interface BeaconInputProps extends BeaconWarmupProps {
    readonly word: BeaconWord | null;
    readonly preview: BeaconWord | null;
    readonly disabled: boolean;
    readonly onWord: (text: string) => void;
}

const labels = {
    en: {
        type: 'Type the word',
        next: 'Next',
        correct: 'Check your spelling',
        warmup: 'Warm-up',
        practice: 'Try this word as often as you like. No timer or points.',
        completed: 'Completed'
    },
    nb: {
        type: 'Skriv ordet',
        next: 'Neste',
        correct: 'Sjekk stavemåten',
        warmup: 'Oppvarming',
        practice: 'Prøv ordet så mange ganger du vil. Ingen tidtaking eller poeng.',
        completed: 'Fullført'
    },
    ja: {
        type: '単語を入力',
        next: '次',
        correct: '入力を確認してください',
        warmup: '練習',
        practice: '何度でも練習できます。時間制限はなく、得点にはなりません。',
        completed: '入力回数'
    }
};

export function BeaconWarmup({ language, course }: BeaconWarmupProps) {
    const [count, setCount] = useState(0);
    const sample = beaconWarmup[course];
    const text = labels[language];
    return (
        <section lang={language} className="beacon-warmup">
            <h2>{text.warmup}</h2>
            <p>{text.practice}</p>
            <BeaconInput
                key={course}
                language={language}
                course={course}
                word={sample}
                preview={sample}
                disabled={false}
                onWord={() => setCount((value) => value + 1)}
            />
            <p aria-live="polite">{text.completed} · {count.toLocaleString(language)}</p>
        </section>
    );
}

export function BeaconInput(props: BeaconInputProps) {
    const { language, course, disabled, word, preview } = props;
    const text = labels[language];
    const { draft, field, start, finish, edit, insert } = useBeaconDraft(props);
    const typed = normalizeBeaconInput(course, draft);
    const { guide, matched } = word ? computeGuide(word, typed) : { guide: '', matched: 0 };
    const mismatch = matched < typed.length;
    const prompt = useId();
    const japanese = course === 'ja-kana' || course === 'ja-romaji';
    const targetLanguage = japanese ? 'ja' : course;
    return (
        <div className="beacon-input" lang={language}>
            <div id={prompt} lang={targetLanguage} aria-live="polite" aria-atomic="true">
                {japanese && word && <div>{word.display} · {word.reading}</div>}
                <span className="beacon-spelling">{word?.target}</span>
            </div>
            <div aria-hidden="true" className="beacon-guide" data-testid={word ? 'beacon-target' : undefined}>
                <span>{guide.slice(0, matched)}</span>
                {guide.slice(matched)}
            </div>
            <label>
                {text.type}
                <input
                    ref={field}
                    lang={targetLanguage}
                    aria-describedby={prompt}
                    aria-invalid={mismatch}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    disabled={disabled}
                    maxLength={64}
                    onPaste={(event) => event.preventDefault()}
                    onDrop={(event) => event.preventDefault()}
                    onCompositionStart={start}
                    onCompositionEnd={finish}
                    onInput={edit}
                />
            </label>
            {course === 'nb' && <NorwegianKeys disabled={disabled || !word} insert={insert} />}
            <div className="beacon-hint">
                {mismatch ? <strong>↶ {text.correct}</strong> : preview && (
                    <>
                        {text.next} · <span lang={targetLanguage}>{preview.target}</span>
                    </>
                )}
            </div>
        </div>
    );
}

function NorwegianKeys({ disabled, insert }: NorwegianKeysProps) {
    return (
        <div className="beacon-keys" lang="nb">
            {['Æ', 'Ø', 'Å'].map((key) => (
                <button
                    type="button"
                    key={key}
                    disabled={disabled}
                    onClick={() => insert(key)}
                >
                    {key}
                </button>
            ))}
        </div>
    );
}

function useBeaconDraft({ course, word, disabled, onWord }: BeaconInputProps) {
    const field = useRef<HTMLInputElement>(null);
    const composing = useRef(false);
    const [draft, setDraft] = useState('');

    function commit(input: HTMLInputElement) {
        const text = input.value.length > input.maxLength ? draft : input.value.trim();
        const complete = word && matchesBeaconWord(course, word, text);
        const remaining = complete ? '' : text;
        if (remaining !== input.value) {
            input.value = remaining;
        }
        setDraft(remaining);
        if (complete) {
            onWord(text);
        }
    }

    function edit({ nativeEvent, currentTarget }: FormEvent<HTMLInputElement>) {
        if (composing.current) {
            return;
        }
        if (disabled || !word || !isKeyboardEdit(nativeEvent)) {
            currentTarget.value = draft;
            return;
        }
        commit(currentTarget);
    }

    function finish({ currentTarget, data }: CompositionEvent<HTMLInputElement>) {
        const accept = composing.current && data && !disabled;
        composing.current = false;
        if (accept) {
            commit(currentTarget);
        }
        else {
            currentTarget.value = draft;
        }
    }

    function insert(key: string) {
        const input = field.current;
        if (input && !disabled && !composing.current) {
            input.focus();
            input.setRangeText(key.toLowerCase(), input.selectionStart ?? 0, input.selectionEnd ?? 0, 'end');
            commit(input);
        }
    }

    function start() {
        composing.current = !disabled && word !== null;
    }

    return { field, draft, edit, start, finish, insert };
}

function isKeyboardEdit(event: Event): boolean {
    if (!(event instanceof InputEvent) || event.isComposing) {
        return false;
    }
    return event.inputType.startsWith('delete') || (event.inputType === 'insertText' && !!event.data);
}

function computeGuide(word: BeaconWord, typed: string): BeaconGuide {
    for (let matched = typed.length; matched > 0; matched--) {
        const guide = word.accepted.find((spelling) => spelling.startsWith(typed.slice(0, matched)));
        if (guide) {
            return { guide, matched };
        }
    }
    return { guide: word.target, matched: 0 };
}
