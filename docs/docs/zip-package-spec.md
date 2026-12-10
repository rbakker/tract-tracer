# Packaging data for tractogram.observer: the zip and its manifest

This brief describes how to build a `.zip` that the app opens in one go. The
zip can be dropped on the page, picked with LOAD…, or opened from a URL
(`index.html?load=https://host/subject.zip`). A `?load=` path without
`https://` is read from the data host, data.tractogram.observer
(`?load=FOCUS_atlas/focus_atlas_200um.zip`); one starting with `/` or `./`
from the app's own site. It covers:

- the files that can go in the zip;
- the manifest, `datapackage.json`;
- what happens on load.

The older manifest, `index.json`, is still read. It is described at the end
and gets no new features.

## The zip

- **Folders.** A file is known by its path in the zip. Files of the same
  name in different folders are different files, and lists tell them apart
  by the end of their paths (`left/IMG_0001.jpg`, `right/IMG_0001.jpg`).
  - A resource `path` is relative to `datapackage.json` (or to the markers
    file that names it). A bare file name also works when that name is
    unique in the zip, or when exactly one file of that name is in the
    referring file's own folder.
  - A sidecar, a gradient table (`.bval`/`.bvec`), a lookup table named
    after its volume and a `.photo.json` are paired with the file of the
    same name in their own folder first.
  - A zip of a folder (`sub-01/…`) works, and so does a dropped folder.
  - So does a zip re-packed by macOS or a share service: `__MACOSX/`, `._*`,
    `.DS_Store`, `Thumbs.db` and `desktop.ini` are skipped.
- **Compression.** Store files that are already compressed (`.nii.gz`,
  `.webm`, `.tt.gz`, `.dqz`, `.trx`) without compressing them again (ZIP_STORED).
  Deflate the text files: the manifest, lookup tables, CSV tables and JSON
  sidecars.
- **Without a manifest** the zip still loads:
  - every volume is listed, and label volumes are recognized from their
    values;
  - lookup tables are paired by name (see *Lookup tables*);
  - streamline files are loaded as bundles with automatic colours.

  The manifest adds display names, explicit roles, lookup-table and mask
  pairing, the load order, colours, the opening view, tables, and credit for
  the data.

### Files the app reads

| file | what |
|---|---|
| `*.nii`, `*.nii.gz` | NIfTI-1 volumes: scans, label volumes, masks, probability maps |
| `*.mif` | MRtrix volumes |
| `*.webm` + `*.webm.json` | an image volume as video, with its sidecar (see below) |
| `*.json` next to a volume | its BIDS sidecar (`sub-01_dwi.json` for `sub-01_dwi.nii.gz`) |
| `*.bval`, `*.bvec` | a DWI series' gradient table (FSL), paired by name |
| `*.txt`, `*.lut`, `*_dseg.tsv` | lookup tables for label volumes (FreeSurfer, ITK-SNAP, BIDS) |
| `*.glb` | a label volume's region surfaces (binary glTF; see `meshes`) |
| `*.tck`, `*.trk`, `*.dqz`, `*.tt`, `*.tt.gz`, `*.trx` | streamlines: MRtrix, TrackVis, compressed `.tck`, DSI Studio, TRX |
| `*.dqz` (data) | per-point or per-streamline data of a `.dqz` tractogram |
| `*.markers.json` | a markers file: a graph file of its own (points, links, regions; see `graph-format.md`) |
| `*.csv`, `*.tsv` | tables of the manifest or of a markers file (points, links, regions) |
| `*.jpg`, `*.jpeg`, `*.png` + `*.photo.json` | a photo of the exposed brain and its registration (TOOLS › Photo to surface; `tools.md`) |
| `datapackage.json` | the manifest (exactly this name) |
| `index.json` | the older manifest (exactly this name) |

## The manifest: `datapackage.json`

