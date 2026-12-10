#!/usr/bin/env python3
"""
atlas_meshes.py — the regions of a label volume as surfaces, in one .glb file,
for tractogram.observer (zip-package-spec.md, a label volume's "meshes").

With the file in the package, the app shows the regions at once instead of
building them in the browser. One mesh per region, named after it, its label
value in the node's extras ({"label": 17}); vertices in world mm (the volume's
voxel-to-world matrix: sform, else qform — as nibabel's img.affine), so the
surfaces lie where the volume's voxels are, also in other viewers.

Per region:
  1. its voxels, cut out to their box (padded by one voxel, so the surface
     closes at the volume's edge);
  2. islands: connected pieces (26-connected) smaller than --min-island times
     the largest piece are removed (0: keep all);
     cavities (background enclosed by the region) are filled, so no surface
     is made inside it (--keep-cavities: keep them);
  3. the 0.5 level surface (flying edges / marching cubes);
  4. windowed-sinc smoothing (--iterations, --passband);
  5. quadric decimation (--reduction), keeping at least --min-triangles;
  6. to world mm (the full affine: rotations and flips too), normals,
     triangles wound counter-clockwise seen from outside.

The file records the volume it was made from (asset.extras
["tractogram.observer"]: file, shape, affine); the app checks those against
the label volume and builds the regions itself when they differ.

  python atlas_meshes.py atlas_dseg.nii.gz                       # → atlas_dseg.glb
  python atlas_meshes.py atlas_dseg.nii.gz --lut atlas_dseg.txt  # region names in the file
  python atlas_meshes.py atlas_dseg.nii.gz --package datapackage.json --visible
      # also: adds the .glb to datapackage.json as a resource, gives the
      # label volume's resource "meshes" (and "visible": true)

Requires: numpy, nibabel, scipy, vtk (pip install numpy nibabel scipy vtk).
"""
import argparse, json, os, re, struct, sys, time

import numpy as np
import nibabel as nib
from scipy import ndimage
import vtk
from vtk.util import numpy_support as vnp


# ── lookup tables: names (and colors) of the regions, optional ──
def read_lut(path):
    """{value: (name, (r, g, b) 0–1 or None)} from a FreeSurfer LUT
    ('17 Left-Hippocampus 220 216 20 0'), an ITK-SNAP label file
    ('17 220 216 20 1 1 1 "Left-Hippocampus"') or a BIDS dseg.tsv
    (columns index, name[, color])."""
    out = {}
    with open(path, encoding='utf-8', errors='replace') as f:
        lines = f.read().splitlines()
    if path.lower().endswith('.tsv') and lines:
        head = lines[0].split('\t')
        ii, ni = head.index('index'), head.index('name')
        ci = head.index('color') if 'color' in head else None
        for ln in lines[1:]:
            c = ln.split('\t')
            if len(c) <= max(ii, ni):
                continue
            rgb = None
            if ci is not None and len(c) > ci and re.fullmatch(r'#?[0-9a-fA-F]{6}', c[ci].strip()):
                h = c[ci].strip().lstrip('#')
                rgb = tuple(int(h[k:k + 2], 16) / 255 for k in (0, 2, 4))
            out[int(float(c[ii]))] = (c[ni], rgb)
        return out
    for ln in lines:
        ln = ln.strip()
        if not ln or ln.startswith('#'):
            continue
        m = re.match(r'^(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+\S+\s+\S+\s+\S+\s+"(.*)"', ln)   # ITK-SNAP
        if m:
            out[int(m.group(1))] = (m.group(5), tuple(int(m.group(k)) / 255 for k in (2, 3, 4)))
            continue
        c = ln.split()
        if len(c) >= 2 and re.fullmatch(r'\d+', c[0]):                              # FreeSurfer
            rgb = tuple(int(x) / 255 for x in c[2:5]) if len(c) >= 5 and all(re.fullmatch(r'\d+', x) for x in c[2:5]) else None
            out[int(c[0])] = (c[1], rgb)
    return out


