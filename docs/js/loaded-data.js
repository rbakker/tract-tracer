// ═══════════════════════════════════════════════════════════
// Object model + view for the FILE panel's collapsible data tree.
//
// Shape is deliberately similar to graphxtree.js (parent/child nodes,
// a `visible` getter/setter that fires a callback, a `root` getter) but
// adapted to what this app actually loads. The tree has two levels
// (streamlines: as many as GROUP·BY makes, see BundleGroupItem): the category headings — Anatomy (volumes), Parcellations
// (label volumes, plus lookup tables not attached to any volume yet) and
// Streamline bundles (one row per streamline file: each bundle of a
// bundle set, or the single tractogram; plus .dqz data files that can't
// be attached) — with one row per item under them. Anything that belongs
// to a row (its lookup table, its .dqz data fields) lives in that row's
// settings area, not in a deeper level. LoadedDataStore is the one
// overall data class; LoadedItem
// is the shared base, with AnatomyItem / TractogramItem / BundleItem /
// LutItem as the file-type-specific subclasses the app asked for.
//
// This module knows nothing about Three.js, WebGL, or app state — it
// only tracks "what's loaded" and "is it on/off", and calls back into
// whatever the app wires up via onVisibilityChange/buildSettings. That keeps
// it testable and reusable independent of the renderer.
// ═══════════════════════════════════════════════════════════

class LoadedItem {
  constructor(kind, label) {
    this.kind = kind;     // 'anat' | 'trck' | 'bundle' | 'lut' | 'field' | 'group'
    this.label = label;   // filename / display name
    this.children = [];
    this.parent = null;
    this.collapsed = false;
    this._visible = true;

    // Selector UI: 'checkbox' (default, multi-select on/off) or 'radio'
    // (single-select within radioGroup — used for choosing which of
    // several simultaneously-loaded anatomy files is active; never for
    // bundles, which stay independently toggleable checkboxes).
    this.selectorType = 'checkbox';
    this.radioGroup = null;   // shared name string for a radio's siblings
    this.selected = false;    // radio state, independent of `visible`
    this.radioDeselectable = false; // clicking the already-selected radio
                                    // de-selects it (onSelect fires again;
                                    // the handler toggles) — for "at most
                                    // one", as opposed to "exactly one" 
    this.checkboxDisabled = false; // greys out the checkbox (e.g. an
                                    // anatomy file not currently active,
                                    // so there's nothing to show/hide yet)
                                    // selectorType 'none' = no selector at
                                    // all (just a same-width spacer).

    // Optional row decorations:
    this.tag = null;      // short dim text after the label (e.g. 'per-vertex · scaled')
    this.tooltip = null;  // row hover text; defaults to the label
    this.dimmed = false;  // greyed-out row (e.g. an unmatched data file)
    this.isError = false; // error-styled tag (e.g. an unreadable data file)

    // Wired up by the app after construction:
    this.onVisibilityChange = null; // (item, visible) => void
    this.onSelect = null;           // (item) => void — radio selection
    this.onColorChange = null;      // (item, hex) => void — swatch edit (bundles)
    this.onFocusToggle = null;      // (item, event) => void — focus icon (bundles); shown when set
    this.onInfo = null;             // (item) => void — info icon at the end of the row (e.g. the file header); shown when set
    this.focused = false;           // the focus icon's state
    // Per-item settings, shown INLINE under the row when its settings
    // toggle (» at the row's right end) is open. The app fills the area:
    // (item, containerEl) => void, called on every render while open —
    // makeSettingsButton() below builds a standard button for it. Items
    // without buildSettings get no toggle.
    this.buildSettings = null;
    this.settingsOpen = false;
    // A long list of children (bundles, labels) scrolls in its own box
    // instead of stretching the panel; leading toolbar rows stay above it.
    this.scrollChildren = false;
    this.swatchHex = null; // a static (not editable) color swatch, e.g. a label's
  }

  addChild(child) {
    child.parent = this;
    this.children.push(child);
    return child;
  }