The manifest is a **[Data Package](https://datapackage.org/)**, the open
standard of the Frictionless Data project. Its `resources` list the files of
the zip, **in load order**, and can also hold tables. The standard allows
extra properties, which its tools ignore; this app's own are marked
**ours** below. The tables themselves (points, links, an atlas's regions
and their hierarchy) are described in `graph-format.md`; they can be in the
manifest or, better for anything more than a few points, in a markers file
of their own (see *A markers file*).

```json
{
  "name": "sub-01",
  "title": "Subject 01",
  "space": "MNI152NLin2009cAsym",
  "licenses": [{ "name": "CC-BY-4.0", "path": "https://creativecommons.org/licenses/by/4.0/" }],
  "resources": [
    { "name": "t1",        "path": "sub-01_T1w.nii.gz",       "role": "anat",  "title": "T1w", "mask": "brainmask" },
    { "name": "brainmask", "path": "sub-01_brainmask.nii.gz", "role": "mask",  "title": "brain mask" },
    { "name": "vessels",   "path": "sub-01_vessels.nii.gz",   "role": "anat",  "title": "vessel probability" },
    { "name": "aparc",     "path": "sub-01_aparc.nii.gz",     "role": "label", "title": "Desikan-Killiany", "labels": "aparc-lut" },
    { "name": "aparc-lut", "path": "sub-01_aparc_lut.txt" },
    { "name": "af-l",      "path": "AF_L.tck.dqz", "title": "arcuate fasciculus, left", "color": "#e04030" },
    { "name": "af-l-fa",   "path": "AF_L.tck.fa.dqz", "role": "data" },
    { "name": "cst-l",     "path": "CST_L.tt.gz",  "title": "corticospinal tract, left", "visible": false },
    { "name": "contacts",  "path": "sub-01_contacts.markers.json", "title": "electrode contacts" }
  ],
  "view": { "bounds": "sub-01_T1w.nii.gz", "from": "left", "up": "superior" }
}
```

### Top level

| key | from | meaning |
|---|---|---|
| `resources` | standard | the files and tables, **in load order** (required) |
| `name`, `title`, `description` | standard | the package's identifier, display name and description |
| `sources`, `licenses`, `contributors`, `id`, `version`, `created`, `homepage` | standard | credit for the data: see *Attribution* |
| `citation` | **ours** | the preferred citation, as text |
| `space` | **ours** | the coordinate space of the whole package (see *Space*) |
| `view` | **ours** | the opening 3D view (see *View*) |

### A volume

A resource whose `path` ends in `.nii`, `.nii.gz`, `.mif` or `.webm`.

| key | from | meaning |
|---|---|---|
| `name` | standard | its identifier, for references from other resources |
| `path` | standard | the file in the zip |
| `title` | standard | display name (default: the file name without its extension) |
| `role` | **ours** | `"anat"` (default), `"label"` or `"mask"`; also `"label"` when a region table places its regions in it |
| `labels` | **ours** | the `name` of the lookup-table resource for **this** volume (with `"label"`) |
| `mask` | **ours** | the `name` of a mask volume of the package, applied to this volume from the start |
| `visible` | **ours** | a label volume: `true`: in use, all its regions shown from the start (see below) |
| `meshes` | **ours** | a label volume: the `name` of a `.glb` resource with its regions' surfaces (see below) |
| `space` | **ours** | its coordinate space, if it differs from the package's |

The roles:

- `"anat"`: an image volume. It can be a scan, a colour (RGB / DEC) volume,
  or a probability or vessel map (any scalar volume, including an
  isosurface input).
- `"label"`: a label volume, listed under parcellation **and**
  segmentation. Give it a lookup table with `labels`; without one it gets
  automatic colours.
- `"mask"`: a mask. It is loaded as an ordinary scalar volume and can be
  applied to any volume (ANATOMY › apply mask, rule "is not 0"). A mask
  volume is not the first volume shown when there is another.

**`mask`: a default mask.** The volume opens with that mask already
applied, as if it had been picked under ANATOMY › apply mask: where the
mask is 0, the volume counts as 0. This way a zip with a full-head scan and
a brain mask opens showing the brain. The user can switch the mask off or
choose another. The mask and the volume only need to share world space,
not the same grid. Several volumes can share one mask.

A **fuzzy mask** gives a smooth edge instead of the mask's voxel steps:
a probability map such as TemplateFlow's `*_desc-brain_probseg.nii.gz`,
or a smoothed binary mask. Each voxel then weighs by the mask's value, and
the edge lies where the mask is 0.5. A mask is taken as fuzzy when it isn't
a label volume and its values are 0–1 with values in between, or when its
name says so (`probseg`, `prob`, `probability`, `fuzzy`, `soft` as a word
part) — then 0 to its maximum, the edge at half of it. Any other mask is
"not 0".

**`visible`: shown from the start** (label volumes). `true`: it becomes
the label volume the app works with (as if chosen under PARCELLATION),
with all its regions shown: as surfaces in 3D, and filled in the sections.
`false` is the same as leaving it out. *Which* regions start shown, and
solid or glass, is the region table's: its `style.opacity_column`
(`graph-format.md` › *Geometry*) — a table with such a column needs no
`visible` here. (A list of regions here is no longer read: the console
says so.)

**`meshes`: region surfaces made beforehand** (label volumes). Without
them the app builds each region's surface in the browser when it is first
shown, which takes a while for a whole atlas. A `.glb` file (binary glTF)
with the surfaces makes them appear at once:

```json
{ "name": "atlas",        "path": "atlas_dseg.nii.gz", "role": "label",
  "labels": "atlas-lut",  "meshes": "atlas-meshes", "visible": true },
{ "name": "atlas-meshes", "path": "atlas_dseg.glb", "mediatype": "model/gltf-binary" }
```

`atlas_meshes.py` makes the file from the label volume (smoothed, with
fewer triangles, small islands removed) and can add both entries to the
`datapackage.json`:

```
python atlas_meshes.py atlas_dseg.nii.gz --lut atlas_dseg.txt --package datapackage.json --visible
```

The file holds one mesh per region. The region's label value is in the
node's `extras` (`{"label": 17}`) or is the node's name. The vertices are in
world mm, the label volume's voxel-to-world matrix applied (sform, else
qform). It records the volume it was made from
(`asset.extras["tractogram.observer"]`: `file`, `shape`, `affine`). When
those don't match the label volume, the app warns in the console and
builds the regions itself. A region the file doesn't have is also built.
The file's surfaces are used with the regions' default surface (smooth).
With *voxels* chosen, the app builds them.

