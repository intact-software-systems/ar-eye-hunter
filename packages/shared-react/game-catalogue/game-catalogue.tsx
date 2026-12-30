import type { ReactNode } from 'react';

interface CatalogueBrandProps {
    readonly name: string;
    readonly children?: ReactNode;
}

interface CatalogueHeadingProps {
    readonly title: string;
    readonly note?: ReactNode;
    readonly children?: ReactNode;
}

interface CatalogueCardProps {
    readonly image: string;
    readonly category: ReactNode;
    readonly title: string;
    readonly description: ReactNode;
    readonly action: string;
    readonly id?: string;
    readonly 'aria-label'?: string;
    readonly favorite?: {
        readonly checked: boolean;
        readonly disabled: boolean;
        onChange(): void;
    };
}

type CatalogueDestination = { readonly href: string; } | { readonly disabled?: boolean; onClick(): void; };

export function CatalogueBrand({ name, children }: CatalogueBrandProps) {
    return (
        <header className="catalogue-brand">
            <span className="catalogue-logo" aria-hidden="true" />
            {name}
            {children}
        </header>
    );
}

export function CatalogueHeading({ title, note, children }: CatalogueHeadingProps) {
    return (
        <div className="catalogue-heading">
            <h1>{title}</h1>
            {children && <div className="catalogue-actions">{children}</div>}
            {note && <p>{note}</p>}
        </div>
    );
}

export function CatalogueCard(props: CatalogueCardProps & CatalogueDestination) {
    const { image, category, title, description, action, favorite } = props;
    const cover = (
        <>
            <img src={image} alt="" />
            <span className="catalogue-caption">
                <small>{category}</small>
                <b>{title}</b>
                <span>{description}</span>
                <em className="catalogue-action">
                    {action}
                    <span aria-hidden="true">↗</span>
                </em>
            </span>
        </>
    );
    const control = { className: 'catalogue-cover', id: props.id, 'aria-label': props['aria-label'] };
    return (
        <div className="catalogue-card">
            {'href' in props
                ? <a {...control} href={props.href}>{cover}</a>
                : <button {...control} type="button" disabled={props.disabled} onClick={props.onClick}>{cover}</button>}
            {favorite && (
                <input type="checkbox" className="catalogue-favorite" aria-label={'Favorite ' + title} {...favorite} />
            )}
        </div>
    );
}