  get root() {
    return this.parent ? this.parent.root : this;
  }

  // Items of the same category are "the same type of thing" for the
  // purpose of on/off cascading: a tractogram row and its bundle rows are
  // both 'streamlines' even though their kinds differ. Defaults to the
  // kind; subclasses override where kinds should be grouped.
  get category() {
    return this.kind;
  }

  get visible() {
    return this._visible;
  }

  // Switching an item on/off also switches every descendant of the SAME
  // category, recursively (e.g. a bundle-set row -> all its bundle rows),
  // each through its own setter, so each child's onVisibilityChange runs.
  // Children of another category (e.g. a bundle's data-field rows) are
  // left alone, and the cascade doesn't descend into them.
  set visible(v) {
    this._visible = v;
    if (this.onVisibilityChange) this.onVisibilityChange(this, v);
    for (const c of this.children) {
      if (c.category === this.category && c.selectorType === 'checkbox' && c._visible !== v) c.visible = v;
    }
  }
}

class AnatomyItem extends LoadedItem {
  constructor(label) { super('anat', label); }
}

class LutItem extends LoadedItem {
  constructor(label) { super('lut', label); }
}

// One markers file (markers-format.md).
class MarkersItem extends LoadedItem {
  constructor(label) { super('markers', label); }
}

class BundleItem extends LoadedItem {
  get category() { return 'streamlines'; }
  constructor(label, bundleIndex, colorHex) {
    super('bundle', label);
    this.bundleIndex = bundleIndex; // index into bundlePaletteRGB/streamlineBundleId
    this.colorHex = colorHex || null;
  }
}

// A parent row of the streamline tree (GROUP·BY: a file, a bundle, a
// category …): its children are BundleItems and further BundleGroupItems.
// On/off and focus are those of all bundles below it — checked / lit when
// all are, mixed (indeterminate checkbox, half-lit sun) when only some
// are; switching it switches them all (each through its own setter).
// stripColors: the colors of the bundles below, shown as a strip in place
// of a swatch.
class BundleGroupItem extends LoadedItem {
  get category() { return 'streamlines'; }
  constructor(label) {
    super('bundlegroup', label);
    this.stripColors = [];
  }
  // every BundleItem below, at any depth
  get leaves() {
    const out = [];
    for (const c of this.children) {
      if (c instanceof BundleGroupItem) out.push(...c.leaves);
      else if (c instanceof BundleItem) out.push(c);
    }
    return out;
  }
  get visible() { const L = this.leaves; return L.length > 0 && L.every(l => l.visible); }
  get visibleMixed() { const L = this.leaves, n = L.filter(l => l.visible).length; return n > 0 && n < L.length; }
  set visible(v) {
    for (const l of this.leaves) if (l._visible !== v) l.visible = v;
    if (this.onVisibilityChange) this.onVisibilityChange(this, v);
  }
  get focused() { const L = this.leaves.filter(l => l.visible); return L.length > 0 && L.every(l => l.focused); }
  set focused(v) { /* (follows the bundles below) */ }
  get focusMixed() { const L = this.leaves.filter(l => l.visible), n = L.filter(l => l.focused).length; return n > 0 && n < L.length; }
}

// One label (region) of the shown parcellation: a checkbox (shown or not,
// in 3D), its lookup-table color as a static swatch, name and number.
class LabelItem extends LoadedItem {
  get category() { return 'labels'; }
  constructor(label, value, colorHex) {
    super('label', label);
    this.value = value;
    this.swatchHex = colorHex || null;
  }
}

// One .dqz child data file (a named per-vertex or per-streamline field).
// Hangs under the tree item of the geometry file it belongs to — a
// TractogramItem for a single-file load, or that file's BundleItem in a
// bundle set — or, while it has no matching parent, under the store's
// "unmatched" group (dimmed). `record` is the app's own bookkeeping
// object for the file (header, parsed data, match status); this class
// doesn't interpret it. A matched field gets a de-selectable radio (the
// app sets selectorType/radioGroup): at most one field per geometry file
// is the active one used to color its streamlines.
class DataFieldItem extends LoadedItem {
  constructor(label, record) {
    super('field', label);
    this.record = record;
    this.selectorType = 'none';
    this.radioDeselectable = true;
  }
}

