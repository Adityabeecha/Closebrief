import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { OBJExporter } from "three/addons/exporters/OBJExporter.js";
import sharp from "sharp";
import fs from "node:fs";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { Document, NodeIO } from "@gltf-transform/core";
import { KHRDracoMeshCompression } from "@gltf-transform/extensions";
import { draco } from "@gltf-transform/functions";
import draco3d from "draco3d";
const io = new NodeIO()
  .registerExtensions([KHRDracoMeshCompression])
  .registerDependencies({ "draco3d.encoder": await draco3d.createEncoderModule() });

// Produce the interactive meshes and the offline renderer's input from
// the same transformed geometry. The web renderer projects each baked
// print and its contact shadows back onto the corresponding part.
const out = ".film/desks/";

fs.mkdirSync(out, { recursive: true });
const pi = Math.PI;
const parts = new Map();
async function save(name) {
  const doc = new Document(),
    buffer = doc.createBuffer(),
    scene = doc.createScene();
  const acc = (array, type) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  for (const [key, arr] of parts) {
    const g = mergeVertices(mergeGeometries(arr));
    const prim = doc.createPrimitive().setIndices(acc(g.index.array, "SCALAR"));
    for (const k of ["position", "normal"])
      prim.setAttribute(k.toUpperCase(), acc(g.attributes[k].array, "VEC3"));
    scene.addChild(doc.createNode(key).setMesh(doc.createMesh(key).addPrimitive(prim)));
  }
  await doc.transform(draco({ quantizePosition: 14, quantizeNormal: 10 }));
  await io.write("ui/web/vendor/" + name + ".glb", doc);
  parts.clear();
}

