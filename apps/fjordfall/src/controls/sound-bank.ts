import type { sounds } from '../rules/object-rule.ts';

export class SoundBank {
    private context: AudioContext | undefined;
    private readonly voices = new Set<OscillatorNode>();
    muted = false;
    unlock() {
        if (!window.AudioContext || this.muted) {
            return;
        }
        this.context ??= new AudioContext();
        void this.context.resume().catch(() => {
            this.muted = true;
        });
    }
    play(sound: typeof sounds[number]) {
        const context = this.context;
        if (!context || this.muted || this.voices.size >= 5) {
            return;
        }
        const oscillator = context.createOscillator();
        this.voices.add(oscillator);
        oscillator.type = sound === 'Horn' ? 'triangle' : 'sine';
        oscillator.frequency.value = { Horn: 196, Chime: 660, Bell: 988 }[sound];
        const gain = context.createGain();
        gain.gain.setValueAtTime(0.15, context.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.65);
        oscillator.connect(gain).connect(context.destination);
        oscillator.onended = () => {
            this.voices.delete(oscillator);
            oscillator.disconnect();
            gain.disconnect();
        };
        oscillator.start();
        oscillator.stop(context.currentTime + 0.7);
    }
    stop() {
        for (const voice of this.voices) {
            voice.stop();
        }
        this.voices.clear();
    }
    dispose() {
        this.stop();
        void this.context?.close();
        this.context = undefined;
    }
}
