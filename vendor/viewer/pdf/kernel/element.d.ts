import { type Viewer, type ViewerPluginsConfig } from '@embedpdf/viewer-chrome';
import type { Engine, EngineFactory } from '@embedpdf/engine-core/runtime';
import { type ElementConfig, type ElementSrc, type SourceOf } from './config';
/** What a door makes of a config's `engine` field. */
export interface DoorEngine {
    readonly engine: Engine | EngineFactory;
    /**
     * What a `src` in the words of this engine opens as, for an engine whose documents aren't a
     * URL, a file or bytes: the cloud's `{ token }` is the engine's `{ kind: 'token' }`. The
     * element applies it to `src`, `documents` and `.src`.
     */
    readonly sourceOf?: SourceOf;
    /**
     * Whether `next` names the same document as the one `opened` opened (`opened` is what
     * `sourceOf` made of the `src` that opened it): then the element keeps that document open,
     * and the door takes what it needs from `next`, such as the cloud's next token. Without it,
     * every new `src` opens again.
     */
    readonly follows?: (opened: ElementSrc, next: ElementSrc) => boolean;
    /** Plugin settings this engine needs, under the config's own, per plugin: a door whose stamp
     *  libraries open in another engine names that engine here. */
    readonly plugins?: ViewerPluginsConfig;
}
/**
 * Turns a config's `engine` field — that door's options bag, or nothing — into
 * the delivery's default engine. A door registers one (see ../local/register);
 * the engine-agnostic door registers none, which is precisely what makes its
 * `engine` field required.
 */
export type DefaultEngineProvider = (engineOption: unknown) => DoorEngine;
/**
 * The base class, resolved defensively so this module is import-safe in node.
 * `class … extends HTMLElement` evaluates `HTMLElement` at module scope, which
 * is a ReferenceError under SSR — the reason a Next/Nuxt/SvelteKit consumer
 * otherwise has to hide the entire viewer import behind a client-only dynamic
 * import. With this, importing is safe anywhere and the element simply upgrades
 * once it reaches a real DOM; deferring the *render* stays an optimization
 * (you rarely want to boot an engine server-side), not a requirement.
 */
declare const ElementBase: typeof HTMLElement;
export declare class EmbedPdfViewerElement extends ElementBase {
    #private;
    static observedAttributes: string[];
    /**
     * The door's default engine, registered by importing a door that has one
     * (`../local/register`). A static rather than a module-level registry so the
     * mechanism is discoverable exactly where it is consumed — `engineOf` below.
     * `null` on the engine-agnostic door, on purpose.
     */
    static defaultEngineProvider: DefaultEngineProvider | null;
    /**
     * The config, over the declarative attributes. Set on a running viewer, the
     * live keys change in place and any other change builds a new viewer.
     */
    set config(config: ElementConfig);
    get config(): ElementConfig;
    /**
     * The document: a URL, a `File`, or bytes (or what the door's engine opens). Another one opens
     * in its place, `null` closes it, and `undefined` goes back to the `src` attribute.
     */
    set src(src: ElementSrc | null | undefined);
    get src(): ElementSrc | null;
    /** `'light'`, `'dark'`, `'system'`, or the theme config. */
    set theme(theme: ElementConfig['theme']);
    get theme(): ElementConfig['theme'];
    /** `'auto'` or a language code. */
    set locale(locale: ElementConfig['locale']);
    get locale(): ElementConfig['locale'];
    /** What people can do in this viewer: features and their parts, on or off. */
    set features(features: ElementConfig['features']);
    get features(): ElementConfig['features'];
    /**
     * The features and commands this viewer doesn't have.
     * @deprecated Use `features`; goes in 4.0.
     */
    set disable(disable: ElementConfig['disable']);
    get disable(): ElementConfig['disable'];
    /** Every feature that changes the document off, or all but `except`. */
    set readOnly(readOnly: ElementConfig['readOnly']);
    get readOnly(): ElementConfig['readOnly'];
    /** How a document at a URL downloads: your own `fetch`. The next download uses a new one. */
    set fetch(fetch: ElementConfig['fetch']);
    get fetch(): ElementConfig['fetch'];
    /** Your app's state, which your commands read: a new value, and every button asks again. */
    set appState(appState: ElementConfig['appState']);
    get appState(): ElementConfig['appState'];
    /**
     * The viewer in code: `get(name)`, `documents`, `commands`, `watch`. Null
     * until `epdf:ready` fires (once per mount); a new one after a config change
     * builds a new viewer.
     */
    get viewer(): Viewer | null;
    connectedCallback(): void;
    disconnectedCallback(): void;
    attributeChangedCallback(): void;
}
declare global {
    interface HTMLElementTagNameMap {
        'embedpdf-viewer': EmbedPdfViewerElement;
    }
}
export {};