let scene;
function group(parent, x, y, z, angle = 0) {
  const obj = new T.Group();
  parent.add(obj);
  obj.position.set(x, y, z);
  obj.rotation.z = angle;
  return obj;
}
function add(parent, mat, g, x, y, z, a = 0) {
  const m = new T.Mesh(g);
  m.name = mat;
  m.position.set(x, y, z);
  m.rotation.z = a;
  parent.add(m);
  return m;
}
function box(p, m, w, h, d, x, y, z, r = 0.04, a = 0) {
  return add(p, m, new RoundedBoxGeometry(w, h, d, 3, r), x, y, z, a);
}
function tube(p, m, arr, r) {
  const path = new T.CatmullRomCurve3(arr.map((x) => new T.Vector3(...x)));
  return add(p, m, new T.TubeGeometry(path, 64, r, 14, false), 0, 0, 0);
}
function ring(p, m, r, t, x, y, z, a = 0) {
  add(p, m, new T.TorusGeometry(r, t, 12, 64).rotateX(a), x, y, z);
}
function bar(p, m, r, h, x, y, z, up = false, r2 = r) {
  const g = new T.CylinderGeometry(r, r2, h, 48);
  if (up) g.rotateX(pi / 2);
  return add(p, m, g, x, y, z);
}
function emblem(p, x, y, z, scale = 1) {
  const q = group(p, x, y, z);
  q.scale.setScalar(scale);
  add(q, "gold", new T.TorusGeometry(0.51, 0.055, 12, 64, 5.48), 0, 0, 0, 1.03);
  tube(
    q,
    "gold",
    [
      [-0.24, 0.04, 0],
      [0, -0.18, 0],
      [0.54, 0.39, 0]
    ],
    0.058
  );
}
function pen(parent, x, y, z, a) {
  const p = group(parent, x, y, z, a);
  bar(p, "enamel", 0.118, 2.65, 0, 0, 0);
  bar(p, "gold", 0.105, 0.55, 0, -1.56, 0, false, 0.022);
  bar(p, "gold", 0.135, 1.3, 0, 1.5, 0);
  bar(p, "green", 0.145, 1.16, 0, 1.53, 0);
  bar(p, "gold", 0.137, 0.085, 0, 2.115, 0);
  bar(p, "gold", 0.13, 0.05, 0, -1.26, 0);
  for (let j = 0; j < 5; j++) bar(p, "gold", 0.123, 0.016, 0, 0.56 + j * 0.052, 0);
  box(p, "gold", 0.072, 1, 0.044, 0, 1.645, 0.155, 0.021);
}
function stamp(parent, x, y, z) {
  const p = group(parent, x, y, z, 0.08);
  p.name = "stamp";
  for (let [r, d, m, h] of [
    [0.575, 0.105, "enamel", 0],
    [0.49, 0.03, "green", 0.061]
  ])
    bar(p, m, r, d, 0, 0, h, true);
  ring(p, "gold", 0.523, 0.021, 0, 0, 0.06);
  ring(p, "gold", 0.45, 0.009, 0, 0, 0.075);
  emblem(p, 0, 0, 0.09, 0.55);
}
function clip(parent, x, y, z, a) {
  const p = group(parent, x, y, z, a);
  tube(
    p,
    "gold",
    [
      [0.07, -0.17, 0.04],
      [0.07, 0.31, 0.04],
      [0, 0.39, 0.04],
      [-0.07, 0.31, 0.04],
      [-0.07, -0.37, 0.03],
      [0.035, -0.475, 0],
      [0.14, -0.37, -0.02],
      [0.14, 0.25, -0.02]
    ],
    0.021
  );
}
function face(p, mat, w, h, x, y, z) {
  return add(p, mat, new T.PlaneGeometry(w, h), x, y, z);
}
function stack(p, x, y, z, mat) {
  const s = group(p, x, y, z);
  box(s, "edges", 3.43, 4.51, 0.12, 0, 0, -0.075);
  for (let i = 0; i < 6; i++)
    box(s, "ivory", 3.43, 4.5, 0.01, -0.01 * i, 0, -0.06 + 0.012 * i, 0.003, 0.0011 * i);
  face(s, mat, 3.38, 4.48, -0.048, 0.005, 0.008);
}
function paperArt(title, type) {
  const green = "#154734";
  let svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200"><rect width="100%" height="100%" fill="#fffaf0"/>';
  function text(x, y, t, size = 28, color = green, font = "Georgia") {
    svg +=
      '<text x="' +
      x +
      '" y="' +
      y +
      '" font-family="' +
      font +
      '" font-size="' +
      size +
      '" fill="' +
      color +
      '">' +
      t +
      "</text>";
  }
  function rule(y, x = 68, w = 762, h = 2, col = "#a79874") {
    svg += '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" fill="' + col + '"/>';
  }
  text(68, 96, "C L O S E B R I E F", 24, green, "Arial");
  text(662, 96, "DEC   /   2025", 23, "#907440", "Arial");
  rule(124);
  text(66, 236, title, 78, "#162b21");
  if (type === "executive" || type === "report") {
    text(72, 297, "Northstar   /   Monthly performance in USD millions", 30);
    rule(350);
    rule(427);
    ["Metric", "Actual", "Plan", "Trend"].forEach((t, i) => text([70, 419, 563, 705][i], 403, t, 30));
    [
      ["Net revenue", "5.22", "5.14"],
      ["Operating expenses", "2.05", "2.15"],
      ["Gross profit", "3.17", "3.29"],
      ["EBITDA", "1.21", "1.09"],
      ["Cash balance", "10.72", "11.00"]
    ].forEach(([name, a, b], i) => {
      let y = 492 + i * 96;
      if (i === 1) rule(y - 55, 68, 762, 91, "#e8ecdd");
      text(70, y, name, 32);
      text(420, y, a, 31);
      text(565, y, b, 31);
      rule(y + 33, 68, 762, 1);
      const values = [
        [25, 20, 30, 37, 29, 35, 24, 5],
        [26, 24, 17, 35, 20, 4, 13, 28],
        [5, 21, 36, 33, 25, 20, 27, 29],
        [9, 21, 15, 30, 24, 27, 35, 3],
        [3, 16, 18, 23, 27, 14, 35, 34]
      ][i];
      svg +=
        '<polyline points="' +
        values.map((n, j) => 706 + 17 * j + "," + (y - 35 + n)).join(" ") +
        '" stroke="#21664d" fill="none" stroke-width="4"/>';
    });
    text(71, 986, type === "report" ? "2 of 10 approved" : "Operating expenses", 38);
    text(
      71,
      1042,
      type === "report" ? "Approved commentary only" : "Facilities moved the office refit to January.",
      27
    );
  } else if (type === "review" || type === "trend") {
    text(70, 302, type === "review" ? "Operating expenses" : "Cash balance", 36);
    text(69, 423, type === "review" ? "$2.05M" : "$10.72M", 98);
    text(470, 408, type === "review" ? "4.5% below plan" : "2.5% below plan", 31);
    for (let j = 0; j < 5; j++) rule(478 + j * 50, 70, 755, 2, "#c7c7b4");
    const vals =
      type === "review"
        ? [2054, 2065, 2104, 2012, 2087, 2169, 2125, 2049]
        : [11500, 11194, 11185, 10988, 10879, 11209, 10683, 10716];
    const coords = vals
      .map(
        (v, i) =>
          70 +
          i * 107 +
          "," +
          (666 - ((v - Math.min(...vals)) / (Math.max(...vals) - Math.min(...vals))) * 180)
      )
      .join(" ");
    svg += '<polyline points="' + coords + '" fill="none" stroke="#185f46" stroke-width="9"/>';
    text(70, 733, "May", 24);
    text(770, 733, "Dec", 24);
    rule(783);
    text(70, 857, "Variance commentary", 44);
    if (type === "review") {
      text(70, 928, "Facilities postponed the office refit to January.", 30);
      text(70, 974, "The cost may shift into the next period.", 30);
    } else {
      text(70, 928, "Closing balance against plan", 31);
      text(70, 974, "Plan     $11.00M", 31);
    }
  } else {
    text(70, 330, type === "terms" ? "Review and approval" : "Workspace records", 45);
    for (let j = 0; j < 15; j++)
      rule(396 + j * 36 + (j > 6 ? 55 : 0), 70, j == 6 || j == 14 ? 412 : 745 - (j % 3) * 18, 7, "#9a9b85");
    svg +=
      '<path d="M100 1065 Q355 864 229 1001 T311 1017 Q245 1102 430 1000 T446 1040 L570 1014" fill="none" stroke="#254735" stroke-width="6"/>';
  }
  rule(1090);
  text(68, 1144, type === "terms" ? "TERMS OF USE" : "SAMPLE   /   FINANCE", 21, "#886433", "Arial");
  return svg + "</svg>";
}
for (const [type, title] of Object.entries({
  executive: "Executive Summary",
  report: "Financial Review",
  review: "Financial Review",
  trend: "Monthly Close",
  terms: "Terms of use",
  ledger: "Activity log",
  privacy: "Data retention"
})) {
  await sharp(Buffer.from(paperArt(title, type)))
    .png()
    .toFile(out + type + ".png");
}
function book(x, y, angle, opened, kind) {
  const b = group(scene, x, y, 0, angle);
  box(b, "green", 3.92, 4.89, 0.2, 0, 0, 0.04, 0.095);
  box(b, "gold", 3.84, 4.8, 0.038, 0, 0, 0.135);
  stack(b, 0.07, 0, 0.32, kind);
  for (let i = 0; i < 3; i++)
    box(b, ["gold", "green", "edges"][i], 0.45, 0.79, 0.055, 1.75, 1.4 - i * 0.83, 0.17);
  if (opened) {
    const left = group(b, -3.88, 0, 0.036);
    left.name = "cover";
    left.rotation.y = 0.16;
    box(left, "green", 3.94, 4.89, 0.22, 0, 0, 0, 0.103);
    box(left, "gold", 3.82, 4.79, 0.042, 0, 0, 0.109);
    if (kind === "report") {
      box(left, "ivory", 3.75, 4.75, 0.12, 0, 0, 0.205);
      const pocket = new T.Shape();
      pocket.moveTo(-1.81, -2.3);
      pocket.lineTo(-1.81, -0.46);
      pocket.lineTo(1.12, -1.16);
      pocket.lineTo(1.12, -2.3);
      pocket.closePath();
      add(
        left,
        "ivory",
        new T.ExtrudeGeometry(pocket, { depth: 0.026, bevelSize: 0.007, bevelThickness: 0.007 }),
        0,
        0,
        0.275
      );
      box(left, "gold", 3.0, 0.023, 0.015, -0.345, -0.835, 0.302, 0.005, -0.235);
    } else stack(left, -0.02, 0, 0.305, kind === "terms" ? "ledger" : "trend");
    box(b, "gold", 0.28, 4.75, 0.24, -1.93, 0, 0.16, 0.12);
    for (let y of [-1.72, -1.36, 1.36, 1.72]) {
      for (let x of [-2.32, -1.54]) ring(b, "bronze", 0.085, 0.024, x, y, x < -2 ? 0.41 : 0.33);
      ring(b, "gold", 0.385, 0.044, -1.93, y, 0.33, pi / 2);
    }
    stamp(b, 1.18, -1.57, 0.44);
  } else {
    box(b, "gold", 3.89, 4.9, 0.075, 0, 0, 0.417);
    box(b, "green", 3.85, 4.88, 0.136, 0, 0, 0.49, 0.068);
    for (const t of [-1, 1]) {
      box(b, "gold", 0.019, 4.33, 0.012, t * 1.6 + 0.071, 0, 0.56);
      box(b, "gold", 3.21, 0.019, 0.012, 0.071, t * 2.16, 0.56);
      for (let i = 0; i < 2; i++) box(b, "gold", 0.33, 0.062, 0.66, -1.86, t * (1.58 + i * 0.22), 0.265);
    }
    box(b, "gold", 0.08, 4.78, 0.04, -1.67, 0, 0.554);
    box(b, "gold", 0.46, 0.66, 0.61, 1.79, 0, 0.35, 0.08);
    box(b, "enamel", 0.32, 0.53, 0.06, 1.76, 0, 0.659);
    if (kind === "review") {
      emblem(b, 0.08, 0.23, 0.607, 1.47);
      box(b, "gold", 1.28, 0.024, 0.018, 0.09, -1.22, 0.569);
    }
  }
  return b;
}
function lock(p) {
  const g = group(p, 0, 0, 0.67, 0.15);
  g.rotation.x = 0.18;
  g.name = "lock";
  tube(
    g,
    "gold",
    [
      [-0.76, 0, 0],
      [-0.76, 1.17, 0],
      [-0.53, 1.7, 0],
      [0, 1.92, 0],
      [0.53, 1.7, 0],
      [0.76, 1.17, 0],
      [0.76, 0, 0]
    ],
    0.168
  );
  box(g, "gold", 2.62, 2.06, 0.68, 0, -0.53, 0.26, 0.18);
  box(g, "enamel", 2.48, 1.92, 0.15, 0, -0.53, 0.599, 0.075);
  for (let y of [-1.33, 0.27]) box(g, "gold", 2.22, 0.018, 0.012, 0, y, 0.676);
  ring(g, "gold", 0.61, 0.023, 0, -0.53, 0.695);
  bar(g, "gold", 0.215, 0.035, 0, -0.387, 0.7, true);
  box(g, "gold", 0.164, 0.504, 0.04, 0, -0.7, 0.7);
}
function shield(p) {
  const q = group(p, 0, 0, 0.68, 0.17);
  q.rotation.x = 0.18;
  q.name = "shield";
  const sh = new T.Shape();
  sh.moveTo(0, 1.93);
  sh.quadraticCurveTo(0.94, 1.49, 1.62, 1.45);
  sh.bezierCurveTo(1.7, -0.56, 1.35, -1.29, 0, -2.04);
  sh.bezierCurveTo(-1.35, -1.29, -1.7, -0.56, -1.62, 1.45);
  sh.quadraticCurveTo(-0.94, 1.49, 0, 1.93);
  for (let [m, s, z] of [
    ["gold", 1, 0],
    ["enamel", 0.938, 0.147],
    ["gold", 0.847, 0.184],
    ["green", 0.833, 0.198]
  ]) {
    add(
      q,
      m,
      new T.ExtrudeGeometry(sh, {
        depth: 0.21,
        bevelSize: 0.06,
        bevelThickness: 0.055,
        bevelSegments: 6
      }).scale(s, s, 1),
      0,
      0,
      z
    );
  }
  emblem(q, 0, 0.13, 0.49, 1.52);
}
for (const kind of ["hero", "binder", "security", "privacy", "terms", "signin", "signup"]) {
  scene = new T.Group();
  if (kind === "hero") {
    const b = group(scene, 0.75, 0, 0, -0.405);
    b.rotation.x = 0.18;
    box(b, "bronze", 3.98, 5.15, 0.19, 0, 0, 0, 0.091);
    box(b, "gold", 3.96, 5.11, 0.108, 0, 0, 0.102, 0.05);
    box(b, "ivory", 3.73, 4.87, 0.039, 0, 0, 0.165);
    stack(b, 0.035, -0.07, 0.38, "executive");
    box(b, "gold", 1.82, 0.19, 0.125, 0, 2.18, 0.46);
    box(b, "bronze", 1.5, 0.066, 0.06, 0, 2.15, 0.523);
    tube(
      b,
      "gold",
      [
        [-0.75, 2.19, 0.49],
        [-0.66, 2.52, 0.505],
        [0, 2.57, 0.51],
        [0.66, 2.52, 0.505],
        [0.75, 2.19, 0.49]
      ],
      0.047
    );
    for (const i of [-1, 1]) bar(b, "bronze", 0.041, 0.044, i * 0.82, 2.176, 0.515, true);
    tube(
      b,
      "gold",
      [
        [1.93, 0.28, 0.1],
        [2.16, 0.19, 0.099],
        [2.16, -0.15, 0.099],
        [1.93, -0.23, 0.1]
      ],
      0.033
    );
    tube(
      b,
      "gold",
      [
        [1.87, 0.09, 0.18],
        [2.05, 0.21, 0.19],
        [2.17, 0.083, 0.14],
        [1.87, -0.09, 0.18]
      ],
      0.028
    );
  } else if (kind === "binder") {
    const b = book(1.28, -0.2, -0.32, true, "report");
    const t = group(b, 2.35, -0.23, -0.035, -0.13);
    t.name = "slip";
    box(t, "ivory", 1.12, 1.94, 0.028, 0, 0, 0);
    for (let i = 0; i < 6; i++)
      box(t, "bronze", 0.76 - (i % 2) * 0.21, 0.013, 0.006, 0, -0.7 + i * 0.095, 0.016);
    bar(t, "enamel", 0.28, 0.025, 0.06, 0.41, 0.028, true);
    emblem(t, 0.06, 0.41, 0.055, 0.31);
  } else if (kind === "signin" || kind === "terms") {
    book(1.57, -0.24, -0.28, true, kind === "terms" ? "terms" : "review");
    pen(scene, 4.22, -0.53, 0.14, -0.39);
    clip(scene, -4.64, -0.93, 0.064, 0.39);
    clip(scene, -4.25, -1.28, 0.095, -0.65);
  } else if (kind === "signup") {
    const sheet = group(scene, -1.1, 0, 0.012, 0.2);
    stack(sheet, 0, 0, 0, "trend");
    book(0.25, -0.1, -0.25, false, "review");
    pen(scene, 2.99, -0.31, 0.17, -0.39);
    clip(scene, -3.22, -1.5, 0.056, 0.38);
  } else {
    const sheet = group(scene, -0.83, 0.15, 0.012, 0.2);
    stack(sheet, 0, 0, 0, kind === "security" ? "ledger" : "privacy");
    const b = book(0.26, -0.18, -0.32, false, kind === "security" ? "ledger" : "privacy");
    if (kind === "security") lock(b);
    else shield(b);
    clip(scene, -2.33, -1.68, 0.07, 0.24);
    clip(scene, -2.17, -1.85, 0.093, -0.52);
  }
  scene.updateMatrixWorld();
  const mats = new Map();

  scene.traverse((o) => {
    if (!o.isMesh) return;
    if (!mats.has(o.name)) mats.set(o.name, new T.Group());
    const clone = new T.Mesh(o.geometry.clone().applyMatrix4(o.matrixWorld));
    mats.get(o.name).add(clone);
    if (["signin", "signup"].includes(kind)) return;
    let moving = "base";
    o.traverseAncestors((parent) => {
      if (parent.name) moving = parent.name;
    });
    const metal = ["gold", "bronze"].includes(o.name);
    const key = moving + ":" + (metal ? "brass" : "paper");
    let geom = clone.geometry.clone();
    if (geom.index) geom = geom.toNonIndexed();
    geom.deleteAttribute("uv");
    if (!parts.has(key)) parts.set(key, []);
    parts.get(key).push(geom);
  });
  if (parts.size) await save("desk-" + kind);
  for (const [mat, obj] of mats)
    fs.writeFileSync(out + kind + "-" + mat + ".obj", new OBJExporter().parse(obj));
}
