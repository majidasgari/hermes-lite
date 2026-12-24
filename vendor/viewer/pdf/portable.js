import { localEngine as e } from "@embedpdf/engine/portable";
import { r as o } from "./chunks/surface-BhXbVEDQ.js";
import { E as a } from "./chunks/surface-BhXbVEDQ.js";
import { ActionsToken as p } from "@embedpdf/plugin-actions";
import { AnnotationToken as s } from "@embedpdf/plugin-annotation";
import { CommandsToken as x } from "@embedpdf/plugin-commands";
import { DocumentsToken as d } from "@embedpdf/core";
import { E as l, a as u, b as E, c as S, d as g, e as y, I as h, f as I, i as A } from "./chunks/init-BYWqN7Ch.js";
import { FormToken as C } from "@embedpdf/plugin-form";
import { I18nToken as M } from "@embedpdf/plugin-i18n";
import { InteractionToken as R } from "@embedpdf/plugin-interaction";
import { LinkToken as K } from "@embedpdf/plugin-link";
import { MeasurementToken as V } from "@embedpdf/plugin-measurement";
import { MetadataToken as B } from "@embedpdf/plugin-metadata";
import { PageEditToken as j } from "@embedpdf/plugin-page-edit";
import { RedactionToken as z } from "@embedpdf/plugin-redaction";
import { RenderToken as H } from "@embedpdf/plugin-render";
import { SearchToken as N } from "@embedpdf/plugin-search";
import { SelectionToken as Q } from "@embedpdf/plugin-selection";
import { ShellToken as W } from "@embedpdf/plugin-shell";
import { SignatureToken as Y, createTestCertificateAuthority as Z, createTestSigner as _, createTestTimestampAuthority as $, httpRevocationSource as ee, httpTimestampAuthority as oe, indexedDbKeyStore as te, memoryKeyStore as re, personalSigner as ne, remoteSigner as me, webCryptoSigner as ae } from "@embedpdf/plugin-signature";
import { StageToken as pe } from "@embedpdf/plugin-stage";
import { StampToken as se } from "@embedpdf/plugin-stamp";
import { createLayout as xe } from "@embedpdf/core-ui";
o(e);
export {
  p as ActionsToken,
  s as AnnotationToken,
  x as CommandsToken,
  d as DocumentsToken,
  l as EmbedPdfViewerElement,
  u as EpdfButtonElement,
  E as EpdfIconElement,
  S as EpdfMenuElement,
  g as EpdfMenuItemElement,
  C as FormToken,
  M as I18nToken,
  R as InteractionToken,
  K as LinkToken,
  V as MeasurementToken,
  B as MetadataToken,
  j as PageEditToken,
  z as RedactionToken,
  H as RenderToken,
  N as SearchToken,
  Q as SelectionToken,
  W as ShellToken,
  Y as SignatureToken,
  pe as StageToken,
  se as StampToken,
  xe as createLayout,
  Z as createTestCertificateAuthority,
  _ as createTestSigner,
  $ as createTestTimestampAuthority,
  a as default,
  y as defaultCommands,
  h as defaultIcons,
  I as defaultLayout,
  ee as httpRevocationSource,
  oe as httpTimestampAuthority,
  te as indexedDbKeyStore,
  A as initViewer,
  re as memoryKeyStore,
  ne as personalSigner,
  me as remoteSigner,
  ae as webCryptoSigner
};
//# sourceMappingURL=portable.js.map