A `.glb` not named by `meshes` goes with the label volume of the same name
(`atlas_dseg.glb` or `atlas_dseg.meshes.glb` ↔ `atlas_dseg.nii.gz`).

### A tractogram

A resource whose `path` ends in `.tck`, `.trk`, `.dqz`, `.tt`, `.tt.gz` or `.trx`.

| key | from | meaning |
|---|---|---|
| `title` | standard | display name of the bundle (default: the file name) |
| `color` | **ours** | `"#rrggbb"` or `[r, g, b]` (0–255 or 0–1) |
| `visible` | **ours** | `false`: starts off, and is read only when switched on |
| `filter_by` | **ours** | FILTER·BY conditions from the start, on its data fields (see below) |
| `color_by` | **ours** | COLOR·BY from the start: one of its data fields (see below) |

`visible: false` is for large sets, such as a tract atlas of 80 bundles:
the package opens quickly with a few bundles on, and the rest are read on
demand.

`filter_by` and `color_by` name one of the tractogram's `.dqz` data fields
in `field`: best by the `name` of its resource in this package (its
`"role": "data"` entry, as `"labels"` and `"mask"` name theirs), or else
by the `name` in its `.dqz` header, the name the app shows. Once the fields are
attached, they become ordinary settings of each of the tractogram's
bundles: shown in its » menu, editable, removable. A field the tractogram
doesn't have gives a warning in the console and is skipped.

