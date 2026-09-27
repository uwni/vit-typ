"""The treble clef of the tutorial's Fourier page, derived from a font glyph.

    python3 tools/clef.py > /tmp/clef.txt

What a Fourier series needs is *one* closed curve. The boundary of the filled
glyph is not one: it is the silhouette plus the three holes the stroke encloses
where it crosses itself. What is one curve is the outline of the **pen**, the
way a handwriting tutorial draws a letter, so that is what this builds:

  1. rasterise the glyph, even-odd, so the holes stay holes;
  2. skeletonise it and read the skeleton as a graph;
  3. walk the graph as an Eulerian trail, pairing the edges at each crossing by
     direction, because a pen goes straight through its own crossings; that
     walk is the path the pen took;
  4. straighten the centreline across the crossings: where two passes overlap
     the medial axis bends towards the merge and the distance transform bulges,
     so both the position and the width are wrong there;
  5. offset the centreline to both sides by the local ink half-width, cap the
     two ends, and close it.

Needs fonttools, numpy, scipy, scikit-image and matplotlib (for the plot).
"""
import argparse, json, sys
import numpy
from fontTools.ttLib import TTFont
from fontTools.pens.recordingPen import RecordingPen
from matplotlib.path import Path as MatplotlibPath
from scipy.ndimage import label, distance_transform_edt, minimum_filter1d, uniform_filter1d
from skimage.morphology import skeletonize

parser = argparse.ArgumentParser()
parser.add_argument('--font', default='/usr/share/fonts/truetype/freefont/FreeSerif.ttf')
parser.add_argument('--glyph', default='g_clef')
parser.add_argument('--n', dest='samples', metavar='N', type=int, default=128, help='samples round the finished curve')
parser.add_argument('--height', type=int, default=900, help='raster height in pixels')
parser.add_argument('--size', type=float, default=2.6, help='the curve is scaled to this many units tall')
parser.add_argument('--plot', default='', help='write a diagnostic picture here')
options = parser.parse_args()

# ── 1. the filled glyph, rasterised even-odd ────────────────────────────
recorder = RecordingPen()
TTFont(options.font).getGlyphSet()[options.glyph].draw(recorder)

def bezier(points, count):
    """de Casteljau for a quadratic or a cubic, without the first point"""
    out = []
    for parameter in numpy.linspace(0, 1, count + 1)[1:]:
        level = list(points)
        while len(level) > 1:
            level = [(start[0] + parameter*(end[0]-start[0]), start[1] + parameter*(end[1]-start[1]))
                     for start, end in zip(level, level[1:])]
        out.append(level[0])
    return out

contours, current, position = [], [], None
for operation, operands in recorder.value:
    if operation == 'moveTo':
        if current: contours.append(current)
        position = operands[0]; current = [position]
    elif operation == 'lineTo':
        position = operands[0]; current.append(position)
    elif operation == 'qCurveTo':
        points = list(operands)
        if points[-1] is None:                  # an all-off-curve TrueType contour
            points = points[:-1] + [((points[0][0]+points[-2][0])/2, (points[0][1]+points[-2][1])/2)]
        controls = points[:-1]
        for index, control in enumerate(controls):   # on-curve points implied between controls
            following = points[index+1] if index == len(controls)-1 else ((control[0]+controls[index+1][0])/2, (control[1]+controls[index+1][1])/2)
            current += bezier([position, control, following], 8); position = following
    elif operation == 'curveTo':
        curve = list(operands); current += bezier([position] + curve, 10); position = curve[2]
    elif operation == 'closePath':
        contours.append(current); current = []
if current: contours.append(current)

points = numpy.array([point for contour in contours for point in contour])
PAD = 8
pixels_per_unit = (options.height - 2*PAD) / (points[:, 1].max() - points[:, 1].min())
WIDTH = int((points[:, 0].max() - points[:, 0].min()) * pixels_per_unit) + 2*PAD
grid_x, grid_y = numpy.meshgrid(numpy.arange(WIDTH) + .5, numpy.arange(options.height) + .5)
grid = numpy.column_stack([(points[:, 0].min() + (grid_x - PAD)/pixels_per_unit).ravel(),
                           (points[:, 1].min() + (grid_y - PAD)/pixels_per_unit).ravel()])
