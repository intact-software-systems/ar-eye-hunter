import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { SoundBank } from '../../../../apps/fjordfall/src/controls/sound-bank.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { HostPermissions } from '../../../../apps/fjordfall/src/multiplayer/host-permissions.ts';
import { showStage } from '../../../../apps/fjordfall/src/multiplayer/show-stage.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

afterEach(() => vi.unstubAllGlobals());

function open() {
    class Note {
        frequency = { value: 0 };
        startTime = NaN;
        stopTime = NaN;
        start(at: number) {
            this.startTime = at;
        }
        stop(at = 0) {
            this.stopTime = at;
        }
        connect() {
            return { connect() {} };
        }
    }
    const notes: Note[] = [];
    const volume: number[] = [];
    class Context {
        currentTime = 0;
        state = 'running';
        async resume() {}
        async close() {}
        createOscillator() {
            const voice = new Note();
            notes.push(voice);
            return voice;
        }
        createGain() {
            return {
                gain: {
                    setValueAtTime: (gain: number) => {
                        volume.push(gain);
                    },
                    exponentialRampToValueAtTime: vi.fn()
                }
            };
        }
    }
    vi.stubGlobal('window', { AudioContext: Context });
    vi.stubGlobal('AudioContext', Context);
    return { audio: new SoundBank(), notes, volume };
}

it('leaves room for authored sounds and honours both quiet settings during an underwater echo', () => {
    const { audio, notes, volume } = open();
    audio.unlock();
    const echo = () => audio.echo([196, 392, 196]);
    echo();
    echo();
    expect(notes.map((note) => note.frequency.value)).toEqual([196, 392, 196]);
    expect(volume).toEqual([.036, .018, expect.closeTo(.012, 6)]);
    audio.configure({ muted: false, cues: false });
    echo();
    audio.play('Bell');
    expect(notes).toHaveLength(4);
    audio.configure({ muted: true, cues: true });
    echo();
    expect(notes).toHaveLength(4);
    audio.dispose();
});

it('plays brief quiet feedback and keeps authored sound levels independent', () => {
    const { audio, notes, volume } = open();
    audio.unlock();
    audio.cue('Create');
    expect(notes.length).toBeGreaterThan(0);
    for (const note of notes) {
        expect(note.stopTime).toBeLessThan(.4);
    }
    for (const gain of volume) {
        expect(gain).toBeLessThan(.08);
    }
    audio.configure({ muted: false, cues: false });
    audio.cue('Release');
    audio.play('Bell');
    expect(notes.at(-1)?.frequency.value).toBe(988);
    expect(volume.at(-1)).toBe(.15);
    audio.configure({ muted: true, cues: true });
    expect(notes.at(-1)?.stopTime).toBe(0);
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
        expect(horn.stopTime).toBeCloseTo(.70);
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

it('plays the three notes on successive beats and respects game-only sound and mute', () => {
    const { audio, notes } = open();
    audio.unlock();
    audio.configure({ muted: false, cues: false });
    audio.play('Song GEC');
    expect(notes.map((note) => note.frequency.value)).toEqual([392, 330, 262]);
    expect(notes.map((note) => note.startTime)).toEqual([0, .24, .48]);
    audio.configure({ muted: true, cues: false });
    audio.play('Song AAA');
    expect(notes).toHaveLength(3);
    audio.dispose();
});

it('reports a rejected resume and allows a later audition to recover', async () => {
    const { audio, notes } = open();
    const Working = window.AudioContext;
    class Blocked extends Working {
        async resume() {
            throw new Error('Audio suspended');
        }
    }
    vi.stubGlobal('AudioContext', Blocked);
    expect(await audio.audition(['A'])).toBe(false);
    vi.stubGlobal('AudioContext', Working);
    expect(await audio.audition(['C'])).toBe(true);
    expect(notes.at(-1)?.frequency.value).toBe(262);
    audio.dispose();
});

it('never starts an audition that was dismissed while audio resumed', async () => {
    const { audio, notes } = open();
    const pending = audio.audition(['C', 'E', 'A']);
    audio.stopPreview();
    expect(await pending).toBe(false);
    expect(notes).toHaveLength(0);
    audio.dispose();
});

it('plays both stage performers when two players interact together', () => {
    const drawing = createObject({ ...createWorld('show'), sketch: createTrout() }, 'fish', { x: 0, z: 0 });
    const play = new SoloPlay(showStage(drawing, drawing));
    const access = new HostPermissions('host', 2, () => 'visitor', 'Play together');
    play.access = access;
    access.admit('guest', false);
    const input = { ...idleInput, interact: true };
    const frames = play.advanceRoom(1 / 60, new Map([['host', input], ['guest', input]]));
    for (const frame of frames.values()) {
        const { audio, notes } = open();
        audio.unlock();
        for (const sound of frame.sounds) {
            audio.play(sound);
        }
        expect(notes.map((note) => note.frequency.value).sort((a, b) => a - b)).toEqual([262, 330, 392, 660]);
        audio.dispose();
    }
});

it('skips a whole tune when fewer than three voices are available', () => {
    const { audio, notes } = open();
    audio.unlock();
    audio.play('Song ECA');
    audio.play('Song DGG');
    expect(notes.map((note) => note.frequency.value)).toEqual([330, 262, 440]);
    audio.dispose();
});
