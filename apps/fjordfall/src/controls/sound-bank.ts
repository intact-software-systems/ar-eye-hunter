import type { sounds } from '../rules/object-rule.ts';

export interface SoundSettings {
    readonly muted: boolean;
    readonly cues: boolean;
}
export function readSoundSettings(value: unknown): SoundSettings {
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
    private settings: SoundSettings = readSoundSettings(undefined);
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
    unlock() {
        if (!window.AudioContext || this.muted || this.context?.state === 'running') {
            return;
        }
        try {
            const context = this.context ??= new AudioContext();
            void context.resume().catch(() => {
                if (this.context === context) {
                    this.dispose();
                }
            });
        }
        catch {
            // The browser may refuse an audio device. Keep the game usable and retry on the next gesture.
            this.dispose();
        }
    }
    cue(action: keyof typeof feedback) {
        if (!this.settings.cues || this.voices.size + feedback[action].length > 5) {
            return;
        }
        this.stopCues();
        for (const [index, frequency] of feedback[action].entries()) {
            this.note(this.cues, { frequency, delay: index * .065, volume: .038, duration: .15, type: 'sine' });
        }
    }
    play(sound: typeof sounds[number]) {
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
        this.stopCues();
        for (const voice of this.voices) {
            voice.stop();
        }
        this.voices.clear();
    }
    dispose() {
        this.stop();
        void this.context?.close().catch(() => {});
        this.context = undefined;
    }
}
