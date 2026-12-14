import { afterEach, expect, it, vi } from 'vitest';
import { SoundBank } from '../../../../apps/fjordfall/src/controls/sound-bank.ts';

afterEach(() => vi.unstubAllGlobals());

function open() {
    const notes: { frequency: { value: number; }; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; }[] = [];
    const volume = vi.fn();
    class Context {
        currentTime = 0;
        state = 'running';
        async resume() {}
        async close() {}
        createOscillator() {
            const voice = { frequency: { value: 0 }, start: vi.fn(), stop: vi.fn(), connect: () => ({ connect: vi.fn() }) };
            notes.push(voice);
            return voice;
        }
        createGain() {
            return { gain: { setValueAtTime: volume, exponentialRampToValueAtTime: vi.fn() } };
        }
    }
    vi.stubGlobal('window', { AudioContext: Context });
    vi.stubGlobal('AudioContext', Context);
    return { audio: new SoundBank(), notes, volume };
}

it('plays brief quiet feedback and keeps authored sound levels independent', () => {
    const { audio, notes, volume } = open();
    audio.unlock();
    audio.cue('Create');
    expect(notes.length).toBeGreaterThan(0);
    for (const note of notes) {
        expect(note.stop.mock.calls[0][0]).toBeLessThan(.4);
    }
    for (const [gain] of volume.mock.calls) {
        expect(gain).toBeLessThan(.08);
    }
    audio.configure({ muted: false, cues: false });
    audio.cue('Release');
    audio.play('Bell');
    expect(notes.at(-1)?.frequency.value).toBe(988);
    expect(volume.mock.lastCall?.[0]).toBe(.15);
    audio.configure({ muted: true, cues: true });
    expect(notes.at(-1)?.stop).toHaveBeenCalledTimes(2);
    const count = notes.length;
    audio.cue('Release');
    audio.play('Horn');
    expect(notes.length).toBe(count);
    audio.dispose();
});

it('keeps all five authored voices available during a release and never cancels them when cues are disabled', () => {
    const { audio, notes } = open();
    audio.unlock();
    audio.cue('Release');
    for (let i = 0; i < 6; i++) {
        audio.play('Horn');
    }
    const horns = notes.filter((note) => note.frequency.value === 196);
    expect(horns.length).toBe(5);
    audio.configure({ muted: false, cues: false });
    for (const horn of horns) {
        expect(horn.stop).toHaveBeenCalledTimes(1);
    }
    const count = notes.length;
    audio.cue('Create');
    expect(notes.length).toBe(count);
    audio.dispose();
});

it('recovers on a later gesture after an audio device rejects startup', () => {
    const { audio, notes } = open();
    const working = window.AudioContext;
    const blocked = class {
        constructor() {
            throw new Error('No audio device');
        }
    };
    vi.stubGlobal('AudioContext', blocked);
    audio.unlock();
    audio.play('Chime');
    expect(notes).toHaveLength(0);
    vi.stubGlobal('AudioContext', working);
    audio.unlock();
    audio.play('Chime');
    expect(notes).toHaveLength(1);
    audio.dispose();
});
