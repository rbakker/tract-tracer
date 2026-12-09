// ── bundle-io.js ──────────────────────────────────────────
// Support for loading several .tck/.trk files simultaneously as one
// colored "bundle set", dropped loose together or unpacked from a .zip
// by file-opener.js (+ an optional index.json manifest either way).
//
// This module only handles *grouping* and *manifest parsing* — actual
// streamline parsing still goes through tract-io.js's parseTck/parseTrk,
// one file at a time, same as a regular single-file load. Zip unpacking
// lives in file-opener.js, one level up — see the note near
// detectBundleDrop below for why.

export const MANIFEST_TYPE = 'tractogram.observer';
export const MANIFEST_VERSION = 1;
export const MANIFEST_FILENAME = 'index.json';
// the manifest as a Data Package (graph-format.md): datapackage.json; index.json is still read
export const PACKAGE_FILENAME = 'datapackage.json';
export const isManifestName = name => { const l = String(name).toLowerCase(); return l === MANIFEST_FILENAME || l === PACKAGE_FILENAME; };

import { findFile } from './file-paths.js';
const TRACT_EXTS = ['.tck', '.dqz', '.trk', '.tt', '.trx'];   // .tt: DSI Studio (also .tt.gz)
const VOLUME_TYPES = ['anat', 'label', 'mask'];

function extOf(name) {
  if (/\.tt\.gz$/i.test(name)) return '.tt';
  const i = name.toLowerCase().lastIndexOf('.');
  return i === -1 ? '' : name.toLowerCase().slice(i);
}

// Fallback bundle display name when a manifest doesn't specify one (or
// there's no manifest at all): filename without its directory path or
// .tck/.trk extension. Lives here (not index.html, where it used to be)
// since this is where the actual filename strings are — index.html only
// ever sees entries[i].file as a File OBJECT, not a string, so calling
// this there on the wrong thing would have silently produced
// "[object File]" the one time the fallback branch actually fired.
export function stripPathExt(filename) {
  const base = String(filename).split(/[\\/]/).pop();
  return base.replace(/\.(tck|tck\.dqz|dqz|trk|tt|tt\.gz|trx)$/i, '');
}