// A plain grouping row with no file of its own. isCategory marks the
// three top-level category headings (see LoadedDataStore), which the view
// styles as headings; selectAll gives a heading a checkbox that switches
// all its rows on/off (checked = all on, indeterminate = some on).
class DataGroupItem extends LoadedItem {
  constructor(label, isCategory = false) {
    super('group', label);
    this.selectorType = 'none';
    this.isCategory = isCategory;
    this.selectAll = false;
  }
}

// A row of controls rather than a data item (e.g. "select all / none ·
// header" at the top of Streamline bundles): the app fills the row via
// build(item, rowEl). No caret, selector or settings toggle.
class ToolbarItem extends LoadedItem {
  constructor(build) {
    super('toolbar', '');
    this.selectorType = 'none';
    this.build = build;
  }
}

class TractogramItem extends LoadedItem {
  get category() { return 'streamlines'; }
  constructor(label) { super('trck', label); }

  // entries: [{name, color}] — color is a '#rrggbb' string or null.
  // Rebuilds the bundle children from scratch (a fresh tractogram load
  // replaces whatever bundle set was there before).
  setBundles(entries) {
    this.children = [];
    entries.forEach((e, i) => this.addChild(new BundleItem(e.name, i, e.color)));
  }
}

// The one overall data class: tracks what's loaded and notifies the view
// when the tree's shape changes (a load/replace/clear — not a plain
// visibility toggle, which items report individually via
// onVisibilityChange). The tree always has the same three category rows
// (kept here, so their collapsed state survives rebuilds of what's under
// them); a category with nothing in it isn't shown.
class LoadedDataStore {
  constructor() {
    this.categories = {
      anatomy:       new DataGroupItem('Anatomy', true),
      parcellations: new DataGroupItem('Parcellations', true),
      streamlines:   new DataGroupItem('Streamline bundles', true),
      markers:       new DataGroupItem('Markers', true),
    };
    this.categories.streamlines.scrollChildren = true; // long bundle lists scroll (the toolbar stays on top)
    this.anatomyItems = [];       // volume rows (see registerVolumeItems in index.html)
    this.parcellationItems = [];  // label-volume rows + unattached lookup-table rows
    this.streamlineItems = [];    // one row per streamline file (bundle, or the single tractogram)
    this.dataFileItems = [];      // .dqz data files with no parent to attach to, or unreadable
    this.streamlineToolbar = null; // ToolbarItem shown first under Streamline bundles while it has rows
    this.parcellationToolbar = null; // ToolbarItem shown first under Parcellations while it has rows
    this.markerItems = [];        // one row per markers file
    this.onChange = null; // () => void
  }

  setVolumes(anatomyItems, parcellationItems) {
    this.anatomyItems = anatomyItems; this.parcellationItems = parcellationItems; this._fire();
  }
  setStreamlines(items) { this.streamlineItems = items; this._fire(); }
  setDataFiles(items) { this.dataFileItems = items; this._fire(); }
  setMarkers(items) { this.markerItems = items; this._fire(); }
  // Something shown in the tree changed (a tag, a settings area) — re-render.
  refresh() { this._fire(); }

  clearVolumes() { this.setVolumes([], []); }
  clearStreamlines() { this.streamlineItems = []; this._fire(); }

  // Several views can show (parts of) the tree: each listens here.
  listen(fn) { (this._listeners = this._listeners || []).push(fn); }

  // The category groups for these keys (all, in the standard order, when
  // none are given), filled, the empty ones left out.
  rootsFor(keys) {
    this.roots; // (fills every group)
    return (keys || ['anatomy', 'parcellations', 'streamlines', 'markers'])
      .map(k => this.categories[k]).filter(g => g.children.length);
  }