mask = numpy.zeros(options.height*WIDTH, bool)
for contour in contours:                        # even-odd: the enclosed holes stay holes
    mask ^= MatplotlibPath(numpy.array(contour + [contour[0]]),
                           [MatplotlibPath.MOVETO] + [MatplotlibPath.LINETO]*(len(contour)-1)
                           + [MatplotlibPath.CLOSEPOLY]).contains_points(grid)
mask = mask.reshape(options.height, WIDTH)
distance = distance_transform_edt(mask)
print(f'raster {WIDTH}x{options.height}, {mask.sum()} ink px', file=sys.stderr)

# ── 2. the skeleton, as a graph ─────────────────────────────────────────
skeleton = skeletonize(mask)
pixels = set(map(tuple, numpy.argwhere(skeleton)))
def neighbours(pixel):
    y, x = pixel
    return [(y+step_y, x+step_x) for step_y in (-1, 0, 1) for step_x in (-1, 0, 1)
            if (step_y or step_x) and (y+step_y, x+step_x) in pixels]
special = numpy.zeros_like(skeleton)
for pixel in pixels:
    if len(neighbours(pixel)) != 2: special[pixel] = True
junctions, _ = label(special, structure=numpy.ones((3, 3)))
node_of = {pixel: int(junctions[pixel]) for pixel in pixels if special[pixel]}

edges, walked = [], set()
for pixel in list(node_of):
    for neighbour in neighbours(pixel):
        if neighbour in node_of and node_of[neighbour] == node_of[pixel]: continue
        if (pixel, neighbour) in walked: continue
        chain, previous, current = [pixel, neighbour], pixel, neighbour
        while current not in node_of:
            onward = [candidate for candidate in neighbours(current) if candidate != previous]
            if not onward: break
            previous, current = current, onward[0]; chain.append(current)
        walked.add((pixel, neighbour)); walked.add((chain[-1], chain[-2]))
        edges.append([node_of[pixel], node_of.get(current, -len(edges)-1), chain])
seen, unique = set(), []
for start, end, chain in edges:
    key = (min(chain[0], chain[-1]), max(chain[0], chain[-1]), len(chain))
    if key not in seen: seen.add(key); unique.append([start, end, chain])
edges = unique

def degree(node): return sum((edge[0] == node) + (edge[1] == node) for edge in edges)

for _ in range(40):        # a crossing often skeletonises as two Y's and a stub
    for edge in list(edges):
        start, end, chain = edge
        if start != end and len(chain) <= 45 and degree(start) >= 3 and degree(end) >= 3:
            edges.remove(edge)
            for other in edges:
                if other[0] == end: other[0] = start
                if other[1] == end: other[1] = start
            break
    else: break
for _ in range(40):        # spurs off a junction are raster noise, not strokes
    for edge in list(edges):
        start, end, chain = edge
        if (degree(start) == 1 and degree(end) >= 3 or degree(end) == 1 and degree(start) >= 3) and len(chain) < 60:
            edges.remove(edge); break
    else: break
nodes = sorted({node for edge in edges for node in edge[:2]})
print(f'{len(edges)} edges, degrees {sorted(degree(node) for node in nodes)}', file=sys.stderr)
assert sum(degree(node) % 2 for node in nodes) == 2, 'a pen stroke has exactly two loose ends'

# ── 3. the Eulerian trail: straight through every crossing ──────────────
def outward(edge_index, end, span=14):
    chain = edges[edge_index][2]
    sequence = chain[:span] if end == 0 else chain[-span:][::-1]
    direction = numpy.array(sequence[-1], float) - numpy.array(sequence[0], float)
    return direction / max(numpy.hypot(*direction), 1e-9)

incident = {node: [] for node in nodes}
for index, (start, end, _) in enumerate(edges):
    incident[start].append((index, 0)); incident[end].append((index, 1))
