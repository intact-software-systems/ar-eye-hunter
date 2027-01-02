import { useEffect, useRef, useState } from 'react';

import { isStandalone } from '@shared-web/browser/app-install/app-install-prompt.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

import { friendReport } from './friend.ts';
import { nightReport } from './night.ts';
import './drawer.css';

function deviceReport() {
    const worker = navigator.serviceWorker;
    const permission = 'Notification' in window ? Notification.permission : 'unavailable';
    return [
        isStandalone() ? 'Standalone app' : 'Browser tab',
        'Service worker · ' + (worker ? worker.controller?.state ?? 'not controlling this page' : 'unavailable'),
        'Push API · ' + (worker && 'PushManager' in window ? 'supported' : 'unavailable'),
        'Notification permission · ' + permission
    ];
}

function preview() {
    const now = performance.now();
    return [
        ...deviceReport(),
        '',
        ...nightReport(now),
        '',
        ...friendReport(now)
    ].join('\n');
}

export function Diagnostics() {
    const dialog = useRef<HTMLDialogElement>(null);
    const [report, setReport] = useState('');
    const [result, setResult] = useState('');
    const open = !!report;
    useEffect(() => {
        if (open) {
            return startRepeating({
                timers: createDefaultTimers(),
                firstRun: 'after-interval',
                intervalMs: 1000,
                run: () => setReport(preview())
            });
        }
    }, [open]);

    function show() {
        setResult('');
        setReport(preview());
        dialog.current?.showModal();
    }

    async function copy() {
        try {
            await navigator.clipboard.writeText(report);
            setResult('Copied the displayed snapshot.');
        }
        catch {
            setResult('Clipboard unavailable. Select the report to copy it manually.');
        }
    }

    return (
        <>
            <button className="field-tools" aria-label="Rallar diagnostics" onClick={show}>Diagnostics</button>
            <dialog ref={dialog} className="field-drawer" aria-labelledby="field-title" onClose={() => setReport('')}>
                <h2 id="field-title">Rallar diagnostics</h2>
                <p>Field build · Live preview</p>
                <pre tabIndex={0} aria-label="Diagnostics preview">{report}</pre>
                <p>Only the text above is copied. Nothing is sent automatically.</p>
                <div>
                    <button className="primary" onClick={copy}>Copy diagnostics</button>
                    <button onClick={() => dialog.current?.close()}>Close</button>
                </div>
                <p role="status">{result}</p>
            </dialog>
        </>
    );
}
