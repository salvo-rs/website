// The animation on the home page: requests travel through the middleware of a
// Salvo router and along its tree to a handler, and responses travel back.
// Only loaded in the browser, see HeroScene.tsx.
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  DataTexture,
  DirectionalLight,
  DoubleSide,
  FloatType,
  Group,
  HemisphereLight,
  LatheGeometry,
  Mesh,
  MeshStandardMaterial,
  NormalBlending,
  PerspectiveCamera,
  Quaternion,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';

/** Whether a middleware works on the request, on the response, or on both. */
export type Runs = 'before' | 'after';

export interface HoopNode {
  runs: Runs[];
  /** Status it answers with when it stops a request. */
  rejects?: number;
  /** Key of the inner router it is attached to, otherwise the root. */
  on?: string;
}

export interface RouteNode {
  /** Status codes this handler answers with, repeated by likelihood. */
  statuses: number[];
  /** Keys of the inner routers between the root and the handler. */
  via: string[];
}

export interface SceneOptions {
  canvas: HTMLCanvasElement;
  /** Middleware and handlers, and the labels that follow them. */
  hoops: HoopNode[];
  hoopLabels: HTMLElement[];
  tree: RouteNode[];
  routeLabels: HTMLElement[];
  dark: boolean;
  reducedMotion: boolean;
}

export interface HeroScene {
  setDark(dark: boolean): void;
  /** Dims every route except this one. */
  focus(route: number | null): void;
  /** Sends one request on every strand. */
  fire(): void;
  setPlaying(playing: boolean): void;
  dispose(): void;
}

const STRANDS_PER_ROUTE = 9;
const SAMPLES = 240;
/** Requests that can be on one strand at the same time. */
const SLOTS = 3;
const FOV = 30;
/** Radius of the hoops around the trunk and around a branch. */
const TRUNK_HOOP = 0.86;
const BRANCH_HOOP = 0.4;
const REJECTION_CHANCE = 0.07;

type Phase = 'in' | 'wait' | 'out';
interface Trip {
  strand: number;
  slot: number;
  delay: number;
  phase: Phase;
  position: number;
  speed: number;
  /** Where the trip turns around: the handler, or a hoop that rejects it. */
  turn: number;
  /** Index of that hoop. */
  rejectedBy: number | null;
  wait: number;
}

const PALETTE = {
  light: {
    request: '#0f6cb0',
    response: '#12894a',
    failure: '#c2410c',
    strandStart: '#1576b9',
    strandEnd: '#1b9554',
    strandAlpha: 0.3,
    haloAlpha: 0.2,
    before: '#1576b9',
    after: '#1b9554',
    sky: '#ffffff',
    ground: '#9fc0d6',
    ambient: 2.4,
    key: 2.2,
  },
  dark: {
    request: '#6cc0ff',
    response: '#5fe0a0',
    failure: '#ff8a5c',
    strandStart: '#3f8fc9',
    strandEnd: '#3fae78',
    strandAlpha: 0.34,
    haloAlpha: 0.32,
    before: '#2f86c4',
    after: '#2fa368',
    sky: '#bfe2ff',
    ground: '#0a1a26',
    ambient: 1.1,
    key: 2.6,
  },
};