// Golden-angle hue rotation, same technique as index.html's
// autoGenerateLut — duplicated here (rather than imported) since
// index.html isn't itself an importable module. Worth consolidating into
// a shared tiny color-utils module if a third place ever needs it.
function hslToRgbHex(h, s, l) {
  const hue2rgb = (p, q, t) => {
    if (t < 0) t += 1; if (t > 1) t -= 1;
    if (t < 1/6) return p + (q - p) * 6 * t;
    if (t < 1/2) return q;
    if (t < 2/3) return p + (q - p) * (2/3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const r = hue2rgb(p, q, h + 1/3), g = hue2rgb(p, q, h), b = hue2rgb(p, q, h - 1/3);
  const toHex = v => Math.round(v * 255).toString(16).padStart(2, '0');
  return '#' + toHex(r) + toHex(g) + toHex(b);
}
const GOLDEN_ANGLE_DEG = 137.50776405003785;

// Default palette when files are dropped together without an index.json.
export function autoBundlePalette(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(hslToRgbHex(((i * GOLDEN_ANGLE_DEG) % 360) / 360, 0.65, 0.55));
  }
  return out;
}

// Accepts a manifest bundle's "color" as either a '#rrggbb' string (passed
// through as-is) or an [r,g,b] array — either 0-255 integers (the common
// "typical 8-bit RGB triple" form, e.g. [45,67,89]) or 0-1 floats; any
// component > 1 is treated as the 0-255 form. Returns a '#rrggbb' string,
// or null if the shape isn't recognized at all.
function normalizeManifestColor(c) {
  if (typeof c === 'string') return c;
  if (Array.isArray(c) && c.length === 3 && c.every(n => typeof n === 'number' && isFinite(n))) {
    const is255 = c.some(n => n > 1);
    const toByte = n => Math.max(0, Math.min(255, Math.round(is255 ? n : n * 255)));
    return '#' + c.map(n => toByte(n).toString(16).padStart(2, '0')).join('');
  }
  return null;
}

// Validates and normalizes a parsed index.json object. Throws a short,
// user-facing string on anything unrecognized rather than failing silently
// — a manifest with a malformed section should be a loud error, not a
// fallback to auto-colors/auto-detection (that fallback is only for
// *missing* manifests). "bundles" and "volumes" are each optional (a
// manifest can describe just tractogram bundles, just anatomy/label/mask
// volumes, or both) but at least one of the two must be present and
// non-empty — an index.json with neither is pointless.
// The optional top-level "view": the opening 3D view, every field optional
// (missing ones come from the automatic choice):
//   bounds: what the view is framed on (and turns around) — either
//           "brain.nii.gz"            a volume file in the drop (its
//                                     non-empty part), or
//           { center: [x, y, z],      world coordinates, mm
//             radius: mm }            the sphere that fills the window
//                                     (either field may be left out)
//   from:   "left" | "right" | "anterior" | "posterior" | "superior" |
//           "inferior" | [x, y, z]  — where the eye is, seen from the centre
//   up:     same choices (default superior; anterior when looking from
//           above or below)
const VIEW_DIRS = ['left', 'right', 'anterior', 'posterior', 'superior', 'inferior'];
function parseManifestView(v) {
  if (v == null) return null;
  if (typeof v !== 'object' || Array.isArray(v)) throw 'index.json "view" must be an object';
  const vec3 = (x, name) => {
    if (!Array.isArray(x) || x.length !== 3 || !x.every(n => typeof n === 'number' && Number.isFinite(n))) throw `index.json view.${name} must be [x, y, z]`;
    return x.slice();
  };
  const dir = (x, name) => {
    if (typeof x === 'string') { if (!VIEW_DIRS.includes(x.toLowerCase())) throw `index.json view.${name} must be one of ${VIEW_DIRS.join(', ')} or [x, y, z]`; return x.toLowerCase(); }
    const d = vec3(x, name);
    if (!(Math.hypot(...d) > 0)) throw `index.json view.${name} must not be [0, 0, 0]`;
    return d;
  };
  const out = {};
  const b = v.bounds;
  if (typeof b === 'string') { if (!b) throw 'index.json view.bounds must name a volume file'; out.boundsFile = b; }
  else if (b != null) {
    if (typeof b !== 'object' || Array.isArray(b)) throw 'index.json view.bounds must be a volume file name or { "center": [x, y, z], "radius": mm }';
    if (b.center != null) out.center = vec3(b.center, 'bounds.center');
    if (b.radius != null) { if (!(typeof b.radius === 'number' && b.radius > 0)) throw 'index.json view.bounds.radius must be a positive number (mm)'; out.radius = b.radius; }
  }
  if (v.from != null) out.from = dir(v.from, 'from');
  if (v.up != null) out.up = dir(v.up, 'up');
  return out;
}

// A Data Package (datapackage.json) as a manifest: its file resources are
// the volumes and tractograms, in order —
//   a volume: a path ending in .nii, .nii.gz, .mif, .webm; "role" (ours):
//     "anat" (default), "label" or "mask" — "label" also when a region
//     table of the package places its regions in it; "labels" (ours): the
//     name of a lookup-table resource (.txt / .lut) for it; "mask" (ours):
//     the name of a volume resource to apply to it as a mask when the
//     package opens (as ANATOMY › apply mask: where the mask is 0, so is
//     the volume); "title": its display name; a label volume also
//     "visible" (ours): true or a list of regions — shown from the start,
//     and "meshes" (ours): the name of a .glb resource with its regions'
//     surfaces (made by atlas_meshes.py);
//   a tractogram: a path ending in .tck, .trk, .dqz, .tt(.gz); "color" (ours), "title";
//     "visible" (ours): false — starts off, and is only read when switched on;
//     "filter_by", "color_by" (ours): FILTER·BY conditions and COLOR·BY on its data fields;
//     its row in a bundle table (bundleTablesOf): its name, color and
//     visibility at the start, and what it can be grouped by;
//   "role": "data" — a .dqz data file of a tractogram; "sidecar" — a
//     volume's JSON sidecar: listed for completeness, paired by the app itself;
//   a markers file: a path ending in .markers.json, or "role": "markers"
//     (ours) with a .json path — a graph file of its own (graph-format.md),
//     its marker sets in this order; "title", "visible" (ours) as for a tractogram;
//   "view" (ours, at the top): the opening view, as in index.json.
// The tables (points, links, regions) are read by graph-io.js as for any
// graph file.
const MARKERS_RE = /\.markers\.json$/i;
export const isMarkersFileName = name => MARKERS_RE.test(String(name));
const VOL_RE = /\.(nii|nii\.gz|mif|mif\.gz|webm)$/i, TRACT_RE = /\.(tck|trk|dqz|tt|tt\.gz|trx)$/i, LUT_RE = /\.(txt|lut)$/i;
export function manifestFromPackage(obj) {
  const res = obj.resources;
  if (!Array.isArray(res)) throw 'datapackage.json: "resources" must be a list';
  // (files by their path, relative to datapackage.json: resolved against the drop by findFile)
  const base = p => String(p).split('/').pop();
  const byName = new Map(res.filter(r => r && r.name).map(r => [r.name, r]));
  const labelVols = new Set(res.filter(r => r && r.geometry && r.geometry.region && r.geometry.region.volume).map(r => r.geometry.region.volume));
  const volumes = [], bundles = [], markers = [];
  const btabOf = bundleTablesOf(res);   // (a bundle table: per tractogram resource its row)
  res.forEach((r, i) => {
    if (!r || typeof r !== 'object') throw `datapackage.json resources[${i}] is not an object`;
    if (typeof r.path !== 'string') return;   // an inline table
    if (r.role === 'data' || r.role === 'sidecar' || /\.glb$/i.test(r.path)) return;   // (a .glb: a label volume's "meshes")   // a .dqz data file (paired with its tractogram by its uuid), a sidecar (paired by name)
    const file = r.path, name = typeof r.title === 'string' ? r.title : null;
    if (r.role === 'markers' || MARKERS_RE.test(file)) {
      if (!/\.json$/i.test(file)) throw `datapackage.json resource "${r.name}": a "markers" resource must be a .json graph file (best: <name>.markers.json)`;
      markers.push({ file, name, visible: r.visible !== false });
      return;
    }
    if (VOL_RE.test(file) || r.role === 'anat' || r.role === 'label' || r.role === 'mask') {
      const type = r.role || (labelVols.has(r.name) ? 'label' : 'anat');
      if (!VOLUME_TYPES.includes(type)) throw `datapackage.json resource "${r.name}": "role" must be one of ${VOLUME_TYPES.join(', ')}`;
      let labels = null;
      if (r.labels != null) {
        const l = byName.get(r.labels);
        if (!l || typeof l.path !== 'string') throw `datapackage.json resource "${r.name}": "labels" must name a lookup-table resource of the package`;
        labels = l.path;
      }
      let mask = null;
      if (r.mask != null) {
        const m = byName.get(r.mask);
        if (!m || typeof m.path !== 'string' || !(VOL_RE.test(base(m.path)) || VOLUME_TYPES.includes(m.role)) || m === r)
          throw `datapackage.json resource "${r.name}": "mask" must name another volume resource of the package (role "mask")`;
        mask = m.path;
      }
      // a label volume: "visible" — true (all its regions), or a list of
      // region values / names / hierarchy groups — shown from the start (in
      // 3D, and filled in the sections); "meshes" — the name of a .glb
      // resource with its regions' surfaces, used instead of building them
      let visible = null, meshes = null;
      if (type === 'label' && r.visible != null && r.visible !== false) {
        if (r.visible !== true && !(Array.isArray(r.visible) && r.visible.every(x => typeof x === 'string' || Number.isFinite(x))))
          throw `datapackage.json resource "${r.name}": "visible" must be true, false or a list of region values or names`;
        visible = r.visible === true ? true : r.visible.slice();
      }
      if (r.meshes != null) {
        const g = byName.get(r.meshes);
        if (!g || typeof g.path !== 'string' || !/\.glb$/i.test(g.path))
          throw `datapackage.json resource "${r.name}": "meshes" must name a .glb resource of the package`;
        meshes = g.path;
      }
      volumes.push({ file, type, name, labels, mask, visible, meshes });
    } else if (TRACT_RE.test(file) || r.role === 'tractogram') {
      let color = null;
      if (r.color != null) { color = normalizeManifestColor(r.color); if (color === null) throw `datapackage.json resource "${r.name}": "color" must be "#rrggbb" or [r, g, b]`; }
      // filter_by / color_by: FILTER·BY conditions and the COLOR·BY of its
      // bundles from the start, on its data fields by name (index.html,
      // applyManifestFieldSettings; see zip-package-spec.md)
      const where = `datapackage.json resource "${r.name}"`;
      let filterBy = null, colorBy = null;
      // "field": a data resource's "name" (its "role": "data" entry in this
      // package) — then fieldFile is that file — or the name in a .dqz header
      const fieldRef = c => {
        const d = byName.get(c.field);
        return d && typeof d.path === 'string' && (d.role === 'data' || /\.dqz$/i.test(d.path)) ? { ...c, fieldFile: d.path } : c;
      };
      if (r.filter_by != null) {
        const list = (Array.isArray(r.filter_by) ? r.filter_by : [r.filter_by]).map(c => c && typeof c === 'object' ? fieldRef(c) : c);
        for (const c of list) {
          if (!c || typeof c !== 'object' || typeof c.field !== 'string') throw `${where}: each "filter_by" condition needs a "field" (a data field's name)`;
          if (c.values == null && c.min == null && c.max == null) throw `${where}: "filter_by" on "${c.field}" needs "values", or "min" and/or "max"`;
          if (c.values != null && !Array.isArray(c.values)) throw `${where}: "filter_by" on "${c.field}": "values" must be a list`;
          for (const k of ['min', 'max']) if (c[k] != null && !Number.isFinite(c[k])) throw `${where}: "filter_by" on "${c.field}": "${k}" must be a number`;
        }
        filterBy = list;
      }
      if (r.color_by != null) {
        const c = r.color_by;
        if (!c || typeof c !== 'object' || typeof c.field !== 'string') throw `${where}: "color_by" needs a "field" (a data field's name)`;
        for (const k of ['from', 'to']) if (c[k] != null && !Number.isFinite(c[k])) throw `${where}: "color_by": "${k}" must be a number`;
        colorBy = fieldRef(c);
      }
      // its row in a bundle table: name, color and start visibility from it
      const hit = btabOf.get(r.name);
      let visible = r.visible !== false, dim = false, label = name;
      if (hit) {
        const { row, btab } = hit, st = btab.style;
        const txt = k => (k && row[k] != null && String(row[k]).trim() !== '' ? String(row[k]).trim() : null);
        const nm = txt(st.name_column), side = txt(btab.sideCol);
        if (nm) label = side ? nm + ' (' + side + ')' : nm;
        const c = txt(st.color_column);
        if (c) { const cc = normalizeManifestColor(c); if (cc) color = cc; }
        if (st.opacity_column) {
          const o = +txt(st.opacity_column);
          const op = Number.isFinite(o) ? Math.min(1, Math.max(0, o)) : 0;
          visible = op > 0; dim = op > 0 && op < 0.9;
        }
      }
      bundles.push({ file, color, name: label, visible, dim, row: hit ? hit.row : null, btab: hit ? hit.btab : null, filterBy, colorBy });
    }
  });
  let view = null;
  try { view = parseManifestView(obj.view); } catch (e) { throw String(e).replace(/^index\.json/, 'datapackage.json'); }
  return { type: 'datapackage', version: 1, bundles, volumes, markers, view, package: obj };
}

// BUNDLE TABLES: a table resource with "geometry": { "bundle": { "tractogram":
// "<column>" } } — one row per tractogram resource, that column holding the
// resource's "name"; its other columns describe the bundle (pathway, side,
// origin, target, system …) and its "style" names how to show it
// (name_column, color_column, opacity_column, group_by, flatten_by; as a
// region table's). Inline "data" only (rows as lists under a header row, or
// as objects). → Map resource name → { row: { column: value }, btab }.
function bundleTablesOf(res) {
  const out = new Map();
  for (const t of res) {
    const g = t && t.geometry && t.geometry.bundle;
    if (!g) continue;
    const where = `datapackage.json table "${t.name}"`;
    if (typeof g.tractogram !== 'string') throw `${where}: geometry.bundle.tractogram must name the column holding the tractogram resources' names`;
    if (!Array.isArray(t.data)) { console.warn(`${where}: a bundle table is read from inline "data" only (for now) — not used`); continue; }
    const fields = t.schema && Array.isArray(t.schema.fields) ? t.schema.fields.map(f => f && f.name) : null;
    let cols, rows;
    if (t.data.length && Array.isArray(t.data[0])) {
      const head = t.data[0].map(String);
      const isHead = fields ? head.join('\u0000') === fields.join('\u0000') : true;
      cols = isHead ? head : fields;
      rows = (isHead ? t.data.slice(1) : t.data).map(a => Object.fromEntries(cols.map((c, j) => [c, a[j]])));
    } else { rows = t.data.filter(o => o && typeof o === 'object'); cols = fields || [...new Set(rows.flatMap(Object.keys))]; }
    if (!cols.includes(g.tractogram)) throw `${where}: geometry.bundle.tractogram "${g.tractogram}" is not a column`;
    const style = t.style && typeof t.style === 'object' ? t.style : {};
    const pk = t.schema && Array.isArray(t.schema.primaryKey) ? t.schema.primaryKey.map(String) : (t.schema && typeof t.schema.primaryKey === 'string' ? [t.schema.primaryKey] : []);
    const fld = t.schema && Array.isArray(t.schema.fields) ? t.schema.fields : [];
    // values of a column in their order: its categories, then the rest A–Z
    // (numbers in a value by their size: BA4 before BA11)
    const order = {};
    for (const c of cols) {
      const f = fld.find(x => x && x.name === c), cats = f && Array.isArray(f.categories) ? f.categories.map(x => x && typeof x === 'object' ? x.value : x).map(String) : [];
      const rest = [...new Set(rows.map(r => r[c]).filter(v => v != null && v !== '').map(String))].filter(v => !cats.includes(v))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
      order[c] = [...cats, ...rest];
    }
    // the side column: flatten_by if it is one, else a column named hemi / side / hemisphere
    const sideCol = [style.flatten_by, 'hemi', 'hemisphere', 'side'].find(c => c && cols.includes(c)) || null;
    const btab = { name: t.name, title: t.title || t.name, cols, rows, style, pk, order, sideCol, tractCol: g.tractogram };
    for (const r of rows) {
      const k = r[g.tractogram];
      if (k == null || k === '') continue;
      if (out.has(String(k))) console.warn(`${where}: tractogram "${k}" has more than one row — the first is used`);
      else out.set(String(k), { row: r, btab });
    }
  }
  return out;
}

export function parseManifest(obj) {
  if (obj && typeof obj === 'object' && Array.isArray(obj.resources)) return manifestFromPackage(obj);
  if (!obj || typeof obj !== 'object') throw 'index.json is not a JSON object';
  if (typeof obj.type !== 'string' || !obj.type.startsWith(MANIFEST_TYPE)) throw `index.json "type" must start with "${MANIFEST_TYPE}"`;
  if (typeof obj.version !== 'number') throw 'index.json missing numeric "version"';
  if (obj.version > MANIFEST_VERSION) throw `index.json version ${obj.version} is newer than this app supports (max ${MANIFEST_VERSION})`;
  if (obj.bundles != null && !Array.isArray(obj.bundles)) throw 'index.json "bundles" must be an array';
  if (obj.volumes != null && !Array.isArray(obj.volumes)) throw 'index.json "volumes" must be an array';

  const bundles = (obj.bundles || []).map((b, i) => {
    if (!b || typeof b.file !== 'string') throw `index.json bundles[${i}] missing "file"`;
    let color = null;
    if (b.color != null) {
      color = normalizeManifestColor(b.color);
      if (color === null) throw `index.json bundles[${i}].color must be a "#rrggbb" string or a [r,g,b] array`;
    }
    return { file: b.file, color, name: typeof b.name === 'string' ? b.name : null, visible: b.visible !== false };
  });

  // "labels" (optional) names another file in the same drop — a LUT to
  // associate with THIS volume specifically, resolved (and checked for
  // presence) by resolveManifestVolumes below, not here — parseManifest
  // only validates shape, the same division of labor as "bundles".
  const volumes = (obj.volumes || []).map((v, i) => {
    if (!v || typeof v.file !== 'string') throw `index.json volumes[${i}] missing "file"`;
    const type = v.type == null ? 'anat' : v.type;
    if (!VOLUME_TYPES.includes(type)) throw `index.json volumes[${i}].type must be one of ${VOLUME_TYPES.join(', ')}`;
    if (v.labels != null && typeof v.labels !== 'string') throw `index.json volumes[${i}].labels must be a filename string`;
    return { file: v.file, type, name: typeof v.name === 'string' ? v.name : null, labels: v.labels || null };
  });

  if (bundles.length === 0 && volumes.length === 0) throw 'index.json must specify at least one of "bundles" or "volumes"';

  return { type: obj.type, version: obj.version, bundles, volumes, view: parseManifestView(obj.view) };
}

// Given a raw drop's file list (plain array, already stripped of
// directories etc.), decides whether this is a "bundle drop": more than
// one tractogram file, or exactly one tractogram file alongside an
// index.json. A single loose .tck/.trk with no manifest is NOT a bundle
// drop — that's the existing single-file path, unchanged.
//
// Returns null if this isn't a bundle drop, otherwise
// { tractFiles: File[], manifestFile: File|null }
export function detectBundleDrop(files) {
  const tractFiles = files.filter(f => TRACT_EXTS.includes(extOf(f.name)));
  const manifestFile = files.find(f => f.name.toLowerCase() === PACKAGE_FILENAME) || files.find(f => isManifestName(f.name)) || null;   // datapackage.json first
  if (tractFiles.length === 0) return null;
  if (tractFiles.length === 1 && !manifestFile) return null; // ordinary single-file load
  return { tractFiles, manifestFile };
}

// Zip unpacking now lives in file-opener.js's MultiFileOpener.filesFromZip
// — a dropped .zip can carry an anatomy and/or LUT alongside bundle
// files, which this module (deliberately scoped to just tractogram
// bundles) has no business knowing about. detectBundleDrop above is
// still the single place that decides tract-file grouping, called by
// MultiFileOpener after it's unpacked whatever needed unpacking.

// Resolves { tractFiles, manifestFile } into a final per-file color list,
// reading and validating the manifest if present, falling back to the
// auto-generated palette otherwise. Files named in the manifest but not
// present in the drop are reported, not silently dropped.
export async function resolveBundleColors({ tractFiles, manifestFile }) {
  const fileFor = ref => findFile(tractFiles, ref, manifestFile);   // (by path from the manifest, else by name)
  if (!manifestFile) {
    const colors = autoBundlePalette(tractFiles.length);
    return {
      manifest: null,
      entries: tractFiles.map((f, i) => ({ file: f, color: colors[i], name: stripPathExt(f.name) })),
    };
  }
  const text = await manifestFile.text();
  let raw;
  try { raw = JSON.parse(text); } catch (e) { throw manifestFile.name + ' is not valid JSON: ' + e; }
  const manifest = parseManifest(raw);
  // Streamline files in the drop that the manifest doesn't list are loaded
  // too, after the listed ones, named after their file and colored from the
  // same automatic palette (continuing after the listed bundles' slots).
  const listed = new Set(manifest.bundles.map(b => fileFor(b.file)).filter(Boolean));
  const extra = tractFiles.filter(f => !listed.has(f));
  const autoColors = autoBundlePalette(manifest.bundles.length + extra.length);
  const missing = [];
  const entries = manifest.bundles.map((b, i) => {
    const f = fileFor(b.file);
    if (!f) missing.push(b.file);
    // f.name would throw mid-map if f is missing — fall back to b.file
    // itself (already a plain string) rather than assuming f exists;
    // the missing-file throw below still fires either way, this just
    // avoids a raw TypeError pre-empting that nicer, user-facing message.
    return { file: f, color: b.color || autoColors[i], name: b.name || stripPathExt(f ? f.name : b.file), visible: b.visible !== false,
             dim: !!b.dim, row: b.row || null, btab: b.btab || null,
             filterBy: b.filterBy || null, colorBy: b.colorBy || null };
  });
  if (missing.length) throw `${manifest.type === 'datapackage' ? 'datapackage.json' : 'index.json'} references file(s) not present in the drop: ${[...new Set(missing)].join(', ')}`;
  extra.forEach((f, j) => entries.push({ file: f, color: autoColors[manifest.bundles.length + j], name: stripPathExt(f.name) }));
  return { manifest, entries };
}

// Resolves manifest.volumes (if any) against the files actually present
// in the drop — mirrors resolveBundleColors' shape/behavior: throws a
// short, user-facing string listing any referenced file (volume or its
// "labels" LUT) that isn't present, rather than silently dropping it.
// "files" is the drop's full flat file list (not just tractogram files —
// volumes/LUTs are elsewhere in the same drop/zip). Returns [] if the
// manifest has no "volumes" section at all.
export function resolveManifestVolumes(manifest, files, manifestFile = null) {
  const volumes = manifest && manifest.volumes;
  if (!volumes || !volumes.length) return [];
  const fileFor = ref => findFile(files, ref, manifestFile);   // (by path from the manifest, else by name)
  const missing = [];
  const resolved = volumes.map(v => {
    const file = fileFor(v.file);
    if (!file) missing.push(v.file);
    let lutFile = null;
    if (v.labels) {
      lutFile = fileFor(v.labels);
      if (!lutFile) missing.push(v.labels);
    }
    let maskFile = null;   // (datapackage.json only)
    if (v.mask) {
      maskFile = fileFor(v.mask);
      if (!maskFile) missing.push(v.mask);
    }
    let meshesFile = null;   // (datapackage.json only)
    if (v.meshes) {
      meshesFile = fileFor(v.meshes);
      if (!meshesFile) missing.push(v.meshes);
    }
    return { file, type: v.type, name: v.name || (file ? stripPathExt(file.name) : v.file), lutFile, maskFile,
             visible: v.visible || null, meshesFile };
  });
  if (missing.length) throw `${manifest.type === 'datapackage' ? 'datapackage.json' : 'index.json'} references file(s) not present in the drop: ${[...new Set(missing)].join(', ')}`;
  return resolved;
}