# ── one region ──
def region_mask(box, label, min_island, keep_cavities):
    """The region's 0/1 voxels in its box; islands and cavities handled.
    Returns (mask, removed voxels)."""
    m = box == label
    removed = 0
    if min_island > 0:
        lab, n = ndimage.label(m, structure=np.ones((3, 3, 3), bool))
        if n > 1:
            sizes = np.bincount(lab.ravel())[1:]
            keep = np.flatnonzero(sizes >= min_island * sizes.max()) + 1
            removed = int(sizes.sum() - sizes[keep - 1].sum())
            m = np.isin(lab, keep)
    if not keep_cavities:
        m = ndimage.binary_fill_holes(m)
    return m, removed


def smooth(pd, iterations, passband):
    """Windowed-sinc smoothing (skipped for tiny surfaces, which it collapses)."""
    if passband <= 0 or iterations <= 0 or pd.GetNumberOfCells() < 100:
        return pd
    sm = vtk.vtkWindowedSincPolyDataFilter()
    sm.SetInputData(pd)
    sm.SetNumberOfIterations(iterations)
    sm.BoundarySmoothingOn()
    sm.FeatureEdgeSmoothingOff()
    sm.SetFeatureAngle(90.0)
    sm.SetPassBand(passband)
    sm.NonManifoldSmoothingOn()
    sm.NormalizeCoordinatesOn()
    sm.Update()
    return sm.GetOutput()


def collapsed_fraction(pd):
    """Fraction of vertices lying on top of another vertex (sides of a wall merged)."""
    n = pd.GetNumberOfPoints()
    if n == 0:
        return 0.0
    P = vnp.vtk_to_numpy(pd.GetPoints().GetData())
    return (n - len(np.unique(np.round(P, 4), axis=0))) / n


def enclosed_volume(pd):
    """Absolute enclosed volume (voxel units) of a triangle surface, from signed tetrahedra."""
    if pd.GetNumberOfCells() == 0:
        return 0.0
    P = vnp.vtk_to_numpy(pd.GetPoints().GetData()).astype(float)
    polys = pd.GetPolys()
    T = (vnp.vtk_to_numpy(polys.GetConnectivityArray()).reshape(-1, 3) if hasattr(polys, 'GetConnectivityArray')
         else vnp.vtk_to_numpy(polys.GetData()).reshape(-1, 4)[:, 1:])
    return abs(np.einsum('ij,ij->i', P[T[:, 0]], np.cross(P[T[:, 1]], P[T[:, 2]])).sum() / 6)


