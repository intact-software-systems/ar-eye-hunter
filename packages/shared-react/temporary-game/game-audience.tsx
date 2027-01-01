import { useContext, useEffect, useRef, useState } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import type { TemporaryGameSeat } from '@shared-web/game/temporary-game-seat.ts';
import { writeGamePublication } from '@shared-web/game/write-game-publication.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { discoveryAliases, type DiscoveryAlias } from '@shared/api/discovery/discovery-aliases.ts';
import {
    decodeGamePublicationSettingsResponse,
    gamePublicationPath,
    type GamePublicationIntent,
    type GamePublicationSettings
} from '@shared/api/discovery/game-publication.ts';

import { AccountSignIn } from '../game-publication/account-sign-in.tsx';
import { useGamePublication } from '../game-publication/use-game-publication.ts';
import { GameMessagesContext } from './game-messages.ts';

interface GameAudienceProps {
    readonly seat: TemporaryGameSeat;
    readonly gameTitle: string;
    readonly connected: boolean;
}

interface AudienceRead extends GameAudienceProps {
    readonly guest: AuthSession;
    readonly path: string;
}

interface AudienceControlsProps extends AudienceRead {
    readonly settings: GamePublicationSettings | undefined;
}

interface PlayerChoicesProps {
    readonly settings: GamePublicationSettings;
    readonly submit: (intent: GamePublicationIntent, account?: AuthSession) => void;
}

export function GameAudience(props: GameAudienceProps) {
    const { roomRef, sessionId, returnUrl } = props.seat;
    const [guest] = useState(() => rallar.session());
    if (
        returnUrl || rallar.session()?.sessionId !== sessionId || !guest?.guestRoom ||
        !isSameGroupRef(roomRef, guest.guestRoom) || sessionId !== guest.sessionId
    ) {
        return null;
    }
    const path = gamePublicationPath(roomRef) + '/' + encodeURIComponent(roomRef.groupId) + '/publication';
    return <AudienceSettings {...props} path={path} guest={guest} />;
}

function AudienceSettings(props: AudienceRead) {
    const text = useContext(GameMessagesContext);
    const response = useGamePublication({
        session: props.guest,
        baseUrl: location.origin,
        path: props.path,
        decode: decodeGamePublicationSettingsResponse
    });
    // Keep only the match identity across transient read failures, never the previous permissions.
    const [occurrence, setOccurrence] = useState<string>();
    const current = response?.settings?.occurrence;
    if (current && current !== occurrence) {
        setOccurrence(current);
    }
    const settings = props.connected ? response?.settings ?? undefined : undefined;
    return (
        <>
            {props.connected && !response && <p>{text.checkingArena}</p>}
            {occurrence && (
                <details key={occurrence} hidden={!settings}>
                    {settings && <summary>{text.audience} · {settings.published ? text.listed : text.private}</summary>}
                    <AudienceControls {...props} settings={settings} />
                </details>
            )}
        </>
    );
}

function AudienceControls({ seat, settings, gameTitle, path, guest }: AudienceControlsProps) {
    const text = useContext(GameMessagesContext);
    const { pending, error, submit } = useAudienceSubmission(path, guest);
    return (
        <fieldset
            disabled={pending}
            aria-busy={pending}
            style={{ display: 'grid', gap: '.75rem', minWidth: 0, border: 'none', padding: 0 }}
        >
            {settings && (
                <>
                    <legend>{text.approvals(settings.consents, settings.players)}</legend>
                    <p>{text.discoverable(gameTitle, seat.roomRef.workspaceId)}</p>
                    <p>{text.preview(gameTitle)}</p>
                    <p>{text.permission}</p>
                    <ConfirmedChoices settings={settings} submit={submit} />
                    <p>{text.approval}</p>
                </>
            )}
            <AccountSignIn suspended={!settings} baseUrl={location.origin} scope={seat.roomRef}>
                {(account) =>
                    settings && (
                        <PlayerChoices
                            key={settings.alias ?? String(settings.consented)}
                            settings={settings}
                            submit={submit}
                            account={account}
                        />
                    )}
            </AccountSignIn>
            {settings && error !== null && (
                <p role="alert">{error ? text.publicationError(error) : text.noConfirmation}</p>
            )}
        </fieldset>
    );
}

