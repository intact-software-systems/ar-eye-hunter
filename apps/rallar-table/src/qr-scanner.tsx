import { useEffect, useEffectEvent, useRef, useState } from 'react';

import { captureBrowserLocalMediaSource } from '@shared-web/browser/media/browser-local-media-source-support.ts';
import { sleepWithAbortReason } from '@shared/resilience/timing/sleep-with-abort-reason.ts';

import './qr-scanner.css';

interface ScannerProps {
    readonly onLink: (link: string) => boolean;
    readonly cancel: () => void;
    readonly paste: () => void;
}

interface Camera {
    readonly video: HTMLVideoElement;
    readonly signal: AbortSignal;
    readonly scan: (text: string) => boolean;
    readonly stopped: () => void;
}

interface BarcodeReader {
    detect(frame: HTMLVideoElement): Promise<readonly { readonly rawValue: string; }[]>;
}

export function QrScanner({ onLink, cancel, paste }: ScannerProps) {
    const video = useRef<HTMLVideoElement>(null);
    const [attempt, setAttempt] = useState(0);
    const [message, setMessage] = useState('');
    const [error, setError] = useState('');
    const accept = useEffectEvent(onLink);

    useEffect(() => {
        setError('');
        setMessage('Point your camera at the QR code on your friend’s table.');
        return startCamera(video.current!, (text) => {
            if (accept(text)) {
                return true;
            }
            setMessage('Try a different QR code. Use an invitation from this Rallar Table site.');
            return false;
        }, setError);
    }, [attempt]);

    return (
        <main className="page qr-scanner">
            <h1>Scan QR code</h1>
            <p role="status">{error ? '' : message}</p>
            <video ref={video} muted playsInline hidden={!!error} aria-label="Camera preview" />
            {error && <p role="alert">{error} Use your phone’s camera app or paste the table link.</p>}
            <div>
                {error && <button onClick={() => setAttempt(attempt + 1)}>Try again</button>}
                <button onClick={paste}>Paste link</button>
                <button onClick={cancel}>Cancel</button>
            </div>
        </main>
    );
}

function startCamera(video: HTMLVideoElement, scan: ScannerProps['onLink'], fail: (message: string) => void) {
    const controller = new AbortController();
    const { signal } = controller;
    function stop(message: string) {
        if (!signal.aborted) {
            controller.abort();
            fail(message);
        }
    }
    function pause() {
        stop('Camera paused.');
    }
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            pause();
        }
    }, { signal });
    const stopped = () => stop('The camera stopped.');
    video.addEventListener('error', stopped, { signal });
    window.addEventListener('pagehide', pause, { signal });
    if (document.hidden) {
        pause();
    }
    else {
        void scanCamera({ video, signal, scan, stopped }).then(() => controller.abort(), () => {
            stop('Could not use the camera. Check camera permissions.');
        });
    }
    return () => controller.abort();
}

async function scanCamera({ video, signal, scan, stopped }: Camera) {
    const stream = await captureBrowserLocalMediaSource('camera', { video: { facingMode: { ideal: 'environment' } } });
    const release = () => {
        for (const track of stream.getTracks()) {
            track.stop();
        }
        if (video.srcObject === stream) {
            video.srcObject = null;
        }
    };
    if (signal.aborted) {
        release();
        return;
    }
    signal.addEventListener('abort', release, { once: true });
    for (const track of stream.getTracks()) {
        track.addEventListener('ended', stopped, { signal });
    }
    video.srcObject = stream;
    await video.play();
    const decode = createFrameDecoder();
    while (!signal.aborted) {
        const code = await decode(video);
        if (signal.aborted || code && scan(code)) {
            return;
        }
        await sleepWithAbortReason(180, signal, () => signal.reason);
    }
}

function createFrameDecoder() {
    const { BarcodeDetector }: typeof window & {
        BarcodeDetector?: new(options: { formats: string[]; }) => BarcodeReader;
    } = window;
    let native: BarcodeReader | undefined;
    const canvas = document.createElement('canvas');
    let tryNative = !!BarcodeDetector;
    return async (video: HTMLVideoElement) => {
        if (tryNative && BarcodeDetector) {
            try {
                native ??= new BarcodeDetector({ formats: ['qr_code'] });
                return (await native.detect(video))[0]?.rawValue;
            }
            catch {
                tryNative = false;
            }
        }
        const { default: jsQR } = await import('jsqr');
        const scale = Math.min(1, 800 / Math.max(video.videoWidth, video.videoHeight));
        const width = canvas.width = Math.round(video.videoWidth * scale);
        const height = canvas.height = Math.round(video.videoHeight * scale);
        const context = canvas.getContext('2d', { willReadFrequently: true })!;
        context.drawImage(video, 0, 0, width, height);
        return jsQR(context.getImageData(0, 0, width, height).data, width, height)?.data;
    };
}