const VERTEX = /* glsl */ `
  attribute vec3 direction;
  attribute float side;
  attribute float progress;
  attribute float strand;
  attribute float route;

  uniform sampler2D requests;
  uniform vec2 viewport;
  uniform float lineWidth;
  uniform float glowWidth;

  varying float vSide;
  varying float vProgress;
  varying float vRoute;
  flat varying int vStrand;

  float glowAt(vec4 request) {
    float behind = (request.x - progress) * request.y;
    return request.w * (behind >= 0.0 ? exp(-behind * 26.0) : smoothstep(-0.012, 0.0, behind));
  }

  void main() {
    vStrand = int(strand);
    float glow = 0.0;
    for (int slot = 0; slot < ${SLOTS}; slot++)
      glow = max(glow, glowAt(texelFetch(requests, ivec2(slot, vStrand), 0)));

    vec4 here = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vec4 next = projectionMatrix * modelViewMatrix * vec4(position + direction * 0.05, 1.0);
    vec2 along = (next.xy / next.w - here.xy / here.w) * viewport;
    vec2 normal = normalize(vec2(-along.y, along.x) + 1e-6);
    here.xy += normal * side * (lineWidth + glowWidth * glow) / viewport * here.w;
    gl_Position = here;

    vSide = side;
    vProgress = progress;
    vRoute = route;
  }
`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D requests;
  uniform vec3 requestColor;
  uniform vec3 responseColor;
  uniform vec3 failureColor;
  uniform vec3 startColor;
  uniform vec3 endColor;
  uniform float strandAlpha;
  uniform float glowAlpha;
  uniform float reveal;
  uniform float softness;
  uniform float focusRoute;
  uniform float focusAmount;

  varying float vSide;
  varying float vProgress;
  varying float vRoute;
  flat varying int vStrand;

  void main() {
    vec3 color = mix(startColor, endColor, smoothstep(0.25, 0.95, vProgress));
    float alpha = strandAlpha;
    for (int slot = 0; slot < ${SLOTS}; slot++) {
      vec4 request = texelFetch(requests, ivec2(slot, vStrand), 0);
      float behind = (request.x - vProgress) * request.y;
      float glow = request.w * (behind >= 0.0 ? exp(-behind * 26.0) : smoothstep(-0.006, 0.0, behind));
      vec3 tint = request.z < 0.5 ? requestColor : request.z < 1.5 ? responseColor : failureColor;
      color = mix(color, tint, min(1.0, glow * 2.5));
      alpha = max(alpha, glow * glowAlpha);
    }
    alpha *= 1.0 - smoothstep(1.0 - softness, 1.0, abs(vSide));
    alpha *= smoothstep(0.0, 0.16, vProgress);
    alpha *= 1.0 - smoothstep(reveal - 0.04, reveal, vProgress);
    if (abs(vRoute - focusRoute) > 0.5) alpha *= 1.0 - 0.75 * focusAmount;
    if (alpha < 0.003) discard;
    gl_FragColor = vec4(color, alpha);
  }