def surface(mask, origin, affine, iterations, passband, reduction, min_triangles):
    """The 0.5 surface of a 0/1 mask (voxel (i,j,k) of the box = volume voxel
    origin + (i,j,k)), smoothed, decimated, in world mm. (points float32
    N×3, normals float32 N×3, triangles uint32 M×3) or None."""
    m = np.pad(mask.astype(np.uint8), 1)
    img = vtk.vtkImageData()
    img.SetDimensions(*m.shape)
    img.SetSpacing(1, 1, 1)
    img.SetOrigin(*(np.asarray(origin, float) - 1))
    arr = vnp.numpy_to_vtk(m.ravel(order='F'), deep=True, array_type=vtk.VTK_UNSIGNED_CHAR)
    img.GetPointData().SetScalars(arr)

    iso = vtk.vtkFlyingEdges3D() if hasattr(vtk, 'vtkFlyingEdges3D') else vtk.vtkMarchingCubes()
    iso.SetInputData(img)
    iso.SetValue(0, 0.5)
    iso.ComputeNormalsOff()
    if hasattr(iso, 'ComputeGradientsOff'):
        iso.ComputeGradientsOff()
    iso.ComputeScalarsOff()
    iso.Update()
    pd = iso.GetOutput()
    if pd.GetNumberOfCells() == 0:
        return None

    # Smoothing and decimation. Thin walls (one or two voxels thick, e.g. a structure with its
    # nuclei cut out) can collapse: smoothing pulls the two sides together and decimation then
    # merges them into coincident layers, which render as z-fighting / odd shading. Such a
    # region is redone with lighter smoothing (and, if still collapsed, without decimation).
    iso_pd = pd
    attempts = [(iterations, passband, reduction)]
    if passband > 0 and iterations > 0:
        attempts += [(min(iterations, 20), max(passband, 0.1), reduction),
                     (min(iterations, 10), max(passband, 0.1), reduction),
                     (min(iterations, 10), max(passband, 0.1), 0.0)]
    for k, (it, pb, red_target) in enumerate(attempts):
        pd = smooth(iso_pd, it, pb)
        n = pd.GetNumberOfCells()
        red = min(red_target, 1 - min_triangles / n) if n > 0 else 0
        if red > 0.01:
            qd = vtk.vtkQuadricDecimation()
            qd.SetInputData(pd)
            qd.SetTargetReduction(red)
            qd.Update()
            pd = qd.GetOutput()
        if collapsed_fraction(pd) <= 0.01 or k == len(attempts) - 1:
            break
    if k > 0:
        surface.fallbacks += 1
        surface.last_note = f'thin: lighter smoothing ({it} iterations)' + ('' if red_target else ', not decimated')

    tr = vtk.vtkTransform()
    tr.SetMatrix(np.asarray(affine, float).ravel().tolist())
    tf = vtk.vtkTransformFilter()   # (polydata in, polydata out)
    tf.SetInputData(pd)
    tf.SetTransform(tr)

    cl = vtk.vtkCleanPolyData()
    cl.SetInputConnection(tf.GetOutputPort())
    # no point merging: where decimation pushed the two sides of a thin wall onto the same
    # spot, merging glues them together (non-manifold edges, flipped normals, odd shading)
    cl.PointMergingOff()
    cl.Update()
    # No vtkPolyDataNormals: its ConsistencyOn flips whole patches of a non-manifold surface
    # (thin folded walls after decimation), which made such regions inside-out or invisible.
    # Orientation and normals are computed below from the triangles as they are.
    out = cl.GetOutput()

    P = vnp.vtk_to_numpy(out.GetPoints().GetData()).astype(np.float32)
    polys = out.GetPolys()
    if hasattr(polys, 'GetConnectivityArray'):
        T = vnp.vtk_to_numpy(polys.GetConnectivityArray()).reshape(-1, 3)
    else:
        T = vnp.vtk_to_numpy(polys.GetData()).reshape(-1, 4)[:, 1:]
    T = T.astype(np.uint32)
    if len(T) == 0 or len(P) == 0:   # everything collapsed (tiny region): no surface
        return None
    # (VTK's point normals are not needed: they are recomputed below from the winding)
    # outward: the enclosed volume (sum of signed tetrahedra) must be positive
    a, b, c = P[T[:, 0]].astype(float), P[T[:, 1]].astype(float), P[T[:, 2]].astype(float)
    if np.einsum('ij,ij->i', a, np.cross(b, c)).sum() < 0:
        T = T[:, [0, 2, 1]].copy()
    # the normals from the triangles as wound (area-weighted), so they agree
    fn = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    N = np.zeros_like(P)
    for k in range(3):
        np.add.at(N, T[:, k], fn)
    ln = np.linalg.norm(N, axis=1, keepdims=True)
    N = np.where(ln > 0, N / np.maximum(ln, 1e-12), 0).astype(np.float32)
    return P, N, T


# ── glTF binary ──
surface.fallbacks = 0
surface.last_note = ''


