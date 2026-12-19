import type { sounds } from '../rules/rule-actions.ts';
import {
    frequency,
    scoreOf,
    type Pitch
} from '../rules/tunes.ts';

export interface SoundSettings {
    readonly muted: boolean;
    readonly cues: boolean;
}
export function decodeSoundSettings(value: unknown): SoundSettings {
    if (
        value && typeof value === 'object' && 'muted' in value && typeof value.muted === 'boolean' && 'cues' in value &&
        typeof value.cues === 'boolean'
    ) {
        return { muted: value.muted, cues: value.cues };
    }
    return { muted: false, cues: true };
}

const feedback = {
    Draw: [440],
    Create: [523, 784],
    Build: [587, 440],
    Release: [392, 659, 880]
};

export class SoundBank {
    private context: AudioContext | undefined;
    private readonly voices = new Set<OscillatorNode>();
    private readonly cues = new Set<OscillatorNode>();
    private readonly preview = new Set<OscillatorNode>();
    private settings: SoundSettings = decodeSoundSettings(undefined);
    get muted() {
        return this.settings.muted;
    }
    configure(settings: SoundSettings) {
        this.settings = settings;
        if (settings.muted) {
            this.stop();
        }
        else if (!settings.cues) {
            this.stopCues();
        }
    }
    private starting?: Promise<boolean>;
    unlock() {
        if (!window.AudioContext || this.muted) {
            return false;
        }
        if (this.starting) {
            return this.starting;
        }
        if (this.context?.state === 'running') {
            return true;
        }
        try {
            const context = this.context ??= new AudioContext();
            this.starting = context.resume().then(() => {
                if (this.context !== context) {
                    return false;
                }
                this.starting = undefined;
                return !this.muted;
            }).catch(() => {
                if (this.context === context) {
                    this.dispose();
                }
                return false;
            });
            return this.starting;
        }
        catch {
            this.dispose();
            return false;
        }
    }
    cue(action: keyof typeof feedback) {
        if (!this.settings.cues || this.voices.size + this.preview.size + feedback[action].length > 5) {
            return;
        }
        this.stopCues();
        for (const [index, frequency] of feedback[action].entries()) {
            this.note(this.cues, { frequency, delay: index * .065, volume: .038, duration: .15, type: 'sine' });
        }
    }
    play(sound: typeof sounds[number]) {
        this.stopPreview();
        if (sound !== 'Horn' && sound !== 'Chime' && sound !== 'Bell') {
            const score = scoreOf(sound);
            if (score && this.voices.size + score.length <= 5) {
                this.stopCues();
                this.melody(this.voices, score);
            }
            return;
        }
        if (this.voices.size + this.cues.size >= 5) {
            this.stopCues();
        }
        this.note(this.voices, {
            frequency: { Horn: 196, Chime: 660, Bell: 988 }[sound],
            delay: 0,
            volume: .15,
            duration: .65,
            type: sound === 'Horn' ? 'triangle' : 'sine'
        });
    }
    echo(frequencies: readonly number[]) {
        if (!this.settings.cues || this.muted || this.voices.size || this.cues.size || this.preview.size) {
            return;
        }
        frequencies.slice(0, 3).forEach((frequency, index) => {
            this.note(this.cues, {
                frequency,
                delay: index * .27,
                volume: .036 / (index + 1),
                duration: 1.2,
                type: 'sine'
            });
        });
    }
    private auditionId = 0;
    async audition(notes: readonly Pitch[]) {
        this.stopPreview();
        if (notes.length > 3 || this.muted || this.voices.size + notes.length > 5) {
            return false;
        }
        const id = this.auditionId;
        if (!await this.unlock() || !this.context || this.muted || id !== this.auditionId) {
            return false;
        }
        this.stopCues();
        this.melody(this.preview, notes);
        return true;
    }
    private melody(group: Set<OscillatorNode>, notes: readonly Pitch[]) {
        for (const [index, pitch] of notes.entries()) {
            this.note(group, {
                frequency: frequency[pitch],
                delay: index * .24,
                volume: .11,
                duration: .35,
                type: 'sine'
            });
        }
    }
    stopPreview() {
        this.auditionId++;
        for (const note of this.preview) {
            note.stop();
        }
        this.preview.clear();
    }
    private note(
        group: Set<OscillatorNode>,
        { frequency, delay, volume, duration, type }: {
            frequency: number;
            delay: number;
            volume: number;
            duration: number;
            type: 'sine' | 'triangle';
        }
    ) {
        const context = this.context;
        if (!context || this.muted || this.voices.size >= 5) {
            return;
        }
        const start = context.currentTime + delay;
        const oscillator = context.createOscillator();
        group.add(oscillator);
        oscillator.type = type;
        oscillator.frequency.value = frequency;
        const gain = context.createGain();
        gain.gain.setValueAtTime(volume, start);
        gain.gain.exponentialRampToValueAtTime(.001, start + duration);
        oscillator.connect(gain).connect(context.destination);
        oscillator.onended = () => {
            group.delete(oscillator);
            oscillator.disconnect();
            gain.disconnect();
        };
        oscillator.start(start);
        oscillator.stop(start + duration + .05);
    }
    private stopCues() {
        for (const cue of this.cues) {
            cue.stop();
        }
        this.cues.clear();
    }
    stop() {
        this.stopPreview();
        this.stopCues();
        for (const voice of this.voices) {
            voice.stop();
        }
        this.voices.clear();
    }
    dispose() {
        this.stop();
        void this.context?.close().catch(() => {});
        this.starting = undefined;
        this.context = undefined;
    }
}