  get roots() {
    const { anatomy, parcellations, streamlines, markers } = this.categories;
    const fill = (group, items) => {
      group.children = [];
      for (const it of items) if (it) group.addChild(it);
      return group;
    };
    fill(anatomy, this.anatomyItems);
    fill(parcellations, [this.parcellationItems.length ? this.parcellationToolbar : null, ...this.parcellationItems]);
    // (the toolbar also with no rows: a search that matches nothing keeps its search box)
    fill(streamlines, [this.streamlineItems.length || (this.streamlineToolbar && this.streamlineToolbar.keepEmpty) ? this.streamlineToolbar : null, ...this.streamlineItems, ...this.dataFileItems]);
    fill(markers, this.markerItems);
    return [anatomy, parcellations, streamlines, markers].filter(g => g.children.length);
  }

  _fire() {
    if (this.onChange) this.onChange();
    for (const fn of this._listeners || []) fn();
  }
}

// A standard button for an item's settings area (see buildSettings).
// The focus icon: a small sun — a disc with rays; lit when on (CSS .focus-btn.on).
const FOCUS_ICON_SVG = '<svg viewBox="0 0 14 14" width="11" height="11" aria-hidden="true">'
  + '<circle class="fi-core" cx="7" cy="7" r="2.3"/><g class="fi-rays">'
  + [0, 45, 90, 135, 180, 225, 270, 315].map(a => {
      const r = a * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
      return '<line x1="' + (7 + 3.9 * c).toFixed(2) + '" y1="' + (7 + 3.9 * s).toFixed(2)
           + '" x2="' + (7 + 6.1 * c).toFixed(2) + '" y2="' + (7 + 6.1 * s).toFixed(2) + '"/>';
    }).join('') + '</g></svg>';
function makeFocusButton(on, onClick, title = null) {
  const b = document.createElement('button');
  b.className = 'focus-btn' + (on ? ' on' : '');
  b.innerHTML = FOCUS_ICON_SVG;
  if (title) b.title = title;
  b.addEventListener('click', e => { e.stopPropagation(); onClick(e); });
  return b;
}

// The info icon: a bold italic serif "i" (e.g. a file's header).
function makeInfoButton(onClick, title = 'info') {
  const b = document.createElement('button');
  b.className = 'info-btn';
  b.title = title;
  // viewBox cropped to the glyph, so the button is only as wide as the "i"
  b.innerHTML = '<svg viewBox="4.7 0 7.8 16" width="7" height="13" aria-hidden="true" fill="currentColor">'
    + '<circle cx="10.1" cy="2.6" r="2"/>'
    + '<path d="M5.3 6.4L10.6 5.9L8.3 12.6C8.1 13.2 8.6 13.3 9.7 12.3L10.4 13C8.7 14.9 7.3 15.5 6.2 15.3C5.2 15.1 5 14.3 5.4 13.1L7.1 8.1C7.3 7.5 6.9 7.3 5.2 7.4Z"/></svg>';
  b.addEventListener('click', e => { e.stopPropagation(); onClick(e); });
  return b;
}

function makeSettingsButton(label, onClick, title = null) {
  const b = document.createElement('button');
  b.className = 'accent-link dt-set-btn';
  b.textContent = label;
  if (title) b.title = title;
  b.addEventListener('click', e => { e.stopPropagation(); onClick(e); });
  return b;
}

// Renders a LoadedDataStore into a container element as a collapsible
// tree: caret (if it has children) · checkbox (on/off) · label ·
// settings toggle (» — opens/closes the item's inline settings area, see
// buildSettings). Re-renders whenever the store reports a structural
// change.
// Options: categories — the category keys this view shows (default all);
// flat — one category, shown without its heading row (its rows become the
// main rows); empty(el) — fills the view when there's nothing to show.
class DataTreeView {
  constructor(container, store, { categories = null, flat = false, empty = null } = {}) {
    this.container = container;
    this.container.classList.add('dt-root'); // CSS hook, see .dt-row's separator rule
    this.store = store;
    this.categories = categories; this.flat = flat; this.empty = empty;
    store.listen(() => this.render());
    this.render();
  }

