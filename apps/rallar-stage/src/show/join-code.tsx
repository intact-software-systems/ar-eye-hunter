import { renderSVG } from 'uqr';

interface JoinCodeProps {
    readonly joinLink: URL;
}

export function JoinCode({ joinLink }: JoinCodeProps) {
    const picture = `data:image/svg+xml;utf8,${encodeURIComponent(renderSVG(joinLink.href, { border: 4 }))}`;
    return <img className="join-code" src={picture} alt="Code to scan with a phone to join the show" />;
}