partner = {}
for node, items in incident.items():
    free = list(items)
    while len(free) >= 2:                      # the straightest pair goes together
        best = min(((float(outward(*free[first]) @ outward(*free[second])), first, second)
                    for first in range(len(free)) for second in range(first+1, len(free))))
        _, first, second = best
        partner[free[first]] = free[second]; partner[free[second]] = free[first]
        for index in sorted((first, second), reverse=True): free.pop(index)
    if free: partner[free[0]] = None
loose = [key for key, value in partner.items() if value is None]

path, used, at = [], set(), loose[0]
while at is not None and at[0] not in used:
    edge_index, end = at
    sequence = edges[edge_index][2] if end == 0 else edges[edge_index][2][::-1]
    path += sequence if not path else sequence[1:]
    used.add(edge_index)
    at = partner.get((edge_index, 1 - end))
assert len(used) == len(edges), f'the trail missed {len(edges)-len(used)} edges'
print(f'pen path {len(path)} px, all {len(edges)} edges', file=sys.stderr)

crossings = []
for node in nodes:
    if degree(node) >= 4:
        members = numpy.array([pixel for pixel, owner in node_of.items() if owner == node], float)
        crossings.append((members[:, 0].mean(), members[:, 1].mean()))

# ── 4. centreline and width, straightened across the crossings ──────────
def resample(array, count):
    arc_length = numpy.r_[0, numpy.cumsum(numpy.hypot(*numpy.diff(array, axis=0).T))]
    stations = numpy.linspace(0, arc_length[-1], count)
    return numpy.column_stack([numpy.interp(stations, arc_length, array[:, 0]),
                               numpy.interp(stations, arc_length, array[:, 1])])

centreline = numpy.array(path, float)[:, ::-1]           # (row, col) -> (x, y)
centreline = uniform_filter1d(resample(uniform_filter1d(centreline, 9, axis=0, mode='nearest'), 600),
                              7, axis=0, mode='nearest')
raw = uniform_filter1d(distance[numpy.clip(centreline[:, 1].astype(int), 0, distance.shape[0]-1),
                                numpy.clip(centreline[:, 0].astype(int), 0, distance.shape[1]-1)], 9, mode='nearest')

TIP = 55                                                 # the two ends are terminals, not crossings
merge = numpy.zeros(len(centreline), bool)
for crossing_y, crossing_x in crossings:
    merge |= (numpy.hypot(centreline[:, 0] - crossing_x, centreline[:, 1] - crossing_y)
              < 2.1 * distance[int(round(crossing_y)), int(round(crossing_x))])
merge[:TIP] = merge[-TIP:] = False
indices, good = numpy.arange(len(centreline)), ~merge
for column in (0, 1):
    centreline[merge, column] = numpy.interp(indices[merge], indices[good], centreline[good, column])
half_width = uniform_filter1d(minimum_filter1d(raw, 15, mode='nearest'), 15, mode='nearest')
half_width[merge] = numpy.interp(indices[merge], indices[good], half_width[good])
half_width = uniform_filter1d(half_width, 13, mode='nearest')
centreline = uniform_filter1d(centreline, 7, axis=0, mode='nearest')
ramp = numpy.linspace(1, 0, TIP)
half_width[:TIP] = raw[:TIP]*ramp + half_width[:TIP]*(1-ramp)
half_width[-TIP:] = raw[-TIP:]*ramp[::-1] + half_width[-TIP:]*(1-ramp[::-1])

velocity = numpy.gradient(centreline, axis=0); acceleration = numpy.gradient(velocity, axis=0)
curvature = uniform_filter1d(numpy.abs(velocity[:, 0]*acceleration[:, 1] - velocity[:, 1]*acceleration[:, 0])
                             / numpy.maximum(numpy.hypot(*velocity.T)**3, 1e-9), 21, mode='nearest')
half_width = uniform_filter1d(numpy.minimum(half_width, 0.85/numpy.maximum(curvature, 1e-6)), 9, mode='nearest')
print(f'{merge.sum()} of {len(centreline)} samples inside a crossing; '
      f'half-width {half_width.min():.1f}…{half_width.max():.1f} px', file=sys.stderr)

