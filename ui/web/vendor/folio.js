// The WebP is both the first frame and the baked light map. Surface positions
// are in the same world coordinates as the offline orthographic camera.
import * as THREE from "./three.module.min.js";

const framing = {
  hero: [3.93, 6 / 5],
  binder: [5.26, 4 / 3],
  security: [3.88, 1.34],
  privacy: [3.88, 1.34],
  terms: [5.55, 1.62]
};

function decode(kind) {
  return new Promise((resolve, reject) => {
    const worker = new Worker("/vendor/folio-worker.js?v=11");
    worker.onmessage = ({ data }) => {
      worker.terminate();
      if (data.error) reject(new Error(data.error));
      else resolve(data.parts);
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(e.error || Error(e.message));
    };
    worker.postMessage({ file: "desk-" + kind, id: kind });
  });
}

const vertexShader = `
  uniform mat4 studio;
  varying vec2 printUV;
  varying vec3 n;
  void main() {
    printUV = (studio * vec4(position, 1.)).xy * .5 + .5;
    n = normalMatrix * normal;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }`;
const fragmentShader = `
  uniform sampler2D poster;
  uniform float metal;
  uniform float light;
  uniform float lift;
  varying vec2 printUV;
  varying vec3 n;
  void main() {
    vec4 baked = texture2D(poster, printUV);
    vec3 normal = normalize(n);
    vec3 edge = mix(vec3(.81,.70,.51), vec3(.73,.51,.22), metal);
    vec3 ink = mix(edge, baked.rgb, baked.a);
    float distanceToStrip = printUV.x + printUV.y * .35 - light;
    float strip = exp(-80. * distanceToStrip * distanceToStrip);
    float glint = pow(max(dot(normal, normalize(vec3(.4-light,.26,1.))), 0.), 12.);
    float shine = .022 * strip + metal * (.34 * strip + .16 * glint);
    gl_FragColor = vec4(ink * (1. - .14 * lift) + vec3(1.,.91,.69) * shine, 1.);
  }`;

// Rotate around the spine of the physical book, not the centre of its image.
function hinge(kind, cover) {
  const [x, y, angle] = kind === "binder" ? [1.28, -0.2, -0.32] : [1.57, -0.24, -0.28];
  const pin = new THREE.Vector3(x - 1.93 * Math.cos(angle), y - 1.93 * Math.sin(angle), 0.16);
  const axis = new THREE.Vector3(-Math.sin(angle), Math.cos(angle), 0);
  const around = new THREE.Matrix4();
  const origin = new THREE.Matrix4().makeTranslation(-pin.x, -pin.y, -pin.z);
  cover.matrixAutoUpdate = false;
  return (radians) => {
    cover.matrix
      .makeTranslation(pin.x, pin.y, pin.z)
      .multiply(around.makeRotationAxis(axis, radians))
      .multiply(origin);
    cover.matrixWorldNeedsUpdate = true;
  };
}

export async function createFolio(element, context) {
  const kind = element.dataset.model;
  const [span, ratio] = framing[kind];
  const still = element.querySelector("img");
  // A responsive <img> reports its CSS width, while WebGL uploads its full
  // intrinsic pixels. Use an unstyled reference to the same cached resource.
  const print = new Image();
  print.src = still.currentSrc || still.src;
  const [parts] = await Promise.all([decode(kind), print.decode()]);
  const renderer = new THREE.WebGLRenderer({ canvas: context.canvas, context, alpha: true, antialias: true });
  const camera = new THREE.OrthographicCamera(-span, span, span / ratio, -span / ratio, 0.1, 35);
  camera.position.set(0, -8, 13);
  camera.lookAt(0, 0, 0.4);
  camera.updateMatrixWorld();
  const map = new THREE.Texture(print);
  map.needsUpdate = true;
  map.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const studio = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const scene = new THREE.Scene();
  const paper = new THREE.Group();
  scene.add(paper);
  const groups = {};
  const light = { value: -0.3 },
    lift = { value: 0 };
  for (const part of parts) {
    const [id, surface] = part.name.split(":");
    if (!groups[id]) {
      groups[id] = new THREE.Group();
      paper.add(groups[id]);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(part.POSITION, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(part.NORMAL, 3));
    geometry.setIndex(new THREE.BufferAttribute(part.indices, 1));
    const material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        poster: { value: map },
        studio: { value: studio },
        metal: { value: surface === "brass" ? 1 : 0 },
        lift: id === "cover" ? lift : { value: 0 },
        light
      }
    });
    groups[id].add(new THREE.Mesh(geometry, material));
  }
  const open = groups.cover && hinge(kind, groups.cover);
  const size = () => {
    const width = Math.min(1280, Math.ceil(element.clientWidth * Math.max(1.5, devicePixelRatio)));
    renderer.setSize(width, Math.round(width / ratio), false);
  };
  const draw = ({ x, y, reveal, shine }) => {
    const amount = 1 - reveal;
    paper.rotation.set(-y * 0.087, x * 0.087, amount * 0.045);
    paper.position.y = -amount * 0.39;
    paper.scale.setScalar(1 - amount * 0.085);
    light.value = shine + x * 0.32 - y * 0.1;
    lift.value = amount;
    open?.(amount * 0.48);
    if (groups.slip) groups.slip.position.set(-amount, amount * 0.33, 0);
    if (groups.stamp) groups.stamp.position.z = amount * 0.15;
    renderer.render(scene, camera);
  };
  context.canvas.addEventListener("webglcontextlost", () => element.classList.remove("rendered"));
  size();
  element.append(context.canvas);
  return { draw, size };
}