`;

const smoothstep = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
const pick = <T>(items: T[]) => items[Math.floor(Math.random() * items.length)];

/** Raw sRGB, because the strands are written to the canvas as they are. */
function srgb(hex: string) {
  const color = new Color();
  new Color(hex).getRGB(color, SRGBColorSpace);
  return color;
}

/** A band with rounded edges, like the hoop of a barrel, `offset` along its axis. */
function bandGeometry(radius: number, halfWidth: number, offset: number) {
  const halfDepth = 0.045 * Math.sqrt(radius / TRUNK_HOOP);
  const corner = halfDepth * 0.9;
  const profile: Vector2[] = [];
  for (const [sx, sy, from] of [
    [1, -1, -Math.PI / 2],
    [1, 1, 0],
    [-1, 1, Math.PI / 2],
    [-1, -1, Math.PI],
  ])
    for (let i = 0; i <= 6; i++) {
      const angle = from + (i / 6) * (Math.PI / 2);
      profile.push(
        new Vector2(
          radius + sx * (halfDepth - corner) + Math.cos(angle) * corner,
          offset + sy * (halfWidth - corner) + Math.sin(angle) * corner,
        ),
      );
    }
  profile.push(profile[0].clone());
  return new LatheGeometry(profile, 96);
}

export function createScene(options: SceneOptions): HeroScene {
  const { canvas, hoopLabels, routeLabels, tree } = options;
  const strandCount = tree.length * STRANDS_PER_ROUTE;

  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  const scene = new Scene();
  const camera = new PerspectiveCamera(FOV, 1, 0.1, 100);
  const world = new Group();
  scene.add(world);

  const sky = new HemisphereLight();
  const key = new DirectionalLight('#ffffff');
  key.position.set(-3, 6, 7);
  scene.add(sky, key);

  // One texel per request: position, direction, kind (request, response,
  // failure) and strength.
  const requestData = new Float32Array(strandCount * SLOTS * 4);
  const requestTexture = new DataTexture(
    requestData,
    SLOTS,
    strandCount,
    RGBAFormat,
    FloatType,
  );
  requestTexture.needsUpdate = true;

  const shared = {
    requests: { value: requestTexture },
    viewport: { value: new Vector2(1, 1) },
    requestColor: { value: new Color() },
    responseColor: { value: new Color() },
    failureColor: { value: new Color() },
    startColor: { value: new Color() },
    endColor: { value: new Color() },
    reveal: { value: options.reducedMotion ? 1.1 : 0 },
    focusRoute: { value: -1 },
    focusAmount: { value: 0 },
  };
  const strandMaterial = (uniforms: Record<string, number>) =>
    new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        ...shared,
        ...Object.fromEntries(
          Object.entries(uniforms).map(([name, value]) => [name, { value }]),
        ),
      },
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    });
  const lines = strandMaterial({
    lineWidth: 1.5,
    glowWidth: 3.2,
    strandAlpha: 0.3,
    glowAlpha: 1,
    softness: 0.6,
  });
  const halo = strandMaterial({
    lineWidth: 0,
    glowWidth: 22,
    strandAlpha: 0,
    glowAlpha: 0.3,
    softness: 1,
  });

  let strandGeometry = new BufferGeometry();
  const haloMesh = new Mesh(strandGeometry, halo);
  const lineMesh = new Mesh(strandGeometry, lines);
  haloMesh.frustumCulled = lineMesh.frustumCulled = false;
  haloMesh.renderOrder = 1;
  lineMesh.renderOrder = 2;
  world.add(haloMesh, lineMesh);

  // A hoop has a band for the request, for the response, or one for each.
  const hoops = options.hoops.map((node, i) => {
    const radius = node.on ? BRANCH_HOOP : TRUNK_HOOP;
    const size = node.on ? 0.7 : 1;
    const bands = node.runs.map((runs, side) => {
      const paired = node.runs.length === 2;
      const material = new MeshStandardMaterial({
        roughness: 0.38,
        metalness: 0.05,
        transparent: true,
      });
      const geometry = bandGeometry(
        radius,
        (paired ? 0.1 : 0.13) * size,
        paired ? (side * 2 - 1) * 0.125 * size : 0,
      );
      const mesh = new Mesh(geometry, material);
      world.add(mesh);
      return {
        runs,
        mesh,
        material,
        color: new Color(),
        pulse: 0,
        failure: 0,
        tag: hoopLabels[i].querySelector<HTMLElement>(`[data-runs="${runs}"]`),
      };
    });
    return {
      ...node,
      radius,
      bands,
      facing: new Quaternion(),
      position: new Vector3(),
      label: new Vector3(),
      /** How far along the strands it is. */
      progress: 0,
    };
  });
  const allBands = hoops.flatMap(({ bands }) => bands);
  function light(hoop: number, runs: Runs, effect: 'pulse' | 'failure') {
    const band = hoops[hoop].bands.find((b) => b.runs === runs);
    if (band) band[effect] = 1;
  }
  const failureColor = new Color();
  const leaves = tree.map(() => new Vector3());
  /** The hoops around each strand and the progress at which it passes them. */
  const passes: { hoop: number; at: number }[][] = [];

  let width = 0;
  let height = 0;
  let distance = 1;

  /** Places everything for the current size of the canvas and builds the strands. */
  function layout() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    const wide = width >= 1200; // as in home.css
    // Pixels per world unit.
    const unit = wide ? 76 : Math.min(46, Math.max(34, width / 11));
    distance = height / unit / 2 / Math.tan((FOV / 2) * (Math.PI / 180));
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(width, height, false);
    shared.viewport.value.set(width, height);

    /** World position of a pixel, measured from the center of the canvas. */
    const at = (x: number, y: number, z = 0) =>
      new Vector3((x - width / 2) / unit, -y / unit, z);
    const labelWidth = Math.max(...routeLabels.map((el) => el.offsetWidth));
    const gutter = wide ? Math.max(24, (width - 1296) / 2) : 12;
    // The status code appears to the right of the label.
    const end = width - gutter - labelWidth - (wide ? 44 : 12);
    const spread = wide ? Math.min(height * 0.36, 290) : height * 0.4;

    const start = wide ? gutter + 398 : unit * 1.35;
    const low = Math.min(1, height / 836);
    const step = (end - start) * (wide ? 0.2 : 0.21);
    const centers = wide
      ? [
          at(start, 222 * low, 0.6),
          at(start + step, 118 * low),
          at(start + step * 2, 32 * low),
        ]
      : [at(start, 74, 0.4), at(start + step, 34), at(start + step * 2, 8)];
    const root = at(start + step * 2.7, wide ? 2 : 0);
    const entry = wide
      ? [
          at(Math.min(-160, start - 760), 300 * low),
          at(start - 420, 322 * low),
          at(start - 180, 300 * low, 0.3),
        ]
      : [at(-190, 120), at(-70, 104)];

    const leafY = (index: number) =>
      (index / (tree.length - 1)) * 2 * spread - spread;
    const inner = new Map<string, Vector3>();
    const names = [...new Set(tree.flatMap(({ via }) => via))];
    for (const name of names) {
      const members = tree.flatMap(({ via }, i) =>
        via.includes(name) ? i : [],
      );
      const depth = tree[members[0]].via.indexOf(name) + 1;
      const y = members.reduce((sum, i) => sum + leafY(i), 0) / members.length;
      const x = root.x + (at(end, 0).x - root.x) * (depth * 0.32);
      // The branch to a single handler still has a way to go after its router.
      const reach = members.length > 1 ? 1 : 0.75;
      inner.set(name, new Vector3(x, (-y / unit) * reach, 0));
    }

    const golden = Math.PI * (3 - Math.sqrt(5));
    const trunkOrder = Array.from({ length: strandCount }, (_, i) => i);
    // Spread the strands of a route over the whole trunk.
    const trunkRank = trunkOrder.map((i) => (i * 23) % strandCount);

    const vertices = strandCount * SAMPLES * 2;
    const positions = new Float32Array(vertices * 3);
    const directions = new Float32Array(vertices * 3);
    const sides = new Float32Array(vertices);
    const progresses = new Float32Array(vertices);
    const strands = new Float32Array(vertices);
    const routes = new Float32Array(vertices);
    const indices = new Uint32Array(strandCount * (SAMPLES - 1) * 6);
    passes.length = 0;

    let vertex = 0;
    let index = 0;
    tree.forEach(({ via }, route) => {
      const leaf = at(end, leafY(route));
      leaves[route].copy(leaf);
      const last = via.length ? inner.get(via[via.length - 1])! : root;
      const curve = new CatmullRomCurve3(
        [
          ...entry,
          ...centers,
          root,
          ...via.map((name) => inner.get(name)!),
          new Vector3(leaf.x - (leaf.x - last.x) * 0.42, leaf.y, 0),
          leaf,
        ],
        false,
        'centripetal',
      );
      curve.arcLengthDivisions = 600;
      const line = curve.getSpacedPoints(SAMPLES - 1);
      const nearest = (point: Vector3) =>
        line.reduce(
          (best, p, i) =>
            p.distanceToSquared(point) < line[best].distanceToSquared(point)
              ? i
              : best,
          0,
        ) /
        (SAMPLES - 1);
      const trunk = centers.map(nearest);
      const split = nearest(root);

      const around: { hoop: number; at: number }[] = [];
      let onTrunk = 0;
      hoops.forEach((hoop, i) => {
        const node = hoop.on ? via.indexOf(hoop.on) : -1;
        if (hoop.on && node < 0) return;
        const from = node > 0 ? inner.get(via[node - 1])! : root;
        const progress = hoop.on
          ? nearest(from) + (nearest(inner.get(hoop.on)!) - nearest(from)) * 0.6
          : trunk[onTrunk++];
        around.push({ hoop: i, at: progress });
        if (
          tree.findIndex((r) => !hoop.on || r.via.includes(hoop.on)) !== route
        )
          return;
        const tangent = curve.getTangentAt(progress);
        // Turned towards the viewer, otherwise a hoop is seen from the side.
        const axis = tangent
          .clone()
          .add(new Vector3(0, 0, 0.85))
          .normalize();
        hoop.facing.setFromUnitVectors(new Vector3(0, 1, 0), axis);
        hoop.progress = progress;
        curve.getPointAt(progress, hoop.position);
        // On the outside of the bend, away from the strands.
        const up = hoop.on !== undefined && tangent.y > 0;
        const away = hoop.radius + (wide ? 26 : 22) / unit;
        hoop.label
          .copy(hoop.position)
          .add(new Vector3(hoop.on ? -0.62 : 0.12, up ? away : -away, 0));
      });

      const tangents = line.map((p, i) =>
        line[Math.min(i + 1, SAMPLES - 1)]
          .clone()
          .sub(line[Math.max(i - 1, 0)])
          .normalize(),
      );
      const forward = new Vector3(0, 0, 1);
      const normals = tangents.map((t) => t.clone().cross(forward).normalize());
      const binormals = tangents.map((t, i) => t.clone().cross(normals[i]));

      for (let member = 0; member < STRANDS_PER_ROUTE; member++) {
        const strand = route * STRANDS_PER_ROUTE + member;
        const rank = trunkRank[strand];
        const trunkAngle = rank * golden;
        const trunkRadius = Math.sqrt((rank + 0.5) / strandCount);
        const localAngle = member * golden + route * 0.8;
        const localRadius = Math.sqrt((member + 0.5) / STRANDS_PER_ROUTE);
        passes[strand] = around;

        const path: Vector3[] = line.map((point, i) => {
          const t = i / (SAMPLES - 1);
          const twist = trunkAngle + t * 5;
          const gathered = smoothstep(trunk[0] - 0.22, trunk[0], t);
          const wideness = 1.15 - 0.63 * gathered;
          const leaving = smoothstep(split - 0.07, split + 0.05, t);
          const shared = trunkRadius * wideness * (1 - leaving);
          const local =
            localRadius * 0.17 * leaving * (1 - 0.8 * smoothstep(0.86, 1, t));
          return point
            .clone()
            .addScaledVector(
              normals[i],
              Math.cos(twist) * shared + Math.cos(localAngle) * local,
            )
            .addScaledVector(
              binormals[i],
              Math.sin(twist) * shared + Math.sin(localAngle) * local,
            );
        });

        path.forEach((point, i) => {
          const direction = path[Math.min(i + 1, SAMPLES - 1)]
            .clone()
            .sub(path[Math.max(i - 1, 0)])
            .normalize();
          for (const side of [-1, 1]) {
            point.toArray(positions, vertex * 3);
            direction.toArray(directions, vertex * 3);
            sides[vertex] = side;
            progresses[vertex] = i / (SAMPLES - 1);
            strands[vertex] = strand;
            routes[vertex] = route;
            vertex++;
          }
          if (i < SAMPLES - 1) {
            const a = vertex - 2;
            indices.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], index);
            index += 6;
          }
        });
      }
    });

    strandGeometry.dispose();
    strandGeometry = new BufferGeometry();
    const attribute = (name: string, array: Float32Array, size: number) =>
      strandGeometry.setAttribute(name, new BufferAttribute(array, size));
    attribute('position', positions, 3);
    attribute('direction', directions, 3);
    attribute('side', sides, 1);
    attribute('progress', progresses, 1);
    attribute('strand', strands, 1);
    attribute('route', routes, 1);
    strandGeometry.setIndex(new BufferAttribute(indices, 1));
    haloMesh.geometry = lineMesh.geometry = strandGeometry;
  }

  function setDark(dark: boolean) {
    const colors = dark ? PALETTE.dark : PALETTE.light;
    shared.requestColor.value.copy(srgb(colors.request));
    shared.responseColor.value.copy(srgb(colors.response));
    shared.failureColor.value.copy(srgb(colors.failure));
    shared.startColor.value.copy(srgb(colors.strandStart));
    shared.endColor.value.copy(srgb(colors.strandEnd));
    lines.uniforms.strandAlpha.value = colors.strandAlpha;
    halo.uniforms.glowAlpha.value = colors.haloAlpha;
    halo.blending = dark ? AdditiveBlending : NormalBlending;
    halo.needsUpdate = true;
    for (const { color, runs } of allBands) color.set(colors[runs]);
    failureColor.set(dark ? '#ff6a33' : '#d9480f');
    sky.color.set(colors.sky);
    sky.groundColor.set(colors.ground);
    sky.intensity = colors.ambient;
    key.intensity = colors.key;
    if (!running) render();
  }

  // Requests

  let trips: Trip[] = [];
  const used = new Uint8Array(strandCount * SLOTS);

  function send(strand: number, delay = 0) {
    const slot = [0, 1, 2].find((s) => !used[strand * SLOTS + s]);
    if (slot === undefined) return;
    used[strand * SLOTS + slot] = 1;
    const rejection = passes[strand].find(
      ({ hoop }) => hoops[hoop].rejects && Math.random() < REJECTION_CHANCE,
    );
    trips.push({
      strand,
      slot,
      delay,
      phase: 'in',
      position: 0.04,
      speed: 0.3 + Math.random() * 0.1,
      turn: rejection?.at ?? 1,
      rejectedBy: rejection?.hoop ?? null,
      wait: 0.12 + Math.random() * 0.3,
    });
  }

  function flash(label: HTMLElement, status: number) {
    const element = label.querySelector<HTMLElement>('[data-status]');
    if (!element) return;
    element.textContent = String(status);
    element.dataset.status = status < 400 ? 'ok' : 'error';
    if (options.reducedMotion) return;
    element.getAnimations().forEach((animation) => animation.cancel());
    element.animate(
      [{ opacity: 1 }, { opacity: 1, offset: 0.65 }, { opacity: 0 }],
      { duration: 1400, easing: 'ease-out', fill: 'forwards' },
    );
  }

  function advance(dt: number) {
    requestData.fill(0);
    trips = trips.filter((trip) => {
      if ((trip.delay -= dt) > 0) return true;
      const from = trip.position;
      if (trip.phase === 'in') {
        trip.position = Math.min(trip.turn, trip.position + trip.speed * dt);
        for (const { hoop, at } of passes[trip.strand])
          if (from < at && trip.position >= at) light(hoop, 'before', 'pulse');
        if (trip.position >= trip.turn) {
          trip.phase = 'wait';
          if (trip.rejectedBy !== null) {
            light(trip.rejectedBy, 'before', 'failure');
            flash(hoopLabels[trip.rejectedBy], hoops[trip.rejectedBy].rejects!);
            trip.wait = 0.05;
          }
        }
      } else if (trip.phase === 'wait') {
        if ((trip.wait -= dt) <= 0) {
          trip.phase = 'out';
          if (trip.rejectedBy === null) {
            const route = Math.floor(trip.strand / STRANDS_PER_ROUTE);
            flash(routeLabels[route], pick(tree[route].statuses));
          }
        }
      } else {
        trip.position -= trip.speed * 1.15 * dt;
        // A hoop that rejected the request is where the trip turned, so only
        // the ones outside of it see the response.
        for (const { hoop, at } of passes[trip.strand])
          if (from > at && trip.position <= at) light(hoop, 'after', 'pulse');
        if (trip.position <= 0.02) {
          used[trip.strand * SLOTS + trip.slot] = 0;
          return false;
        }
      }
      const out = trip.phase === 'out';
      requestData.set(
        [
          trip.position,
          out ? -1 : 1,
          !out ? 0 : trip.rejectedBy === null ? 1 : 2,
          trip.phase === 'wait' ? 0.75 : 1,
        ],
        (trip.strand * SLOTS + trip.slot) * 4,
      );
      return true;
    });
    requestTexture.needsUpdate = true;
  }

  function fire() {
    for (let strand = 0; strand < strandCount; strand++)
      send(strand, Math.random() * 0.45);
  }

  // Frames

  const pointer = new Vector2();
  const view = new Vector2();
  const projected = new Vector3();
  const tilt = new Quaternion();
  const upright = new Vector3(0, 0, 1);
  let time = 0;
  let nextRequest = 1.2;
  let nextSalvo = 0.5;
  let focusTarget = 0;

  function place(label: HTMLElement, position: Vector3, centered: boolean) {
    projected.copy(position).project(camera);
    const x = ((projected.x + 1) / 2) * width;
    const y = ((1 - projected.y) / 2) * height;
    label.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(${centered ? '-50%' : '10px'}, -50%)`;
  }

  function render() {
    if (!width) return;
    camera.position.set(view.x * 0.55, view.y * 0.35, distance);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const dark = halo.blending === AdditiveBlending;
    hoops.forEach((hoop, i) => {
      const { progress } = hoop;
      const appear = smoothstep(progress, progress + 0.2, shared.reveal.value);
      tilt.setFromAxisAngle(upright, Math.sin(time * 0.5 + i * 1.9) * 0.05);
      for (const { mesh, material, color, pulse, failure, tag } of hoop.bands) {
        const lit = Math.max(pulse, failure);
        mesh.position.copy(hoop.position);
        mesh.quaternion.copy(hoop.facing).premultiply(tilt);
        mesh.scale.setScalar((0.8 + 0.2 * appear) * (1 + lit * 0.05));
        material.opacity = appear;
        // Quickly, because the colors in between are neither.
        const rejected = smoothstep(0.2, 0.4, failure);
        material.color.lerpColors(color, failureColor, rejected);
        material.emissive.copy(material.color);
        material.emissiveIntensity =
          Math.max(pulse * (1 - rejected), failure * 0.3) * (dark ? 0.9 : 0.45);
        tag?.style.setProperty('--lit', pulse.toFixed(2));
      }
      place(hoopLabels[i], hoop.label, true);
    });
    leaves.forEach((leaf, i) => place(routeLabels[i], leaf, false));
    renderer.render(scene, camera);
  }

  function step(dt: number) {
    time += dt;
    const ease = 1 - Math.exp(-dt * 3);
    view.lerp(pointer, ease);
    shared.reveal.value = Math.min(1.1, shared.reveal.value + dt * 0.9);
    shared.focusAmount.value +=
      (focusTarget - shared.focusAmount.value) * (1 - Math.exp(-dt * 10));
    for (const band of allBands) {
      band.pulse *= Math.exp(-dt * 5);
      band.failure *= Math.exp(-dt * 3.5);
    }
    if ((nextRequest -= dt) <= 0) {
      send(Math.floor(Math.random() * strandCount));
      nextRequest = 0.06 + Math.random() * 0.24;
    }
    if ((nextSalvo -= dt) <= 0) {
      fire();
      nextSalvo = 11;
    }
    advance(dt);
  }

  let running = false;
  let playing = !options.reducedMotion;
  let visible = true;
  let frame = 0;
  let last = 0;
  function loop(now: number) {
    frame = requestAnimationFrame(loop);
    step(Math.min(0.05, (now - last) / 1000));
    last = now;
    render();
  }
  function update() {
    const run = playing && visible && !document.hidden;
    if (run === running) return;
    running = run;
    if (run) {
      last = performance.now();
      frame = requestAnimationFrame(loop);
    } else cancelAnimationFrame(frame);
  }

  function resize() {
    layout();
    render();
  }
  function onPointerMove(event: PointerEvent) {
    if (event.pointerType !== 'mouse') return;
    pointer.set(
      (event.clientX / innerWidth) * 2 - 1,
      1 - (event.clientY / innerHeight) * 2,
    );
  }
  const resizeObserver = new ResizeObserver(resize);
  const visibilityObserver = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    update();
  });

  layout();
  setDark(options.dark);
  if (options.reducedMotion) {
    // One still frame with traffic on the strands.
    fire();
    for (let i = 0; i < 48; i++) advance(0.05);
    for (const band of allBands) band.pulse = band.failure = 0;
  }
  render();
  resizeObserver.observe(canvas);
  visibilityObserver.observe(canvas);
  document.addEventListener('visibilitychange', update);
  addEventListener('pointermove', onPointerMove, { passive: true });
  update();

  return {
    setDark,
    focus(route) {
      if (route !== null) {
        shared.focusRoute.value = route;
        if (running)
          for (let i = 0; i < 3; i++)
            send(route * STRANDS_PER_ROUTE + i * 3, i * 0.12);
      }
      focusTarget = route === null ? 0 : 1;
      if (!running) {
        shared.focusAmount.value = focusTarget;
        render();
      }
    },
    fire,
    setPlaying(value) {
      playing = value;
      update();
    },
    dispose() {
      playing = false;
      update();
      resizeObserver.disconnect();
      visibilityObserver.disconnect();
      document.removeEventListener('visibilitychange', update);
      removeEventListener('pointermove', onPointerMove);
      strandGeometry.dispose();
      requestTexture.dispose();
      lines.dispose();
      halo.dispose();
      for (const { mesh, material } of allBands) {
        mesh.geometry.dispose();
        material.dispose();
      }
      renderer.dispose();
    },
  };
}