function useAudienceSubmission(path: string, guest: AuthSession) {
    const [error, setError] = useState<string | null | undefined>(null);
    const [pending, setPending] = useState(false);
    const attempt = useRef<AbortController | undefined>(undefined);
    useEffect(() => () => attempt.current?.abort(), []);
    function submit(intent: GamePublicationIntent, account?: AuthSession) {
        if (pending || rallar.session()?.sessionId !== guest.sessionId) {
            return;
        }
        const controller = new AbortController();
        attempt.current = controller;
        setPending(true);
        setError(null);
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
        void writeGamePublication({ path, guest, intent, account, signal }).catch(() => undefined).then((message) => {
            if (!controller.signal.aborted) {
                setPending(false);
                setError(message);
            }
        });
    }
    return { pending, error, submit };
}

function ConfirmedChoices({ settings, submit }: PlayerChoicesProps) {
    const text = useContext(GameMessagesContext);
    const { version, consented, alias, published, host, watch, exhibition } = settings;
    return (
        <>
            <p>
                {text.confirmed} · {published ? text.listed : text.private} · {text.watch} {watch ? text.on : text.off}
                {' '}
                · Arena TV {exhibition ? text.on : text.off}
            </p>
            {consented && <p>{text.agreed(alias)}</p>}
            {alias && <button onClick={() => submit({ action: 'remove-alias', version })}>{text.removeAlias}</button>}
            {consented && <button onClick={() => submit({ action: 'withdraw', version })}>{text.withdraw}</button>}
            {host && published && <button onClick={() => submit({ action: 'hide', version })}>{text.hide}</button>}
        </>
    );
}

interface AccountChoicesProps extends PlayerChoicesProps {
    readonly account: AuthSession;
}

function PlayerChoices({ settings, submit, account }: AccountChoicesProps) {
    const text = useContext(GameMessagesContext);
    const [discover, setDiscover] = useState(false);
    const [alias, setAlias] = useState<DiscoveryAlias>(discoveryAliases[0]);
    const { version, consented, host, players, consents } = settings;
    return (
        <>
            {!settings.alias && (
                <fieldset style={{ display: 'grid', gap: '.5rem', minWidth: 0 }}>
                    <label>
                        <input
                            style={{ width: '1.3em', height: '1.3em' }}
                            type="checkbox"
                            checked={discover}
                            onChange={(event) => setDiscover(event.target.checked)}
                        />{' '}
                        {text.showMe}
                    </label>
                    {discover && (
                        <label>
                            {text.alias}
                            <select
                                style={{ font: 'inherit', padding: '.5rem' }}
                                value={alias}
                                onChange={(event) => setAlias(discoveryAliases[event.target.selectedIndex])}
                            >
                                {discoveryAliases.map((name) => <option key={name}>{name}</option>)}
                            </select>
                        </label>
                    )}
                    {(!consented || discover) && (
                        <button
                            onClick={() =>
                                submit({ version, action: 'consent', alias: discover ? alias : null }, account)}
                        >
                            {consented ? text.showAlias : text.consent}
                        </button>
                    )}
                </fieldset>
            )}
            {host && consents === players && (
                <HostChoices key={version} account={account} submit={submit} settings={settings} />
            )}
        </>
    );
}

function HostChoices({ settings, submit, account }: AccountChoicesProps) {
    const text = useContext(GameMessagesContext);
    const [watch, setWatch] = useState(settings.watch);
    const [exhibition, setExhibition] = useState(settings.exhibition);
    return (
        <fieldset style={{ display: 'grid', gap: '.5rem', minWidth: 0 }}>
            <legend>{text.hostApproval}</legend>
            <label>
                <input
                    type="checkbox"
                    style={{ width: '1.3em', height: '1.3em' }}
                    checked={watch}
                    onChange={(event) => setWatch(event.target.checked)}
                />{' '}
                {text.allowWatch}
            </label>
            <label>
                <input
                    type="checkbox"
                    style={{ width: '1.3em', height: '1.3em' }}
                    checked={exhibition}
                    onChange={(event) => setExhibition(event.target.checked)}
                />{' '}
                {text.allowTv}
            </label>
            <button
                onClick={() => submit({ action: 'publish', version: settings.version, watch, exhibition }, account)}
            >
                {settings.published ? text.update : text.publish}
            </button>
        </fieldset>
    );
}
