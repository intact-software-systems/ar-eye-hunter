import { surpriseBoard } from './game-director.js';
import { challenges, resolveChallenge } from './challenges.js';
import { boardSize, fixedStep, simplifyStroke } from './drawing-world.js';
import { DrawingScene, paintStroke } from './drawing-scene.js';

import { captureMotion, packStroke, unpackStroke } from './multiplayer/workshop-round.js';

const board = document.querySelector('#board');
const canvas = document.querySelector('#drawing');
const ctx = canvas.getContext('2d');
const drop = document.querySelector('#drop');
const undo = document.querySelector('#undo');
const status = document.querySelector('#status');
const phase = document.querySelector('#phase');
const outcome = document.querySelector('#outcome');
const count = document.querySelector('#count');
const hint = document.querySelector('#hint');
const hintText = document.querySelector('#hint-text');
const styles = document.querySelectorAll('[data-style]');
const events = new AbortController();
const listen = { signal: events.signal };
const drafts = new Map();
const surprise = document.querySelector('#surprise');
const challengeSelect = document.querySelector('#challenge');
let challenge = challenges.harbor;
let strokes = [];
let style = 'paint';
let pointer = null;
let draft = [];
let simulation = null;
let lastFrame = 0;
let accumulated = 0;
let animation = 0;
let lost = false;