def write_glb(path, regions, meta):
    """regions: [(label, name, rgb or None, P, N, T)]."""
    bin_ = bytearray()
    views, accessors, meshes, nodes, materials = [], [], [], [], []

    def add_view(data, target):
        while len(bin_) % 4:
            bin_.append(0)
        views.append({'buffer': 0, 'byteOffset': len(bin_), 'byteLength': len(data), 'target': target})
        bin_.extend(data)
        return len(views) - 1

    for label, name, rgb, P, N, T in regions:
        pv = add_view(P.astype('<f4').tobytes(), 34962)
        accessors.append({'bufferView': pv, 'componentType': 5126, 'count': len(P), 'type': 'VEC3',
                          'min': P.min(0).astype(float).tolist(), 'max': P.max(0).astype(float).tolist()})
        pa = len(accessors) - 1
        nv = add_view(N.astype('<f4').tobytes(), 34962)
        accessors.append({'bufferView': nv, 'componentType': 5126, 'count': len(N), 'type': 'VEC3'})
        na = len(accessors) - 1
        small = len(P) < 65536
        iv = add_view(T.astype('<u2' if small else '<u4').tobytes(), 34963)
        accessors.append({'bufferView': iv, 'componentType': 5123 if small else 5125, 'count': int(T.size), 'type': 'SCALAR'})
        ia = len(accessors) - 1
        prim = {'attributes': {'POSITION': pa, 'NORMAL': na}, 'indices': ia, 'mode': 4}
        # a surface with non-manifold edges (thin walls) may have locally reversed triangles:
        # draw both sides so they don't show as holes
        und = np.sort(np.r_[T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]], 1)
        _, cnt = np.unique(und, axis=0, return_counts=True)
        double = bool((cnt != 2).any())
        if rgb is not None or double:
            materials.append({'name': name, 'doubleSided': double,
                              'pbrMetallicRoughness': {'baseColorFactor': [*map(float, rgb if rgb is not None else (0.8, 0.8, 0.8)), 1.0],
                                                       'metallicFactor': 0.0, 'roughnessFactor': 0.8}})
            prim['material'] = len(materials) - 1
        meshes.append({'name': name, 'primitives': [prim], 'extras': {'label': int(label)}})
        nodes.append({'name': name, 'mesh': len(meshes) - 1, 'extras': {'label': int(label)}})

    gltf = {
        'asset': {'version': '2.0', 'generator': 'atlas_meshes.py (tractogram.observer)',
                  'extras': {'tractogram.observer': meta}},
        'scene': 0,
        'scenes': [{'nodes': list(range(len(nodes)))}],
        'nodes': nodes, 'meshes': meshes, 'accessors': accessors, 'bufferViews': views,
        'buffers': [{'byteLength': len(bin_)}],
    }
    if materials:
        gltf['materials'] = materials
    js = json.dumps(gltf, separators=(',', ':')).encode('utf-8')
    js += b' ' * (-len(js) % 4)
    while len(bin_) % 4:
        bin_.append(0)
    total = 12 + 8 + len(js) + 8 + len(bin_)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, total))
        f.write(struct.pack('<II', len(js), 0x4E4F534A)); f.write(js)
        f.write(struct.pack('<II', len(bin_), 0x004E4942)); f.write(bin_)


# ── datapackage.json ──
def update_package(pkg_path, vol_path, glb_path, resource, visible):
    with open(pkg_path, encoding='utf-8') as f:
        pkg = json.load(f)
    res = pkg.setdefault('resources', [])
    base = os.path.dirname(os.path.abspath(pkg_path))
    if resource:
        vol = next((r for r in res if r.get('name') == resource), None)
        if vol is None:
            sys.exit(f'{pkg_path}: no resource named "{resource}"')
    else:
        vb = os.path.basename(vol_path)
        hits = [r for r in res if isinstance(r.get('path'), str) and os.path.basename(r['path']) == vb]
        if len(hits) != 1:
            sys.exit(f'{pkg_path}: {"no" if not hits else "more than one"} resource with the file {vb}; name it with --resource')
        vol = hits[0]
    vname = vol.get('name') or re.sub(r'\.nii(\.gz)?$', '', os.path.basename(vol['path']))
    vol['name'] = vname
    gpath = os.path.relpath(os.path.abspath(glb_path), base).replace(os.sep, '/')
    gname = vname + '-meshes'
    entry = {'name': gname, 'path': gpath, 'title': (vol.get('title') or vname) + ' (region surfaces)',
             'format': 'glb', 'mediatype': 'model/gltf-binary'}
    old = next((i for i, r in enumerate(res) if r.get('name') == gname or r.get('path') == gpath), None)
    if old is None:
        res.insert(res.index(vol) + 1, entry)
    else:
        res[old] = entry
    vol['meshes'] = gname
    if visible:
        vol['visible'] = True
    vol.setdefault('role', 'label')
    with open(pkg_path, 'w', encoding='utf-8') as f:
        json.dump(pkg, f, indent=2, ensure_ascii=False)
        f.write('\n')
    print(f'{pkg_path}: resource "{gname}" ({gpath}); "{vname}" has "meshes": "{gname}"' + (', "visible": true' if visible else ''))