```json
{
  "name": "slf2-L",
  "path": "sub-AW177_SLF2_L_Finsler.tck.dqz",
  "title": "SLF-2 left (Finsler)",
  "filter_by": [
    { "field": "slf2-l-finsler", "min": 0.3 },
    { "field": "slf2-l-wm", "values": ["accept"] }
  ],
  "color_by": { "field": "slf2-l-fod", "map": "viridis", "from": 0, "to": 1 }
},
{ "name": "slf2-l-finsler", "path": "sub-AW177_SLF2_L_Finsler.tck.finsler.dqz", "role": "data" },
{ "name": "slf2-l-wm", "path": "sub-AW177_SLF2_L_Finsler.tck.wm.dqz", "role": "data" },
{ "name": "slf2-l-fod", "path": "sub-AW177_SLF2_L_Finsler.tck.fod.dqz", "role": "data" }
```

`filter_by`: one condition or a list of them, all of which a streamline
must meet (AND):

| key | meaning |
|---|---|
| `field` | the data field: its resource's `name`, or its header's `name` (required) |
| `min`, `max` | a number: keep values from `min` up to `max`, both included; either may be left out (open at that side) |
| `values` | a category: the values to keep, by legend name (`"accept"`) or code (`1`); without it, `min`/`max` select codes |
| `use` | a value per point: `"min"`, `"mean"` (default) or `"max"` per streamline for a number; `"any"` (default: at one or more points) or `"all"` (at every point) for a category |

`color_by`:

| key | meaning |
|---|---|
| `field` | the data field: its resource's `name`, or its header's `name` (required) |
| `map` | a colormap by its name as COLOR·BY lists it (e.g. `"viridis"`), or `"file"` for the field's own legend; default: the legend if it has one, else jet |
| `from`, `to` | the window: the values at the colormap's two ends; default: the field's range. Parts outside it are dimmed |

**Missing values (NaN, ±Infinity)** in a data field count as *no value*,
the same in the app as through `filter_by` and `color_by`:

- **FILTER·BY, a number:** a streamline without a value fails the
  condition and is hidden. Per point, `min`/`mean`/`max` use only the
  points that have a value. A streamline with none fails.
- **FILTER·BY, a category:** "no value" is never one of the values to keep.
  Per point, `any` needs at least one point with a kept value; `all` fails
  at any point without a value. The value list and its counts leave
  missing values out.