function start() {
    let scene;
    try {
        scene = new DrawingScene(document.querySelector('#scene'));
    } catch {
        status.textContent = 'This device could not start WebGL. Enable hardware acceleration or try another browser.';
        return;
    }

    let workshop;
    let onlineMode;
    let onlineEpoch;
    let inkSignature;
    let remoteMotion;
    let lastSent = 0;
    let lastPreview = 0;
    const peerPreviews = new Map();
    let waiting = false;
    let drawingProblem;
    const pendingInk = new Map();
    let activeStroke;
    const roomStatus = document.querySelector('#room-status');
    const startRoom = document.querySelector('#multiplayer');
    const leaveRoom = document.querySelector('#leave-room');
    const invite = document.querySelector('#invite');
    const invitation = new URLSearchParams(location.hash.slice(1));
    if (invitation.has('room')) startRoom.textContent = 'Join shared workshop';
    const localOnly = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    if (localOnly && import.meta.env.VITE_DROPWORKS_WIFI_ORIGIN) {
        const wifi = document.querySelector('#wifi-workshop');
        wifi.href = import.meta.env.VITE_DROPWORKS_WIFI_ORIGIN;
        wifi.hidden = false;
        if (!invitation.has('room')) roomStatus.textContent = 'Playing with other devices? Start the room on Wi-Fi.';
    }

    function renderBoard() {
        if (remoteMotion) scene.drawMotion(remoteMotion);
        else scene.draw(simulation);
    }

    function canDraw() {
        if (!workshop) return !simulation;
        const state = workshop.state;
        const action = workshop.pending?.kind;
        return !waiting && (!action || action === 'stroke' || action === 'undo') && state?.mode === 'drawing' &&
            state.players.includes(workshop.own) && !state.ready.includes(workshop.own);
    }

    function refresh(updateInk = true) {
        if (updateInk) scene.setStrokes(strokes);
        renderBoard();
        drop.disabled = !simulation && (!strokes.length || pointer !== null);
        undo.disabled = !!simulation || pointer !== null || !strokes.length;
        if (workshop) {
            const state = workshop.state;
            const editing = state?.mode === 'drawing';
            const ready = state?.ready.includes(workshop.own);
            drop.textContent = editing ? (ready ? 'Keep drawing' : 'Ready to drop') : (workshop.isHost ? 'Edit & retry' : 'Waiting for host');
            drop.disabled = waiting || !state?.players.includes(workshop.own) || !!workshop.pending || pointer !== null || (editing ? !ready && !strokes.length : !workshop.isHost);
            undo.disabled = !canDraw() || !!workshop.pending || pointer !== null || !state?.strokes.some(stroke => stroke.owner === workshop.principalId);
        }
        canvas.setAttribute('aria-busy', String(!!workshop?.pending));
        canvas.setAttribute('aria-disabled', String(!canDraw()));
        count.textContent = strokes.length + (strokes.length === 1 ? ' shape' : ' shapes');
        for (const button of styles) {
            button.disabled = !canDraw() || pointer !== null;
        }
    }

    const playArea = document.querySelector('#play-area');
    const fullScreen = document.querySelector('#full-screen');
    const showTools = document.querySelector('#show-tools');
    const portrait = matchMedia('(orientation: portrait)');
    const touchFirst = matchMedia('(pointer: coarse)').matches;

    function setExpanded(expanded) {
        playArea.classList.toggle('expanded', expanded);
        playArea.classList.remove('tools-open');
        fullScreen.textContent = expanded ? 'Exit full screen' : 'Full screen';
        fullScreen.setAttribute('aria-pressed', String(expanded));
        showTools.hidden = !expanded;
        showTools.setAttribute('aria-expanded', 'false');
        for (const sibling of playArea.parentElement.children) {
            if (sibling !== playArea) sibling.inert = expanded;
        }
    }

    function exitExpanded() {
        setExpanded(false);
        if (document.fullscreenElement === playArea) void document.exitFullscreen().catch(() => {});
        fullScreen.focus({ preventScroll: true });
    }

    fullScreen.addEventListener('click', async () => {
        if (playArea.classList.contains('expanded')) {
            exitExpanded();
            return;
        }
        setExpanded(true);
        // The viewport layout also works when the embedding app declines native fullscreen.
        if (document.fullscreenEnabled) {
            try {
                await playArea.requestFullscreen();
                if (!playArea.classList.contains('expanded') && document.fullscreenElement === playArea) {
                    await document.exitFullscreen();
                }
            } catch {
                // Keep the expanded in-page board.
            }
        }
    }, listen);
    document.addEventListener('fullscreenchange', () => {
        // On phones rotation can release native fullscreen before the viewport resizes.
        // Keep the in-page board expanded until the player exits it.
        if (!touchFirst && !document.fullscreenElement && playArea.classList.contains('expanded')) exitExpanded();
    }, listen);
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && playArea.classList.contains('expanded')) exitExpanded();
    }, listen);
    showTools.addEventListener('click', () => {
        const open = playArea.classList.toggle('tools-open');
        showTools.setAttribute('aria-expanded', String(open));
    }, listen);

    function resize() {
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        const ratio = Math.min(devicePixelRatio, 2);
        canvas.width = Math.max(1, Math.round(width * ratio));
        canvas.height = Math.max(1, Math.round(height * ratio));
        scene.resize(width, height);
        renderBoard();
        preview();
    }

    function sample(event) {
        const rect = canvas.getBoundingClientRect();
        const across = (event.clientX - rect.left) / rect.width;
        const down = (event.clientY - rect.top) / rect.height;
        const rotated = playArea.classList.contains('expanded') && portrait.matches;
        return {
            x: Math.max(0, Math.min(1, rotated ? down : across)) * boardSize.width,
            y: Math.max(0, Math.min(1, rotated ? across : 1 - down)) * boardSize.height
        };
    }

    function preview() {
        const hasPreview = draft.length > 0 || pendingInk.size > 0 || peerPreviews.size > 0;
        // An empty overlay still accepts input, but its canvas never covers committed ink.
        canvas.style.opacity = hasPreview ? '1' : '0';
        ctx.resetTransform();
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        if (!hasPreview) return;

        ctx.setTransform(canvas.width / boardSize.width, 0, 0, -canvas.height / boardSize.height, 0, canvas.height);
        for (const { stroke } of peerPreviews.values()) paintStroke(ctx, stroke.points, stroke.style, boardSize.strokeRadius);
        if (pendingInk.size) {
            ctx.save();
            ctx.globalAlpha = .6;
            for (const stroke of pendingInk.values()) paintStroke(ctx, stroke.points, stroke.style, boardSize.strokeRadius);
            ctx.restore();
        }
        if (draft.length) paintStroke(ctx, draft, style, boardSize.strokeRadius);
    }

    function begin(event) {
        if (!canDraw() || lost || pointer !== null || event.button !== 0) {
            return;
        }
        const undoing = workshop?.pending?.kind === 'undo';
        if (strokes.length + pendingInk.size - (undoing ? 1 : 0) >= 16) {
            status.textContent = 'Board full. Drop the shapes or undo one.';
            return;
        }
        drawingProblem = undefined;
        activeStroke = workshop?.beginStroke();
        if (workshop && !activeStroke) return;
        pointer = event.pointerId;
        canvas.setPointerCapture(pointer);
        draft = [sample(event)];
        if (workshop) canvas.setAttribute('aria-busy', 'true');
        undo.disabled = true;
        drop.disabled = true;
        for (const button of styles) {
            button.disabled = true;
        }
        preview();
    }

    function move(event) {
        if (pointer !== event.pointerId || draft.length >= 512) {
            return;
        }
        const point = sample(event);
        const previous = draft.at(-1);
        if (Math.hypot(point.x - previous.x, point.y - previous.y) > 0.045) {
            draft.push(point);
            if (workshop && performance.now() - lastPreview > 120) {
                lastPreview = performance.now();
                workshop.send({ type: 'preview', epoch: onlineEpoch, stroke: packStroke(draft, style) });
            }
            preview();
        }
    }

    function finish(event) {
        if (pointer !== event.pointerId) {
            return;
        }
        if (event.type === 'pointerup' && canDraw()) {
            move(event);
            const points = simplifyStroke(draft);
            if (workshop) {
                const stroke = activeStroke;
                pendingInk.set(stroke.strokeId, { points, style });
                status.textContent = drawingStatus();
                void workshop.endStroke(packStroke(points, style), stroke).finally(() => {
                    if (!pendingInk.delete(stroke.strokeId)) return;
                    preview();
                    if (!waiting && workshop.state) applyRound(workshop.state, true);
                });
            } else {
                strokes.push({ style, points });
                status.textContent = 'Add another stroke, or drop them all together.';
            }
        } else if (workshop) void workshop.endStroke(null, activeStroke);
        activeStroke = undefined;
        if (workshop) workshop.send({ type: 'preview', epoch: onlineEpoch, stroke: null });
        pointer = null;
        draft = [];
        preview();
        refresh(!workshop);
    }

    function frame(now) {
        if (lost || !simulation) {
            return;
        }
        accumulated += Math.min((now - lastFrame) / 1000, 0.08);
        lastFrame = now;
        while (accumulated >= fixedStep && !simulation.result) {
            simulation.step();
            accumulated -= fixedStep;
            // Let pointer events and room acknowledgements run between expensive
            // physics steps. The host still advances the same fixed simulation.
            if (performance.now() - now >= 1000 / 60) {
                accumulated = 0;
                break;
            }
        }
        scene.draw(simulation);
        if (workshop && (now - lastSent >= 85 || simulation.result)) {
            lastSent = now;
            workshop.advance(captureMotion(simulation), simulation.result);
        }
        if (!simulation.result) {
            animation = requestAnimationFrame(frame);
            return;
        }
        phase.textContent = 'Drop finished';
        outcome.hidden = false;
        outcome.textContent = challenge.results[simulation.result];
        status.textContent = 'Edit to keep your drawings and try again.';
    }

    async function changeWorkshopAttempt(kind, fields) {
        if (workshop.pending || !workshop.connected) return;
        const running = simulation;
        if (running) cancelAnimationFrame(animation);
        try {
            await workshop.act(kind, fields);
        } finally {
            if (running && simulation === running && !running.result) {
                lastFrame = performance.now();
                accumulated = 0;
                animation = requestAnimationFrame(frame);
            }
        }
    }

    function toggleDrop() {
        if (workshop) {
            if (workshop.state?.mode === 'drawing') void workshop.act('ready');
            else void changeWorkshopAttempt('edit');
            return;
        }
        cancelAnimationFrame(animation);
        if (simulation) {
            simulation = null;
            phase.textContent = 'Drawing';
            drop.textContent = 'Drop shapes ↓';
            outcome.hidden = true;
            status.textContent = 'Your drawings are back. Add a stroke, undo, or drop again.';
        } else {
            simulation = new challenge.World(strokes, challenge.layout);
            lastFrame = performance.now();
            accumulated = 0;
            phase.textContent = 'Under way';
            drop.textContent = 'Edit & retry';
            status.textContent = 'You can return to drawing at any time.';
            animation = requestAnimationFrame(frame);
        }
        refresh();
    }

    canvas.addEventListener('pointerdown', begin, listen);
    canvas.addEventListener('pointermove', move, listen);
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        canvas.addEventListener(name, finish, listen);
    }
    for (const button of styles) {
        button.addEventListener('click', () => {
            style = button.dataset.style;
            for (const option of styles) {
                option.setAttribute('aria-pressed', String(option === button));
            }
        }, listen);
    }
    undo.addEventListener('click', () => {
        if (workshop) {
            workshop.act('undo');
            return;
        }
        strokes.pop();
        refresh();
        status.textContent = strokes.length ? 'Last shape removed.' : 'Draw a new shape on the board.';
    }, listen);
    // A complete touch can arrive without a compatibility click in Chromium.
    // Consume only a tap that stays on this button. Mouse and keyboard still use click.
    let dropTouch;
    const tapSlop = 12;
    function staysNearTouchStart(touch) {
        return dropTouch?.identifier === touch.identifier &&
            Math.hypot(touch.clientX - dropTouch.clientX, touch.clientY - dropTouch.clientY) <= tapSlop;
    }
    drop.addEventListener('touchstart', event => {
        dropTouch = !drop.disabled && event.touches.length === 1 ? event.touches[0] : undefined;
    }, { ...listen, passive: true });
    drop.addEventListener('touchmove', event => {
        if (event.touches.length !== 1 || !staysNearTouchStart(event.touches[0])) dropTouch = undefined;
    }, { ...listen, passive: true });
    drop.addEventListener('touchcancel', () => { dropTouch = undefined; }, listen);
    drop.addEventListener('touchend', event => {
        const touch = event.changedTouches[0];
        const isTap = event.touches.length === 0 && event.changedTouches.length === 1 && staysNearTouchStart(touch);
        dropTouch = undefined;
        if (!isTap || drop.disabled || !event.cancelable ||
            !drop.contains(document.elementFromPoint(touch.clientX, touch.clientY))) return;
        event.preventDefault();
        toggleDrop();
    }, { ...listen, passive: false });
    drop.addEventListener('click', toggleDrop, listen);
    hint.addEventListener('click', () => {
        hintText.hidden = !hintText.hidden;
        hint.setAttribute('aria-expanded', String(!hintText.hidden));
    }, listen);
    const edition = document.querySelector('#edition');
    edition.addEventListener('change', () => {
        board.dataset.edition = edition.value;
        scene.setEdition(edition.value);
        renderBoard();
    }, listen);
    const element = scene.renderer.domElement;
    element.addEventListener('webglcontextlost', event => {
        event.preventDefault();
        lost = true;
        cancelAnimationFrame(animation);
        status.textContent = 'Graphics paused. Waiting for the harbor to return.';
    }, listen);
    element.addEventListener('webglcontextrestored', () => {
        lost = false;
        resize();
        status.textContent = 'Harbor restored.';
        if (simulation && !simulation.result) {
            lastFrame = performance.now();
            animation = requestAnimationFrame(frame);
        }
    }, listen);
    function selectChallenge(key = challengeSelect.value) {
        challenge = resolveChallenge(key);
        if (challenge.layout) {
            let option = challengeSelect.querySelector('[data-postcard]');
            if (!option) {
                option = document.createElement('option');
                option.dataset.postcard = '';
                challengeSelect.append(option);
            }
            if (option.value !== key) drafts.delete(option.value);
            option.value = key;
            option.textContent = challenge.title;
        }
        challengeSelect.value = key;
        cancelAnimationFrame(animation);
        const captured = pointer;
        pointer = null;
        if (captured !== null && canvas.hasPointerCapture(captured)) {
            canvas.releasePointerCapture(captured);
        }
        draft = [];
        preview();
        simulation = null;
        strokes = drafts.get(key) ?? [];
        drafts.set(key, strokes);
        document.querySelector('h1').textContent = challenge.title;
        document.title = challenge.title + ' · Dropworks';
        document.querySelector('.heading p').textContent = challenge.objective;
        board.setAttribute('aria-label', challenge.title + ' puzzle');
        board.dataset.challenge = key;
        board.dataset.scene = challenge.layout?.scene ?? key;
        hintText.textContent = challenge.hint;
        hintText.hidden = true;
        hint.setAttribute('aria-expanded', 'false');
        outcome.hidden = true;
        phase.textContent = 'Drawing';
        drop.textContent = 'Drop shapes ↓';
        status.textContent = 'Draw anywhere on the board, then drop your shapes together.';
        scene.setChallenge(key, new challenge.World([], challenge.layout));
        scene.setEdition(edition.value);
        refresh();
    }

    surprise.addEventListener('click', () => {
        const entropy = crypto.getRandomValues(new Uint32Array(1))[0];
        const result = workshop ? workshop.state?.result : simulation?.result;
        const board = surpriseBoard(challengeSelect.value, entropy, result);
        if (workshop) void changeWorkshopAttempt('board', { board });
        else {
            drafts.delete(board);
            selectChallenge(board);
        }
    }, listen);
    challengeSelect.addEventListener('change', () => {
        if (workshop) void changeWorkshopAttempt('board', { board: challengeSelect.value });
        else selectChallenge();
    }, listen);
    selectChallenge();
    function drawingStatus() {
        if (drawingProblem) return drawingProblem;
        if (pendingInk.size > 1) return 'Confirming ' + pendingInk.size + ' shapes…';
        if (pendingInk.size) return 'Confirming your shape…';
        if (workshop.pending?.kind === 'undo') return 'Confirming undo…';
        return 'Draw anywhere. The shapes drop when everyone is ready.';
    }

    function applyRound(state, changed) {
        const recovered = waiting;
        waiting = false;
        roomStatus.textContent = state.players.length + '/4 players · ' + state.ready.length + ' ready' + (workshop.isHost ? ' · You host' : '') + (localOnly ? ' · This computer only' : '');
        if (workshop.isHost && workshop.incompatiblePeers.size) roomStatus.textContent += ' · Ask the player with an older version to reload.';
        if (!changed && !recovered) return;
        if (onlineEpoch !== state.epoch || onlineMode !== state.mode) {
            pendingInk.clear();
            activeStroke = undefined;
            remoteMotion = null;
            for (const { expiry } of peerPreviews.values()) clearTimeout(expiry);
            peerPreviews.clear();
            preview();
            if (state.mode === 'drawing' || onlineEpoch !== state.epoch) {
                simulation = null;
                selectChallenge(state.board);
                inkSignature = undefined;
            }
        }
        if (pendingInk.size) {
            for (const stroke of state.strokes) pendingInk.delete(stroke.strokeId);
            preview();
        }
        const signature = JSON.stringify(state.strokes);
        const changedInk = signature !== inkSignature;
        if (changedInk) strokes = state.strokes.map(unpackStroke);
        inkSignature = signature;
        if (state.mode === 'running' && workshop.isHost && !simulation) {
            simulation = new challenge.World(strokes, challenge.layout);
            lastFrame = performance.now();
            lastSent = 0;
            accumulated = 0;
            animation = requestAnimationFrame(frame);
        }
        onlineMode = state.mode;
        onlineEpoch = state.epoch;
        phase.textContent = { running: 'Under way', finished: 'Drop finished', drawing: 'Drawing' }[state.mode];
        outcome.hidden = state.mode !== 'finished';
        if (state.mode === 'finished') {
            outcome.textContent = challenge.results[state.result];
            if (workshop.isHost && !simulation) remoteMotion = workshop.motion;
        }
        status.textContent = state.mode === 'drawing' ? drawingStatus()
            : state.mode === 'running' ? 'The host is running the shared drop.' : 'The host can reopen the board to try again.';
        refresh(changedInk);
    }

    startRoom.addEventListener('click', async () => {
        startRoom.disabled = true;
        roomStatus.textContent = 'Connecting to Rallar…';
        try {
            if (!isSecureContext) throw new Error('Open the workshop over HTTPS to play from another device.');
            const [{ enterWorkshop }, { WorkshopConnection }] = await Promise.all([
                import('./multiplayer/room-admission.js'), import('./multiplayer/workshop-connection.js')
            ]);
            const currentInvitation = new URLSearchParams(location.hash.slice(1));
            const admission = await enterWorkshop(currentInvitation.has('room') ? currentInvitation : null, events.signal);
            cancelAnimationFrame(animation);
            workshop = new WorkshopConnection(admission, challengeSelect.value, strokes.map(s => packStroke(s.points, s.style)), {
                state: applyRound,
                problem: (message, strokeId) => {
                    drawingProblem = strokeId ? 'Shape not confirmed. ' + message : message;
                    if (activeStroke?.strokeId === strokeId && strokeId) {
                        activeStroke = undefined;
                        pointer = null;
                        draft = [];
                        preview();
                        workshop.send({ type: 'preview', epoch: onlineEpoch, stroke: null });
                    }
                    status.textContent = drawingProblem;
                    refresh(false);
                },
                incompatible: () => {
                    waiting = true;
                    roomStatus.textContent = 'Reload to join this workshop version.';
                    refresh(false);
                },
                preview: (sender, packed) => {
                    clearTimeout(peerPreviews.get(sender)?.expiry);
                    peerPreviews.delete(sender);
                    if (packed) {
                        const expiry = setTimeout(() => { peerPreviews.delete(sender); preview(); }, 1600);
                        peerPreviews.set(sender, { stroke: unpackStroke(packed), expiry });
                    }
                    preview();
                },
                motion: motion => { remoteMotion = motion; renderBoard(); },
                waiting: () => {
                    waiting = true;
                    if (pendingInk.size) {
                        drawingProblem = 'Drawing interrupted. Checking the board for your shape.';
                        status.textContent = drawingProblem;
                        pendingInk.clear();
                    }
                    pointer = null;
                    activeStroke = undefined;
                    draft = [];
                    preview();
                    roomStatus.textContent = 'Waiting for the host to reconnect…';
                    refresh(false);
                }
            });
            simulation = null;
            waiting = true;
            roomStatus.textContent = 'Waiting for the shared board…';
            challengeSelect.disabled = !workshop.isHost;
            surprise.disabled = !workshop.isHost;
            if (surprise.disabled) surprise.title = 'The host chooses the next challenge.';
            startRoom.hidden = true;
            leaveRoom.hidden = false;
            const hash = new URLSearchParams({ room: admission.session.roomRef.groupId });
            history.replaceState(null, '', '#' + hash);
            if (admission.inviteUrl) {
                invite.value = admission.inviteUrl;
                document.querySelector('#sharing').hidden = false;
            }
            refresh(false);
            await workshop.start(events.signal);
        } catch (error) {
            startRoom.textContent = location.hash ? 'Join shared workshop' : 'Start shared workshop';
            roomStatus.textContent = location.hash && [403, 409].includes(error.status)
                ? 'This workshop is full or the invitation has ended.'
                : error.message || 'Could not join the workshop. Try again.';
            startRoom.disabled = false;
        }
    }, listen);
    leaveRoom.addEventListener('click', () => location.assign(location.pathname), listen);
    document.querySelector('#copy-invite').addEventListener('click', async event => {
        try {
            await navigator.clipboard.writeText(invite.value);
            event.target.textContent = 'Copied';
        } catch {
            invite.select();
        }
    }, listen);
    const observer = new ResizeObserver(resize);
    observer.observe(board);
    resize();

    function dispose() {
        if (playArea.classList.contains('expanded')) exitExpanded();
        cancelAnimationFrame(animation);
        events.abort();
        observer.disconnect();
        scene.dispose();
    }
    window.addEventListener('pagehide', event => {
        if (!event.persisted) {
            dispose();
        }
    }, listen);
    import.meta.hot?.dispose(dispose);
}

start();
