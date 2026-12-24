/**
 * The kernel's config: the chrome's customization contract + document sourcing.
 *
 * Deliberately door-blind. `ViewerCustomization` is shared verbatim
 * (docs/conventions/viewer-chrome.md is the law for it); this file adds only what any
 * delivery needs — where the PDFs come from, and which keys a running viewer
 * follows. The engine seam is not declared
 * here: each door declares its own (see ../doors and ../local), because a
 * config type may only promise what its door's imports actually deliver.
 */
import { type HostFetch } from '@embedpdf/core';
import type { OpenInput } from '@embedpdf/engine-core/runtime';
import type { InitialDocument, ViewerCustomization, ViewerPluginsConfig } from '@embedpdf/viewer-chrome';
/** One document for `src`: a URL, a `File` (or any `Blob`), or the PDF's bytes. */
export type DocumentSrc = string | Blob | ArrayBuffer | Uint8Array;
/** One of the documents `documents` opens, each in a tab of its own. */
export interface DocumentEntry<Src = DocumentSrc> {
    /** The document: a URL, a `File`, or bytes. */
    readonly src: Src;
    /** What its tab shows; the file's name when left out. */
    readonly name?: string;
    /** Its password, if it has one: nobody is asked for it. */
    readonly password?: string;
    /** Show this one first; without one marked, the first document shows. */
    readonly active?: boolean;
}
/** Everything a delivery needs except the engine seam — the part every door
 *  agrees on. Doors extend this and add their own `engine` field, and a door
 *  whose engine opens other documents names them as its `Src`. */
export interface ViewerConfigBase<Src = DocumentSrc, AppState = any> extends ViewerCustomization<AppState> {
    /** One document: a URL, a `File`, or bytes. Follows its prop: another one
     *  opens in its place, and `null` closes it. */
    src?: Src | null;
    /** Several documents, each in a tab, with their names, passwords and the one
     *  that shows first. With these, `src` is ignored. Read once. */
    documents?: readonly DocumentEntry<Src>[];
    /** How a document at a URL downloads: your own `fetch`, to add headers or
     *  cookies. It gets the URL and an `init` with the document's cancel
     *  `signal`, to pass on, and runs again on **Try again**. Follows its prop:
     *  the next download uses the new one. */
    fetch?: HostFetch;
}
/**
 * What the element opens: a URL, a file or bytes, an engine's open input as it is (what an engine
 * of your own takes), or a document in the words of the door's engine, such as the cloud's
 * `{ token }`, which the door turns into its engine's open input (`DoorEngine.sourceOf`). The
 * element serves every door, so it reads only the first three; the rest is the door's.
 */
export type ElementSrc = DocumentSrc | OpenInput | object;
/**
 * The config as the element sees it — a courier's view.
 *
 * `engine` is `unknown` because the element is one compiled class serving every
 * door, and it must carry a value only the sending door understands: a live
 * `Engine`, a factory, or that door's plain-data options bag. It opens the
 * envelope just far enough to spot an engine, and otherwise hands it to
 * whichever provider its door registered (see element.ts `engineOf`). Typing it
 * narrower would either forbid a legal door vocabulary or advertise one that a
 * different door cannot honour — the lie we removed from `init()` and
 * `<PDFViewer>`, which are where typed config belongs. Its documents are the
 * widest too: what any door's `src` becomes ({@link ElementSrc}).
 */
export interface ElementConfig extends ViewerConfigBase<ElementSrc> {
    engine?: unknown;
}
/** The config keys a running viewer follows; a change to any other key mounts a new viewer. */
export type LiveConfigKey = 'src' | 'theme' | 'locale' | 'features' | 'disable' | 'readOnly' | 'fetch' | 'appState';
export declare const isLiveConfigKey: (key: string) => key is LiveConfigKey;
/**
 * Whether two config values are the same: arrays and plain objects by their entries, so an
 * inline `features={{ forms: false }}` is no change; everything else (functions, files, bytes, engines)
 * by identity. A missing key and `undefined` are the same.
 */
export declare function sameConfigValue(left: unknown, right: unknown): boolean;
/** The keys whose values differ between two configs (see {@link sameConfigValue}). */
export declare function changedConfigKeys(previous: ElementConfig, next: ElementConfig): string[];
/** The door's plugin settings under the config's own, plugin by plugin: a key the config sets wins. */
export declare function pluginsOf(door: ViewerPluginsConfig | undefined, own: ViewerPluginsConfig | undefined): ViewerPluginsConfig | undefined;
/** Whether a `src` is an engine's open input, which opens as it is. */
export declare const isOpenInput: (src: ElementSrc) => src is OpenInput;
/**
 * The id a `src` document asks for, before it's made unique: its URL, its file's name, or the
 * id an open input names. An open input that names none gets its id from the engine.
 */
export declare const idOfSrc: (src: ElementSrc) => string;
/** What a door's `sourceOf` makes of a `src`: what the element opens. */
export type SourceOf = (src: ElementSrc) => ElementSrc;
/**
 * A `src` as a document to open, under the id given: its tab appears at once, named after the
 * file. A URL downloads under the loading tab with the viewer's `fetch`, which stops when the tab
 * closes first; a file or bytes are read there; either fails as `invalid-input` when it isn't a
 * PDF. An open input opens as it is, once `after` settles: a document of the same id still
 * closing would refuse it, and only the engine knows which document it names.
 */
export declare function documentFromSrc(src: ElementSrc, id: string, after?: Promise<unknown>): InitialDocument;
/**
 * The `documents` entries as the documents to open, in order: each under an id of its own (the
 * second of one URL gets `#2` after it), named as given or after its file, with its password,
 * and the first one marked `active` showing first. Each `src` is first what the door makes of it
 * (`sourceOf`), and an open input opens as it is.
 */
export declare function initialDocumentsOf(entries: readonly DocumentEntry<ElementSrc>[], sourceOf?: SourceOf): InitialDocument[];
/**
 * The config an element shows: its attributes, under the `.config` it was given. A key the
 * config leaves out, or sets to `undefined`, comes from its attribute.
 */
export declare function mergeConfig(attributes: ViewerConfigBase, config: ElementConfig | null): ElementConfig;
/** Declarative use: `<embedpdf-viewer src="…" locale="…" theme="…">`. */
export declare function configFromAttributes(element: HTMLElement): ViewerConfigBase;
