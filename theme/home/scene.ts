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
/** Distance over which a request slows down before it turns around. */
const BRAKING = 0.055;

type Phase = 'in' | 'wait' | 'out';
interface Trip {
  strand: number;
  slot: number;
  delay: number;
  phase: Phase;
  position: number;
  /** Speed when nothing is in the way, and the current velocity. */
  speed: number;
  velocity: number;
  /** Where the trip turns around: the handler, or a hoop that rejects it. */
  turn: number;
  /** Index of that hoop. */
  rejectedBy: number | null;
  wait: number;
  /** From 0 for a request to 1 for a response. */
  answered: number;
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

// The light of a request is a round head with a tail that grows with its speed,
// so that it draws together where it turns around.
const GLOW = /* glsl */ `
  float glowAt(vec4 request, float progress) {
    float behind = request.x - progress;
    float tail = 0.009 + 0.034 * max(0.0, behind > 0.0 ? request.y : -request.y);
    return request.w * exp((0.005 - sqrt(behind * behind + 0.000025)) / tail);
  }
`;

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
  uniform float time;
  uniform float visibility[ROUTES];

  varying float vSide;
  varying float vProgress;
  varying float vVisibility;
  flat varying int vStrand;

  ${GLOW}

  void main() {
    vStrand = int(strand);
    float glow = 0.0;
    for (int slot = 0; slot < ${SLOTS}; slot++)
      glow = max(glow, glowAt(texelFetch(requests, ivec2(slot, vStrand), 0), progress));
    // Comes to a point where the strand ends.
    glow *= 1.0 - 0.9 * smoothstep(0.965, 1.0, progress);

    // The strands drift a little, but not where they meet the labels.
    float phase = progress * 11.0 - time * 0.8 + strand * 0.45;
    vec3 drift = vec3(0.0, sin(phase), cos(phase * 0.8)) * 0.035 * (1.0 - smoothstep(0.7, 0.96, progress));
    vec4 here = projectionMatrix * modelViewMatrix * vec4(position + drift, 1.0);
    vec4 next = projectionMatrix * modelViewMatrix * vec4(position + drift + direction * 0.05, 1.0);
    vec2 along = (next.xy / next.w - here.xy / here.w) * viewport;
    vec2 normal = normalize(vec2(-along.y, along.x) + 1e-6);
    here.xy += normal * side * (lineWidth + glowWidth * glow) / viewport * here.w;
    gl_Position = here;

    vSide = side;
    vProgress = progress;
    vVisibility = visibility[int(route)];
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

  varying float vSide;
  varying float vProgress;
  varying float vVisibility;
  flat varying int vStrand;

  ${GLOW}

  void main() {
    vec3 color = mix(startColor, endColor, smoothstep(0.25, 0.95, vProgress));
    float alpha = strandAlpha;
    for (int slot = 0; slot < ${SLOTS}; slot++) {
      vec4 request = texelFetch(requests, ivec2(slot, vStrand), 0);
      float glow = glowAt(request, vProgress);
      vec3 tint = mix(requestColor, request.z < 0.0 ? failureColor : responseColor, abs(request.z));
      color = mix(color, tint, min(1.0, glow * 2.5));
      alpha = max(alpha, glow * glowAlpha);
    }
    alpha *= 1.0 - smoothstep(1.0 - softness, 1.0, abs(vSide));
    alpha *= smoothstep(0.0, 0.16, vProgress);
    alpha *= 1.0 - smoothstep(reveal - 0.04, reveal, vProgress);
    alpha *= vVisibility;
    if (alpha < 0.003) discard;
    gl_FragColor = vec4(color, alpha);
  }
`;

const smoothstep = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
const pick = <T>(items: T[]) => items[Math.floor(Math.random() * items.length)];

/** Follows `to` at a rate that does not depend on the frame rate. */
const follow = (from: number, to: number, rate: number, dt: number) =>
  to + (from - to) * Math.exp(-rate * dt);

/** A light that swells and fades instead of switching on and off. */
class Glow {
  value = 0;
  private charge = 0;

  add(amount: number) {
    this.charge += (1 - this.charge) * amount;
  }
  step(dt: number) {
    this.charge = follow(this.charge, 0, 2.6, dt);
    this.value = follow(this.value, this.charge, 9, dt);
  }
}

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

  // One texel per request: position, velocity from -1 to 1, kind (0 for a
  // request, 1 for a response, -1 for a rejection) and strength.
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
    visibility: { value: tree.map(() => 1) },
    time: { value: 0 },
  };
  const strandMaterial = (uniforms: Record<string, number>) =>
    new ShaderMaterial({
      defines: { ROUTES: tree.length },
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
        pulse: new Glow(),
        failure: new Glow(),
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
    const { bands, on } = hoops[hoop];
    // There is much more traffic on the trunk than on a branch.
    const amount = effect === 'failure' ? 1 : on ? 0.6 : 0.3;
    bands.find((band) => band.runs === runs)?.[effect].add(amount);
  }
  /** The status codes next to the labels. */
  const statuses = new Map(
    [...hoopLabels, ...routeLabels].map((label) => [
      label,
      {
        element: label.querySelector<HTMLElement>('[data-status]')!,
        remaining: 0,
        opacity: 0,
      },
    ]),
  );
  const failureColor = new Color();
  const betweenColor = new Color();
  const leaves = tree.map(() => new Vector3());
  /** The hoops around each strand and the progress at which it passes them. */
  const passes: { hoop: number; at: number }[][] = [];

  /** Share of the full resolution, lowered when frames take too long. */
  let quality = 1;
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
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2) * quality);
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
    betweenColor.set(dark ? '#b9a58f' : '#d8c3ae');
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
      speed: 0.32 + Math.random() * 0.06,
      velocity: 0,
      turn: rejection?.at ?? 1,
      rejectedBy: rejection?.hoop ?? null,
      wait: rejection ? 0.05 : 0.08 + Math.random() * 0.2,
      answered: 0,
    });
  }

  function flash(label: HTMLElement, code: number) {
    const status = statuses.get(label)!;
    status.element.textContent = String(code);
    status.element.dataset.status = code < 400 ? 'ok' : 'error';
    status.remaining = 1;
  }

  function advance(dt: number) {
    requestData.fill(0);
    trips = trips.filter((trip) => {
      if ((trip.delay -= dt) > 0) return true;
      const from = trip.position;
      if (trip.phase === 'in') {
        // Brakes in time, but always arrives.
        const left = (trip.turn - trip.position) / BRAKING;
        trip.velocity = trip.speed * Math.min(1, Math.max(0.05, left));
        trip.position = Math.min(trip.turn, from + trip.velocity * dt);
        for (const { hoop, at } of passes[trip.strand])
          if (from < at && trip.position >= at) light(hoop, 'before', 'pulse');
        if (trip.position >= trip.turn) {
          trip.phase = 'wait';
          if (trip.rejectedBy !== null) {
            light(trip.rejectedBy, 'before', 'failure');
            flash(hoopLabels[trip.rejectedBy], hoops[trip.rejectedBy].rejects!);
          }
        }
      } else if (trip.phase === 'wait') {
        trip.velocity = follow(trip.velocity, 0, 12, dt);
        if ((trip.wait -= dt) <= 0) {
          trip.phase = 'out';
          if (trip.rejectedBy === null) {
            const route = Math.floor(trip.strand / STRANDS_PER_ROUTE);
            flash(routeLabels[route], pick(tree[route].statuses));
          }
        }
      } else {
        trip.velocity = follow(trip.velocity, -trip.speed * 1.1, 4.5, dt);
        trip.position += trip.velocity * dt;
        // A hoop that rejected the request is where the trip turned, so only
        // the ones outside of it see the response.
        for (const { hoop, at } of passes[trip.strand])
          if (from > at && trip.position <= at && hoop !== trip.rejectedBy)
            light(hoop, 'after', 'pulse');
        if (trip.position <= 0.02) {
          used[trip.strand * SLOTS + trip.slot] = 0;
          return false;
        }
      }
      if (trip.phase !== 'in') trip.answered = follow(trip.answered, 1, 9, dt);
      requestData.set(
        [
          trip.position,
          trip.velocity / trip.speed,
          trip.rejectedBy === null ? trip.answered : -trip.answered,
          1,
        ],
        (trip.strand * SLOTS + trip.slot) * 4,
      );
      return true;
    });
    requestTexture.needsUpdate = true;
  }

  function fire() {
    for (let strand = 0; strand < strandCount; strand++)
      send(strand, Math.random() * 0.8);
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
  let focused: number | null = null;
  const visibilityOf = (route: number) =>
    focused === null || focused === route ? 1 : 0.25;

  function place(label: HTMLElement, position: Vector3, centered: boolean) {
    projected.copy(position).project(camera);
    const x = ((projected.x + 1) / 2) * width;
    const y = ((1 - projected.y) / 2) * height;
    label.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) translate(${centered ? '-50%' : '10px'}, -50%)`;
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
        const lit = Math.max(pulse.value, failure.value);
        mesh.position.copy(hoop.position);
        mesh.quaternion.copy(hoop.facing).premultiply(tilt);
        mesh.scale.setScalar((0.8 + 0.2 * appear) * (1 + lit * 0.035));
        material.opacity = appear;
        // By way of a pale tone, because purple is between blue and orange.
        const rejected = smoothstep(0.05, 0.35, failure.value);
        if (rejected < 0.5)
          material.color.lerpColors(color, betweenColor, rejected * 2);
        else
          material.color.lerpColors(
            betweenColor,
            failureColor,
            rejected * 2 - 1,
          );
        material.emissive.copy(material.color);
        material.emissiveIntensity =
          Math.max(pulse.value * (1 - rejected), failure.value * 0.3) *
          (dark ? 1.1 : 0.55);
        tag?.style.setProperty('--lit', pulse.value.toFixed(3));
      }
      place(hoopLabels[i], hoop.label, true);
    });
    for (const { element, opacity } of statuses.values())
      element.style.opacity = opacity.toFixed(3);
    leaves.forEach((leaf, i) => place(routeLabels[i], leaf, false));
    renderer.render(scene, camera);
  }

  function step(dt: number) {
    time += dt;
    shared.time.value = time;
    const ease = 1 - Math.exp(-dt * 3);
    view.lerp(pointer, ease);
    shared.reveal.value = Math.min(1.1, shared.reveal.value + dt * 0.9);
    const visibility = shared.visibility.value;
    visibility.forEach((value, route) => {
      visibility[route] = follow(value, visibilityOf(route), 8, dt);
    });
    for (const { pulse, failure } of allBands) {
      pulse.step(dt);
      failure.step(dt);
    }
    for (const status of statuses.values()) {
      const showing = (status.remaining -= dt) > 0;
      status.opacity = follow(
        status.opacity,
        showing ? 1 : 0,
        showing ? 14 : 4,
        dt,
      );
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

  // Draws fewer pixels when the frame rate stays low, unless that does not help
  // because something else limits it, such as a power saving mode.
  let adapting = true;
  let slowRate = 0;
  let watchedFrames = 0;
  let watchedSince = 0;
  function adapt(now: number) {
    watchedFrames++;
    const seconds = (now - watchedSince) / 1000;
    if (!adapting || seconds < 3) return;
    const rate = watchedFrames / seconds;
    watchedFrames = 0;
    watchedSince = now;
    if (slowRate && rate < slowRate * 1.15) {
      quality += 0.25;
      adapting = false;
    } else if (rate < 40 && quality > 0.5) {
      quality -= 0.25;
      slowRate = rate;
    } else {
      slowRate = 0;
      return;
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2) * quality);
  }

  function loop(now: number) {
    frame = requestAnimationFrame(loop);
    adapt(now);
    const dt = Math.min(0.05, (now - last) / 1000);
    step(dt);
    last = now;
    render();
  }
  function update() {
    const run = playing && visible && !document.hidden;
    if (run === running) return;
    running = run;
    if (run) {
      last = watchedSince = performance.now();
      watchedFrames = 0;
      frame = requestAnimationFrame(loop);
    } else cancelAnimationFrame(frame);
  }

  function resize() {
    if (canvas.clientWidth === width && canvas.clientHeight === height) return;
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
      focused = route;
      if (!running) {
        shared.visibility.value = tree.map((_, i) => visibilityOf(i));
        render();
      } else if (route !== null)
        for (let i = 0; i < 3; i++)
          send(route * STRANDS_PER_ROUTE + i * 3, i * 0.12);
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