def main():
    ap = argparse.ArgumentParser(description='The regions of a label volume as surfaces in a .glb (tractogram.observer).')
    ap.add_argument('volume', help='the label volume (.nii / .nii.gz)')
    ap.add_argument('-o', '--out', help='the .glb (default: the volume\'s name, .glb)')
    ap.add_argument('--lut', help='lookup table for region names and colors (FreeSurfer, ITK-SNAP, BIDS dseg.tsv)')
    ap.add_argument('--labels', type=int, nargs='+', help='only these label values (default: all but 0)')
    ap.add_argument('--min-island', type=float, default=0.05,
                    help='remove pieces smaller than this fraction of the region\'s largest piece (default 0.05; 0: keep all)')
    ap.add_argument('--keep-cavities', action='store_true', help='keep enclosed cavities (default: filled)')
    ap.add_argument('--iterations', type=int, default=30, help='smoothing iterations (default 30)')
    ap.add_argument('--passband', type=float, default=0.001, help='smoothing pass band (default 0.001; 0: no smoothing)')
    ap.add_argument('--reduction', type=float, default=0.96, help='fraction of triangles removed by decimation (default 0.96)')
    ap.add_argument('--min-triangles', type=int, default=400, help='keep at least this many triangles per region (default 400)')
    ap.add_argument('--package', help='datapackage.json to add the .glb to')
    ap.add_argument('--resource', help='the label volume\'s resource name in the package (default: found by file name)')
    ap.add_argument('--visible', action='store_true', help='also give the label volume "visible": true (all regions shown at start)')
    a = ap.parse_args()

    img = nib.load(a.volume)
    data = np.asanyarray(img.dataobj)
    while data.ndim > 3 and data.shape[-1] == 1:
        data = data[..., 0]
    if data.ndim != 3:
        sys.exit(f'{a.volume}: not a 3D volume (shape {data.shape})')
    if np.issubdtype(data.dtype, np.floating):
        if not np.all(np.isfinite(data)) or not np.all(data == np.round(data)):
            sys.exit(f'{a.volume}: not whole numbers — not a label volume')
    data = np.round(data).astype(np.int64)
    affine = img.affine
    out = a.out or re.sub(r'(\.nii(\.gz)?|\.mgz)?$', '', a.volume, count=1, flags=re.I) + '.glb'
    lut = read_lut(a.lut) if a.lut else {}

    labels = a.labels or [int(v) for v in np.unique(data) if v != 0]
    # every region's box in one pass (find_objects: by value, for values ≥ 1)
    pos = data.copy()
    pos[pos < 0] = 0
    boxes = ndimage.find_objects(pos)
    t0 = time.time()
    regions, total_tri = [], 0
    for v in labels:
        sl = boxes[v - 1] if 0 < v <= len(boxes) else None
        if sl is None:
            print(f'  {v}: not in the volume, skipped')
            continue
        m, removed = region_mask(data[sl], v, a.min_island, a.keep_cavities)
        origin = [s.start for s in sl]
        r = surface(m, origin, affine, a.iterations, a.passband, a.reduction, a.min_triangles)
        name, rgb = lut.get(v, (f'label {v}', None))
        if r is None:
            print(f'  {v} {name}: empty')
            continue
        P, N, T = r
        total_tri += len(T)
        regions.append((v, name, rgb, P, N, T))
        fb = surface.fallbacks
        print(f'  {v} {name}: {len(T)} triangles' + (f', {removed} island voxels removed' if removed else '')
              + (f' ({surface.last_note})' if fb > getattr(main, '_fb', 0) else ''))
        main._fb = fb

    meta = {'version': 1, 'file': os.path.basename(a.volume), 'shape': [int(x) for x in data.shape],
            'affine': [[float(x) for x in row] for row in affine[:3]],
            'labels': [int(r[0]) for r in regions],
            'settings': {'min_island': a.min_island, 'keep_cavities': a.keep_cavities, 'iterations': a.iterations,
                         'passband': a.passband, 'reduction': a.reduction, 'min_triangles': a.min_triangles}}
    write_glb(out, regions, meta)
    print(f'{out}: {len(regions)} regions, {total_tri} triangles, {os.path.getsize(out) / 1e6:.1f} MB ({time.time() - t0:.1f} s)')
    if a.package:
        update_package(a.package, a.volume, out, a.resource, a.visible)


if __name__ == '__main__':
    main()
