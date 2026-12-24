/**
 * The local door's public surface, shared by the deliveries that have the
 * built-in engine: the npm door (`doors/local.ts`), its portable twin
 * (`doors/portable.ts`) and the CDN snippet (`doors/snippet.ts`). They differ
 * only in the engine entry and the wasm default they register, so everything
 * they export lives here rather than one importing another — doors never
 * import doors (see docs/conventions/viewer-doors.md).
 *
 * Not a build entry itself: importing this does not register an engine.
 */
import { type EmbedPdfViewerElement } from '../kernel';
import type { InitOptions } from './config';
export * from '../kernel';
export type { InitOptions, LocalEngineConfig, ViewerConfig } from './config';
export type { LocalEngineRecipeOptions } from '@embedpdf/engine';
declare const EmbedPDF: {
    init: (options: InitOptions) => EmbedPdfViewerElement;
};
export default EmbedPDF;