# ── 5. the outline: one side out, round the end, the other side back ────
tangents = velocity / numpy.hypot(*velocity.T)[:, None]
normals = numpy.column_stack([-tangents[:, 1], tangents[:, 0]])

def cap(centre, normal, through, radius, steps=16):
    """the half circle from +normal to -normal that goes the way of `through`"""
    start_angle = numpy.arctan2(normal[1], normal[0])
    sweep = max((numpy.pi, -numpy.pi), key=lambda candidate:
                float(numpy.array([numpy.cos(start_angle+candidate/2), numpy.sin(start_angle+candidate/2)]) @ through))
    angles = start_angle + numpy.linspace(0, sweep, steps)
    return centre + radius*numpy.column_stack([numpy.cos(angles), numpy.sin(angles)])

outline = numpy.vstack([centreline + normals*half_width[:, None],
                        cap(centreline[-1], normals[-1], tangents[-1], half_width[-1])[1:-1],
                        (centreline - normals*half_width[:, None])[::-1],
                        cap(centreline[0], -normals[0], -tangents[0], half_width[0])[1:-1]])

curve = resample(numpy.vstack([outline, outline[0]]), options.samples + 1)[:options.samples]
centre_x, centre_y = (curve[:, 0].min()+curve[:, 0].max())/2, (curve[:, 1].min()+curve[:, 1].max())/2
scale = options.size / max(numpy.ptp(curve[:, 0]), numpy.ptp(curve[:, 1]))
curve = (curve - [centre_x, centre_y]) * scale
print(f'{options.samples} points, {numpy.ptp(curve[:,0]):.2f} x {numpy.ptp(curve[:,1]):.2f} units', file=sys.stderr)

print('  let clef = (')
for row in range(0, options.samples, 4):
    print('    ' + ' '.join(f'({x:g}, {y:g}),' for x, y in numpy.round(curve[row:row+4], 4)))
print('  )')

if options.plot:
    import matplotlib; matplotlib.use('Agg')
    import matplotlib.pyplot as pyplot
    figure, axes = pyplot.subplots(1, 3, figsize=(11, 9), facecolor='#111318')
    axes[0].imshow(mask, origin='lower', cmap='bone', alpha=.35)
    axes[0].scatter(centreline[:, 0], centreline[:, 1], c=numpy.arange(len(centreline)), cmap='plasma', s=1.6)
    axes[0].scatter([crossing[1] for crossing in crossings], [crossing[0] for crossing in crossings], c='#66d9e8', s=30)
    axes[0].set_title('pen path and its crossings', color='w')
    axes[1].imshow(mask, origin='lower', cmap='bone', alpha=.25)
    axes[1].plot(outline[:, 0], outline[:, 1], color='#7aa2ff', lw=1.2)
    axes[1].set_title('offset outline', color='w')
    complex_curve = curve[:, 0] + 1j*curve[:, 1]
    coefficients = numpy.fft.fft(complex_curve)/options.samples
    frequencies = numpy.fft.fftfreq(options.samples, 1/options.samples).astype(int)
    keep = numpy.argsort(-numpy.abs(coefficients))[:75]
    times = numpy.linspace(0, 2*numpy.pi, 3000)
    reconstruction = sum(coefficients[harmonic]*numpy.exp(1j*frequencies[harmonic]*times) for harmonic in keep)
    axes[2].plot(complex_curve.real, complex_curve.imag, color='#8992a5', lw=.7)
    axes[2].plot(reconstruction.real, reconstruction.imag, color='#7aa2ff', lw=1.4)
    axes[2].set_title(f'75 harmonics (freq ±{abs(frequencies[keep]).max()})', color='w')
    axes[2].set_aspect('equal')
    for axis in axes: axis.axis('off')
    pyplot.tight_layout(); pyplot.savefig(options.plot, dpi=85, facecolor='#111318')
    print(f'wrote {options.plot}', file=sys.stderr)