  render() {
    this.container.innerHTML = '';
    const roots = this.store.rootsFor(this.categories);
    if (!roots.length) {
      if (this.empty) { this.empty(this.container); return; }
      const empty = document.createElement('div');
      empty.className = 'dt-empty';
      empty.textContent = 'Nothing loaded yet — use LOAD… above.';
      this.container.appendChild(empty);
      return;
    }
    if (this.flat) { for (const item of roots[0].children) this.container.appendChild(this._renderNode(item, 0, 0)); return; }
    for (const item of roots) this.container.appendChild(this._renderNode(item, 0, item.isCategory ? 1 : 0));
  }

  // Left padding of a row at this depth: 14 px per level below the main
  // rows; the main rows under a category heading aren't indented at all
  // (space is scarce — the heading's own style sets it apart).
  _indent(depth, topDepth) {
    return 8 + Math.max(0, depth - topDepth) * 14;
  }

  // topDepth: the depth of the tree's "main" rows — 1 under a category
  // heading — which get the brighter top-level label style; deeper rows
  // are sub-rows.
  _renderNode(item, depth, topDepth = 0) {
    const wrap = document.createElement('div');
    if (item.kind === 'toolbar') {
      const bar = document.createElement('div');
      bar.className = 'dt-row dt-toolbar';
      bar.style.paddingLeft = this._indent(depth, topDepth) + 'px';
      item.build(item, bar);
      wrap.appendChild(bar);
      // a toolbar can have an area below it, always shown (e.g. the
      // streamlines' HIERARCHY »: built by the app, folding itself)
      if (item.buildBelow) {
        const below = document.createElement('div');
        below.className = 'dt-toolbar-below';
        below.style.paddingLeft = this._indent(depth, topDepth) + 'px';
        item.buildBelow(item, below);
        if (below.childNodes.length) wrap.appendChild(below);
      }
      return wrap;
    }

    const row = document.createElement('div');
    row.className = 'dt-row' + (item.isCategory ? ' dt-cat' : depth > topDepth ? ' dt-sub' : '')
                  + (item.dimmed ? ' dt-dim' : '') + (item.isError ? ' dt-err' : '');
    row.style.paddingLeft = this._indent(depth, topDepth) + 'px';

    // (flat: a row standing for the rows below it — a pathway and its sides —
    // drawn as one, its children not listed: item.rowExtras gives its switches)
    const hasChildren = item.children.length > 0 && !item.flat;
    const caret = document.createElement('span');
    // (a streamline tree's leaf keeps an empty caret column when it sits
    // among or under rows that have one: its checkbox then lines up
    // one step right of its parent's, not left of it)
    const keepCaret = !hasChildren && item.category === 'streamlines' && item.parent
      && (depth > topDepth || item.parent.children.some(c => c.children.length && !c.flat));
    caret.className = 'dt-caret' + (hasChildren ? '' : keepCaret ? ' dt-caret-blank' : ' dt-caret-empty');
    caret.textContent = hasChildren ? (item.collapsed ? '▸' : '▾') : '';
    if (hasChildren) {
      caret.addEventListener('click', e => {
        e.stopPropagation();
        item.collapsed = !item.collapsed;
        this.render();
      });
      // A category heading has nothing else to click on, so its whole
      // row expands/collapses it.
      if (item.isCategory) row.addEventListener('click', () => { item.collapsed = !item.collapsed; this.render(); });
    }

    let selector;
    if (item.isCategory && item.selectAll) {
      // Select/deselect all: checked when every switchable row is on,
      // indeterminate when only some are.
      const rows = item.children.filter(c => c.selectorType === 'checkbox' && !c.checkboxDisabled);
      const on = rows.filter(c => c.visible).length;
      selector = document.createElement('input');
      selector.type = 'checkbox';
      selector.className = 'dt-check';
      selector.checked = rows.length > 0 && on === rows.length;
      selector.indeterminate = on > 0 && on < rows.length;
      selector.disabled = !rows.length;
      selector.title = 'all on / off';
      selector.addEventListener('click', e => e.stopPropagation());
      selector.addEventListener('change', () => {
        const show = on === 0;   // (some or all on: a click hides — hiding needs no showing first)
        for (const c of rows) if (c.visible !== show) c.visible = show;
        this.render();
      });
    } else if (item.selectorType === 'none') {
      selector = document.createElement('span');
      selector.className = 'dt-noselect';
    } else if (item.selectorType === 'radio') {
      selector = document.createElement('input');
      selector.type = 'radio';
      selector.className = 'dt-radio';
      selector.name = 'dt-radio-' + (item.radioGroup || 'default');
      selector.checked = !!item.selected;
      selector.addEventListener('change', () => {
        if (item.onSelect) item.onSelect(item);
      });
      // A native radio can't be un-checked by clicking it (no 'change'
      // fires), so for a de-selectable radio, remember whether it was
      // already checked when the press started and handle that case here.
      let wasChecked = false;
      selector.addEventListener('pointerdown', () => { wasChecked = selector.checked; });
      selector.addEventListener('click', e => {
        e.stopPropagation();
        if (item.radioDeselectable && wasChecked) {
          selector.checked = false;
          if (item.onSelect) item.onSelect(item);
        }
        wasChecked = false;
      });
    } else {
      selector = document.createElement('input');
      selector.type = 'checkbox';
      selector.className = 'dt-check';
      selector.checked = item.visible;
      selector.indeterminate = !!item.visibleMixed;   // (a parent row: only some below are on)
      selector.disabled = !!item.checkboxDisabled;
      selector.addEventListener('click', e => e.stopPropagation());
      const wasMixed = !!item.visibleMixed;
      selector.addEventListener('change', () => {
        item.visible = wasMixed ? false : selector.checked;   // (mixed: a click hides)
        // Redraw so the heading's all-on/off checkbox (and any
        // same-category children, see the visible setter) show it.
        this.render();
      });
    }

    // Focus icon (bundles): "select this bundle, dim the others".
    let focusBtn = null;
    if (item.onFocusToggle) {
      focusBtn = makeFocusButton(item.focused, e => item.onFocusToggle(item, e),
        item.focused ? 'focused — click: unfocus' : 'focus: draw this bundle solid, dim the others (adds to the focused bundles)');
      if (!item.visible && !item.visibleMixed) focusBtn.classList.add('grey'); // switched off: the sun is only remembered
      if (item.focusMixed) focusBtn.classList.add('mixed');                    // (a parent row: only some below are focused)
    }

    let swatch = null;
    if (item.kind === 'bundle' && item.colorHex) {
      // A real <input type=color> sized/stripped to look exactly like
      // the old static swatch, so clicking it opens the native color
      // picker without disturbing the row layout — only a hover effect
      // (see the .dt-swatch:hover CSS) hints it's interactive.
      swatch = document.createElement('input');
      swatch.type = 'color';
      swatch.className = 'dt-swatch';
      swatch.value = item.colorHex;
      swatch.title = 'change bundle color';
      swatch.addEventListener('click', e => e.stopPropagation());
      swatch.addEventListener('input', () => {
        item.colorHex = swatch.value;
        if (item.onColorChange) item.onColorChange(item, swatch.value);
      });
    }

    // a parent row: the colors of the bundles below, as a strip
    if (!swatch && item.stripColors && item.stripColors.length) {
      swatch = document.createElement('span');
      swatch.className = 'dt-swatch dt-swatch-static dt-strip';
      const cs = item.stripColors.filter((c, i, a) => i === 0 || c !== a[i - 1]).slice(0, 24);
      swatch.style.background = cs.length === 1 ? cs[0]
        : 'linear-gradient(to right, ' + cs.map((c, i) => c + ' ' + (100 * i / cs.length).toFixed(1) + '% ' + (100 * (i + 1) / cs.length).toFixed(1) + '%').join(', ') + ')';
    }

    if (!swatch && item.swatchHex) {
      swatch = document.createElement('span');
      swatch.className = 'dt-swatch dt-swatch-static';
      swatch.style.background = item.swatchHex;
    }

    const label = document.createElement('span');
    label.className = 'dt-label';
    // labelMark: a search, marked in the name
    const at = item.labelMark ? String(item.label).toLowerCase().indexOf(item.labelMark) : -1;
    if (at < 0) label.textContent = item.label;
    else {
      const m = document.createElement('span'); m.className = 'dt-hit';
      m.textContent = String(item.label).slice(at, at + item.labelMark.length);
      label.append(String(item.label).slice(0, at), m, String(item.label).slice(at + item.labelMark.length));
    }
    label.title = item.tooltip || item.label;

    let tag = null;
    if (item.tag) {
      tag = document.createElement('span');
      tag.className = 'dt-tag';
      tag.textContent = item.tag;
    }

    // Settings toggle: » turned to point down (closed) / up (open) via
    // CSS. A row with nothing to configure gets an empty, same-width
    // placeholder so labels and tags stay aligned.
    const menuBtn = document.createElement(item.buildSettings ? 'button' : 'span');
    menuBtn.className = 'dt-menu-btn' + (item.settingsOpen ? ' dt-open' : '');
    if (item.buildSettings) {
      menuBtn.textContent = '»';
      menuBtn.title = item.settingsOpen ? 'hide settings' : 'settings';
      menuBtn.addEventListener('click', e => {
        e.stopPropagation();
        item.settingsOpen = !item.settingsOpen;
        this.render();
      });
    }

    row.appendChild(caret);
    if (!item.isCategory || item.selectAll) row.appendChild(selector);
    if (focusBtn) row.appendChild(focusBtn);
    if (swatch) row.appendChild(swatch);
    row.appendChild(label);
    if (item.rowExtras) row.appendChild(item.rowExtras(item));
    if (tag) row.appendChild(tag);
    row.appendChild(menuBtn);
    if (item.onInfo) row.appendChild(makeInfoButton(() => item.onInfo(item), item.infoTitle || 'info')); // help-like: at the end
    wrap.appendChild(row);

    if (item.buildSettings && item.settingsOpen) {
      const panel = document.createElement('div');
      panel.className = 'dt-settings';
      panel.style.paddingLeft = (this._indent(depth, topDepth) + 20) + 'px';
      item.buildSettings(item, panel);
      wrap.appendChild(panel);
    }

    if (hasChildren && !item.collapsed) {
      let box = wrap, i = 0;
      if (item.scrollChildren) {
        for (; i < item.children.length && item.children[i].kind === 'toolbar'; i++)
          wrap.appendChild(this._renderNode(item.children[i], depth + 1, topDepth));
        box = document.createElement('div');
        box.className = 'dt-scroll';
        wrap.appendChild(box);
        // keep the scroll position across re-renders
        const key = item.label + '|' + item.kind;
        this._scrollTops = this._scrollTops || new Map();
        box.addEventListener('scroll', () => this._scrollTops.set(key, box.scrollTop));
        requestAnimationFrame(() => { box.scrollTop = this._scrollTops.get(key) || 0; });
      }
      for (; i < item.children.length; i++) box.appendChild(this._renderNode(item.children[i], depth + 1, topDepth));
    }
    return wrap;
  }
}

export { LabelItem, LoadedItem, AnatomyItem, TractogramItem, ToolbarItem, MarkersItem, BundleItem, BundleGroupItem, LutItem, DataFieldItem, DataGroupItem, LoadedDataStore, DataTreeView, makeSettingsButton, makeFocusButton, makeInfoButton };
