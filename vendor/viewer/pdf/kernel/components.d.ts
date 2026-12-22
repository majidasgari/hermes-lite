/**
 * The viewer's own components, for your page: `<epdf-button>`, `<epdf-menu>`
 * and the `<epdf-menu-item>` rows inside a menu, and `<epdf-icon>`. Each sits
 * in your page inside an `<embedpdf-viewer>` (in a toolbar item, a panel or a
 * region), and the viewer draws it in the element's own shadow root, with the
 * viewer's own button, menu and icons, so it looks and works like the viewer's
 * (`placed-components.tsx` in the chrome). An element tells the viewer it's
 * there, and what its attributes and rows say whenever they change; a picked
 * row fires `select` on its `<epdf-menu-item>`.
 *
 * A button and a menu are the one keyboard stop of what they draw (`tabindex`,
 * focus handed to their button), so a toolbar's arrow keys reach them like the
 * bar's own buttons; an icon takes no focus. Defined once per page, and safe
 * to import on a server.
 */
import { type PlacedComponent, type PlacedComponents } from '@embedpdf/viewer-chrome';
/** The viewer's own components placed inside the `<embedpdf-viewer>` element `viewer`. */
export declare function placedComponentsOf(viewer: Element): PlacedComponents;
/** Like the viewer element's base: `HTMLElement`, or a stand-in where there is no DOM. */
declare const ElementBase: typeof HTMLElement;
/** An element the viewer draws: it says what it is to the viewer it's in, while it's in one. */
declare abstract class PlacedElement extends ElementBase {
    #private;
    /** What the viewer draws for this element, in `root`. */
    protected abstract describe(root: ShadowRoot): PlacedComponent;
    /** Whether what it draws takes focus: a button does, an icon doesn't. */
    protected get focusable(): boolean;
    connectedCallback(): void;
    disconnectedCallback(): void;
    attributeChangedCallback(): void;
    /** Tells the viewer what this element says now. */
    protected changed(): void;
}
/**
 * `<epdf-button>`: a toolbar button. `command="zoom:in"` makes it that command, with its icon,
 * tooltip and state, and pressing it runs it; or give it an `icon` and a `label`, and handle its
 * `click`. `active` shows it pressed.
 */
export declare class EpdfButtonElement extends PlacedElement {
    static observedAttributes: string[];
    /** The command it is, by id. */
    get command(): string | null;
    set command(command: string | null);
    /** Its icon, by name: the viewer's or one of yours. */
    get icon(): string | null;
    set icon(icon: string | null);
    /** Its name, for its tooltip and screen readers. */
    get label(): string | null;
    set label(label: string | null);
    /** Shown pressed: the `active` attribute, there or not. */
    get active(): boolean;
    set active(active: boolean);
    protected describe(root: ShadowRoot): PlacedComponent;
}
/**
 * `<epdf-menu-item>`: a row of an `<epdf-menu>`, its text the row's. `command="…"` makes it that
 * command's row; picking it runs the command, and fires `select` on this element either way.
 * `active` shows it checked.
 */
export declare class EpdfMenuItemElement extends ElementBase {
    /** The command it is, by id. */
    get command(): string | null;
    set command(command: string | null);
    /** Its icon, by name: the viewer's or one of yours. */
    get icon(): string | null;
    set icon(icon: string | null);
    /** Shown checked: the `active` attribute, there or not. */
    get active(): boolean;
    set active(active: boolean);
}
/**
 * `<epdf-menu>`: a button that opens a menu of its `<epdf-menu-item>` rows, the way the viewer's
 * menus open: away from its bar, flipped when there's no room, and up from the bottom on a phone.
 */
export declare class EpdfMenuElement extends PlacedElement {
    #private;
    static observedAttributes: string[];
    /** Its icon, by name: the viewer's or one of yours. */
    get icon(): string | null;
    set icon(icon: string | null);
    /** Its name, for its tooltip and screen readers. */
    get label(): string | null;
    set label(label: string | null);
    connectedCallback(): void;
    disconnectedCallback(): void;
    protected describe(root: ShadowRoot): PlacedComponent;
}
/**
 * `<epdf-icon name="check">`: one of the viewer's icons, or one of the app's `icons`, `size` px
 * square (a toolbar button's, 20, unless it says), in the color of the text around it. With a
 * `label`, screen readers read it; without one, they skip it.
 */
export declare class EpdfIconElement extends PlacedElement {
    static observedAttributes: string[];
    protected get focusable(): boolean;
    /** The icon, by name: the viewer's or one of yours. */
    get name(): string | null;
    set name(name: string | null);
    /** Its width and height in px; null for a toolbar button's. */
    get size(): number | null;
    set size(size: number | null);
    /** What it shows, for screen readers; without one, they skip it. */
    get label(): string | null;
    set label(label: string | null);
    protected describe(root: ShadowRoot): PlacedComponent;
}
declare global {
    interface HTMLElementTagNameMap {
        'epdf-button': EpdfButtonElement;
        'epdf-menu': EpdfMenuElement;
        'epdf-menu-item': EpdfMenuItemElement;
        'epdf-icon': EpdfIconElement;
    }
}
export {};