- **FILTER·BY, a field a bundle doesn't have:** the condition doesn't apply
  to that bundle (in a parent row's conditions, for instance).
- **COLOR·BY, a number:** parts without a value count as outside the
  window, so they're dimmed (3D › dimming).
- **COLOR·BY, a category:** a missing value, like a code the legend doesn't
  list, gets the legend's fallback grey.
- **The value range** (COLOR·BY's default window, FILTER·BY's sliders)
  leaves missing values out.
- **HIERARCHY / GROUP·BY:** a category's missing value becomes a group of
  its own, named after the field ("wm NaN").

Categories are best stored as integers (`uint8`, `int16`, …), where no
value can be missing. Give "not applicable" its own code and legend entry
instead (e.g. `{"value": 255, "name": "n/a"}`).

### A markers file

A resource whose `path` ends in `.markers.json` (or **ours**
`role: "markers"` with any `.json` path): a graph file of its own
(`graph-format.md`) — a Data Package with its own tables, which can be
CSV files next to it in the zip, and its own title, description and
attribution. Each of its point tables is a marker set in MARKERS.

| key | from | meaning |
|---|---|---|
| `name` | standard | its identifier |
| `path` | standard | the file in the zip |
| `title` | standard | the name of its marker set (with several point tables: put before each table's name) |
| `role` | **ours** | `"markers"`; needed only when the name doesn't end in `.markers.json` |
| `visible` | **ours** | `false`: the marker set starts switched off |

The marker sets load in this order: the manifest's own tables first, then
the markers files as listed, then any other markers files in the zip.
Those are read too, unlisted: a `.json` with a table in space is
recognized by its content, a `.markers.json` always (an error in it is
reported). Name markers files `<name>.markers.json`: a plain
`sub-01_T1w.json` next to `sub-01_T1w.nii.gz` is taken as that volume's
sidecar.

### Other resources

| resource | keys |
|---|---|
| a lookup table: `path` ending in `.txt`, `.lut`, `.tsv` | named by a volume's `labels` |
| a `.dqz` data file | **ours** `role: "data"`: not a tractogram; it is paired with its tractogram by its uuid |
| a volume's JSON sidecar | **ours** `role: "sidecar"`: listed for completeness; it is paired by name |
| a table (points, links, regions) | inline `data` or a CSV `path`; see `graph-format.md` (or put it in a markers file) |

A package without any table in space is a manifest only, and is not read as
a graph file.

### Space

**ours** `space`, on the package or on a resource (a resource's own wins),
names the coordinate space its positions are in. Use a
[TemplateFlow](https://www.templateflow.org) identifier where one exists:

- `MNI152NLin2009cAsym` (fMRIPrep);
- `MNI152NLin2009bAsym` (Lead-DBS);
- `MNI152NLin2009aAsym` (DSI Studio's HCP-1065 atlas);
- `MNI152NLin6Asym` (FSL).

Otherwise use a word of your own, such as `"native"` or `"sub-01"`.

- No transformation is applied.
- The space is shown in the item's ⓘ.
- A package in the same space as one loaded can be added to it (see
  *Packages that belong together*). Loading files in a space that doesn't
  line up with one still loaded gives a warning, once the drop is read.
  The ICBM 2009 a, b and c versions count as one space:
  they line up to within about a millimetre.

### View

**ours** `view`, every field optional:

| key | value |
|---|---|
| `bounds` | what the view frames and turns around: a volume file name (its non-empty part), or `{ "center": [x, y, z], "radius": mm }` in world coordinates (either field may be left out) |
| `from` | where the eye is, seen from the centre: `"left"`, `"right"`, `"anterior"`, `"posterior"`, `"superior"`, `"inferior"`, or `[x, y, z]` |
| `up` | the same choices; default `"superior"` (`"anterior"` when looking from above or below) |

### Attribution

Data copied from elsewhere keeps its credit through the standard Data
Package properties: `sources`, `licenses`, `contributors`, `id`, and
**ours** `citation`. They go on the package and on each resource. The
viewer shows them in an item's ⓘ, the item's own first, then its package's,
with links. A package that has any of them (its terms) also gets the
**ⓘ tab**: the first tab of the left column, opened when the package is
loaded — an invitation to the data, per package:

1. its `title`;
2. what to explore: its **`highlights`** (ours), else one line per kind of
   data ("Explore 165 brain structures", "… fibre bundles", "… markers"),
   each a link to its place in the tabs;
3. its `description`, as the introduction — Markdown (as the Data Package
   standard allows): paragraphs, `#` headings, lists, `**bold**`,
   `*italic*`, `` `code` ``, `[links](https://…)`;
4. "Please cite": its `citation`, with a copy button (a DOI in it links to
   doi.org);
5. **Terms of use »** (folded): its licenses, sources, contributors (a
   contributor's `email` as a mail link), `homepage`, `id`, `version`; then
   "Also included": the resources with terms of their own — those with the
   same `licenses`, `citation`, `sources` and `contributors` merged into
   one entry, named after their first source's `title` (so give the files
   of one third-party source the same terms, to the letter);
6. **Release notes »** (folded): the package's `README.md` (or `README`,
   `README.txt`), next to `datapackage.json`, as Markdown — how the data
   were converted, what changed.

A package without terms gets no ⓘ tab.

```json
"highlights": [
  { "text": "Explore {count} subcortical structures, from thalamic nuclei to nigrosomes", "show": "focus-labels" },
  { "text": "Follow {bundle_count} curated fibre pathways", "show": "tracts" },
  { "text": "Zoom into the 100 µm ex-vivo template", "show": "template" }
]
```

`show` (optional): a resource's `name` — a label volume opens under
PARCELLATION (and is put in use), an image volume is shown (IMAGE VOLUME), a
tractogram or markers file opens its tab — or `"regions"`, `"tracts"`,
`"markers"`. In `text`, counted from what is loaded: `{count}` (of the
line's `show`), `{region_count}`, `{bundle_count}`, `{streamline_count}`,
`{marker_count}`; another `{…}` stays as written (and the console says so).

The tab lists the packages with files still loaded. See *Attribution* in `graph-format.md` for the details and the
mapping from a BIDS `dataset_description.json`.

### Validation

The manifest is checked strictly. Each of these gives an error that names
the problem:

- a wrong shape or an unknown `role`;
- a `labels` or `mask` that doesn't name a resource of the right kind;
- a file that isn't in the zip;
- a `view.bounds` that isn't in the zip.

The user can then cancel, or continue without the manifest's guidance and
use the automatic classification described above.

## What happens on load

### Volumes

The ANATOMY tab has four roles, each a pull-down of the loaded volumes:

| role | listed volumes | chosen at load |
|---|---|---|
| **Image volume** (raymarched in 3D, shown in the sections) | all | the **first** volume in manifest order that isn't a label or mask volume (by `role`, or by a name containing `seg`, `aseg`, `aparc`, `dseg`, `label(s)`, `mask`, `parc`, `parcellation`, `atlas` or `wmparc` as a word part) |
| **Parcellation** (region names, outlines, region meshes) | label volumes | the first label volume **with** a lookup table |
| **Segmentation** (a second label volume, meshes in 3D only) | label volumes | none: picked by the user |
| **Isosurface overlay** (a scalar volume as a surface at a level, also filled in the 2D sections) | all non-label volumes | none: picked by the user |

So:

- **Put the main scan first,** and give it its brain mask with `mask`.
- **Put the main parcellation first among the label volumes,** with its
  lookup table.
- **Segmentation and the isosurface overlay can't be preset yet.** Name and
  order those volumes so the user finds them easily, for example "tumour"
  and "vessel probability".
- **An isosurface input is an `"anat"` volume:** a probability or vessel
  map, 0–1 or any range.
  - Its level starts at half the 99th percentile of its values above zero,
    and the user adjusts it.
  - Keep it as `.nii.gz`: lossy video changes values, and the surface
    follows them exactly.

### Streamlines

- The tractograms become one bundle each, in manifest order, with their
  `title` and `color`.
- `.dqz` data files attach to their tractogram and appear as its fields.
- How many streamline points are read is capped by the CPU tier (3D ›
  HARDWARE): 75 million, 300 million or 1.2 billion. When a load holds
  more, every n-th streamline is read. The n is the same for all files of
  the load, and the streamline count says "thinned".

### Packages that belong together

A pipeline can write several packages for one dataset, for example a main
package and a second one with extra tractograms or data files. Each keeps
its own copy of the anatomy, so each also opens on its own. When a zip with
volumes is dropped while something is loaded:

- **Same zip file name as one loaded:** a new version of it. It replaces
  everything.
- **In the same space as a package still loaded:** the `space` named in
  its `datapackage.json` (the package, or a resource of it) or in one of its
  graph files matches the space of a loaded package. The ICBM 2009 a, b and
  c versions count as one space. The app asks **Add** or **Replace**. Add
  loads only what is new and leaves out every file that is already loaded
  (same name and size): volumes, lookup tables, tractograms, `.dqz` files,
  markers. The view and the shown volume stay as they are. A new `.dqz`
  file attaches to a loaded tractogram by its uuid, as usual.
- **Otherwise:** another space, or no space named on either side: a
  different dataset. It replaces everything, without asking.

So, for packages meant to be added together:

- **Give them the same `space`.**
- **Give the zips different file names.**
- **Copy shared files unchanged.** Same name and same bytes. A volume
  written again, even with identical voxels, can differ in size once
  compressed. It then loads twice.

## Lookup tables

A label volume's lookup table is found by the first rule that applies:

1. a region table in the manifest places its regions in that volume
   (`geometry.region.volume`, `graph-format.md` › *Geometry*): its names,
   colours and hierarchy win over any other lookup table;
2. the manifest names it in that volume's `labels`;
3. its name without extension equals the volume's name without extension
   (`brain_seg.txt` ↔ `brain_seg.nii.gz`);
4. otherwise the user is asked.

With rule 1 or 2 the choice is the manifest's: the volume's settings show
no lookup-table selector. A plain lookup table that a region table
overrules may stay in the package (other software can read it) or be
left out, with the volume's `labels`.

Formats:

- a FreeSurfer colour LUT: `index name r g b a`, one region per line, `#`
  comments, `r g b` 0–255;
- an ITK-SNAP label description file;
- a BIDS segmentation lookup table, `*_dseg.tsv`: tab-separated, with a
  header row of the official columns only. `index` and `name` are
  required; `abbreviation`, `color` (`#rrggbb`) and `mapping` are optional,
  and `n/a` means no value. A row without a colour gets an automatic one
  (index 0: black). `mapping` is read but not used. A `.tsv` with this
  header is taken as a lookup table, unless a package in the drop declares
  it a table.

A lookup table has no hierarchy, but some structure is read from the
region names. A name with `|` is read as a path, and sides come from names
such as `Left-…` and `ctx-lh-…`. For a real hierarchy, give the label volume
a region table in the manifest (`graph-format.md`, *Geometry*).

## The `.webm` volume format, briefly

A **lossy, compact** way to ship an **image volume** (T1, T2, colour DEC):
the volume as a VP9 video in a WebM container, one frame per coronal
section, plus a small JSON sidecar. It's much smaller than `.nii.gz`, and
the browser decodes it natively.

- **Two files:** `<name>.webm` and `<name>.webm.json` (`<name>.json` is
  also accepted). A `.webm` without its sidecar is refused.
- **Video:**
  - pixel format `gbrp` (no YUV conversion);
  - frame 0 is the most anterior section; row 0 is superior; column 0 is
    the subject's right;
  - **scalar values** are in the green channel, 8 bits, windowed to the
    volume's full range;
  - **colour volumes** use R, G and B directly.
- **Sidecar:**
  - `shape`: `[columns, frames, rows]`;
  - `channels`: 1 or 3;
  - `vox_mm`;
  - `Ab`: voxel → world, as four rows of three (the columns of the affine,
    then its translation);
  - `mn` and `mx`: the value range that 0–255 stands for;
  - `categorical`: false.
- **Made with** `tools/nifti_to_webm.py in.nii.gz out.webm`. It needs
  ffmpeg with libvpx-vp9, numpy, nibabel and Pillow.
- **Not for label volumes, masks or isosurface inputs.** Lossy coding
  shifts values: a changed label at an edge is a different region, and a
  surface follows exact values. Keep those as `.nii.gz`; their large
  uniform areas gzip very well anyway.

Full spec: `webm-format.md`.

## The `.dqz` format, briefly

A compressed `.tck` tractogram, about 4× smaller.

- **Header:** the magic `TCKDQZ01`, a uint32 header length, then a JSON
  header with `n_streamlines`, `divisor`, `source_header` (the original
  `.tck` fields) and an optional `uuid`.
- **One record per streamline:**
  - `n_points` (uint32);
  - the first point (3 × float32);
  - a step `Q` (float32);
  - then the other points as int8 deltas (3 bytes per point).

  Positions are rebuilt as `start + cumsum(delta) × Q`. That is exact
  integer accumulation, so the rounding error doesn't build up along the
  streamline.
- **Child data files** (magic `DQZDATA1`, also with the `.dqz` extension)
  carry one per-point or per-streamline field each. They're tied to their
  parent by its `uuid`; list them with `role: "data"`.
- **Made with** `tck_quantize.py` (in a zip, as `<name>.tck.dqz`).

Full spec: `dqz-format.md`.

## TRX, briefly

A `.trx` ([TRX spec](https://github.com/tee-ar-ex/trx-spec)) is read in
place: the app reads the zip's table of contents and then only the byte
ranges it needs — the offsets first (exact point counts for the memory
budget), then the positions in chunks, every n-th streamline when thinned.
Write TRX files uncompressed (stored) for this; compressed ones are
streamed through, which works too, without random access.

- positions `float16`, `float32` or `float64`; offsets `uint32` or
  `uint64`, with or without the final `NB_VERTICES`;
- `dps/` and `dpv/` with one value each: the tractogram's data fields
  (integer data per streamline with at most 256 values: categories);
- `groups/`: when no streamline is in two groups, each group a bundle;
  overlapping groups, values with several components and `dpg/` are listed
  in the header, not used yet.

DSI Studio's `.tt.gz` uses the same idea: int8 steps of 1/32 voxel, with
one voxel → MNI matrix per file. It is read as it is.

## Reference: an existing builder

`tools/make_subject_zip.py` builds such a zip for one subject:

- anatomy converted to `.webm` with its sidecar, main scan first;
- label volumes as uint16 `.nii.gz`, each with a FreeSurfer-format LUT;
- the manifest written first;
- compressed files stored, text deflated.

It still writes `index.json`. A new builder should write `datapackage.json`
instead: the same volumes, as resources with `role` and `labels`, plus a
`mask` for the main scan where a brain mask exists.

## The older manifest: `index.json`

`index.json` (manifest version 1) is still read, so existing zips keep
working. **It gets no new features:** a default `mask`, `visible`, `space`,
tables and attribution exist only in `datapackage.json`. When a zip holds
both, `datapackage.json` is used.

```json
{
  "type": "tractogram.observer",
  "version": 1,
  "volumes": [
    { "file": "sub-01_T1w.webm",     "type": "anat",  "name": "T1w" },
    { "file": "sub-01_aparc.nii.gz", "type": "label", "name": "Desikan-Killiany", "labels": "sub-01_aparc_lut.txt" }
  ],
  "bundles": [
    { "file": "AF_L.tck.dqz", "name": "arcuate fasciculus, left", "color": "#e04030" }
  ],
  "view": { "bounds": "sub-01_T1w.webm", "from": "left" }
}
```

| key | meaning |
|---|---|
| `type` | required; must **start with** `"tractogram.observer"` |
| `version` | required; a number, at most `1` |
| `volumes[]` | `file` (required), `type` (`"anat"`, `"label"`, `"mask"`), `name`, `labels` (a file name) |
| `bundles[]` | `file` (required), `name`, `color` |
| `view` | as in `datapackage.json` |

At least one of `volumes` or `bundles` must be present and non-empty.

**Converting to `datapackage.json`:**

| `index.json` | `datapackage.json` |
|---|---|
| each entry of `volumes` and `bundles` | a resource, in the same order: `"path": file`, `"title": name`, and a `name` of your choice as its identifier |
| a volume's `type` | `role` |
| a volume's `labels` (a file name) | a resource for the lookup table, and `labels` set to that resource's `name` |
| a bundle's `color` | `color` |
| `view` | `view`, unchanged |
| `type` and `version` | dropped |
