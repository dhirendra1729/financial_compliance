import { useEffect, useRef } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

export type BgSpecimenMode = "FAIL" | "PASS";
export type BgSceneTheme = "fintech" | "brutalist";

interface DisposablePool {
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  textures: THREE.Texture[];
}

function createLeatherBumpTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#808080";
    ctx.fillRect(0, 0, size, size);
    let seed = 42;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 3600; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 1.1 + rand() * 1.9;
      const shade = Math.floor(92 + rand() * 78);
      ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 4);
  return tex;
}

function createPaperEdgeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#f1efe8";
    ctx.fillRect(0, 0, 128, 256);
    for (let y = 0; y < 256; y += 3) {
      ctx.fillStyle = y % 6 === 0 ? "rgba(148, 163, 184, 0.28)" : "rgba(255, 255, 255, 0.45)";
      ctx.fillRect(0, y, 128, 1.3);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createMarbleTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 256, 256);
    grad.addColorStop(0, "#1e293b");
    grad.addColorStop(0.5, "#0f172a");
    grad.addColorStop(1, "#1e3a8a");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = "rgba(226, 232, 240, 0.14)";
    for (let i = 0; i < 14; i++) {
      ctx.lineWidth = 0.8 + (i % 3) * 0.6;
      ctx.beginPath();
      ctx.moveTo(0, (i * 22) % 256);
      ctx.bezierCurveTo(80, (i * 37) % 256, 175, (i * 53) % 256, 256, ((i + 2) * 29) % 256);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createStatutoryPageTexture(
  title: string,
  lines: string[],
  stamp: { text: string; bg: string; textCol: string },
  isRightPage = false
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 768;
  canvas.height = 1024;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    // Subtle paper brightness & inner-spine ambient shading
    const bgGrad = ctx.createLinearGradient(isRightPage ? 0 : 768, 0, isRightPage ? 768 : 0, 0);
    bgGrad.addColorStop(0, "#e6e8ec");
    bgGrad.addColorStop(0.14, "#fafaf7");
    bgGrad.addColorStop(1, "#ffffff");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle double editorial hairline frame
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 3;
    ctx.strokeRect(32, 32, canvas.width - 64, canvas.height - 64);
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(42, 42, canvas.width - 84, canvas.height - 84);

    // Cobalt header banner
    const hdrGrad = ctx.createLinearGradient(56, 56, canvas.width - 56, 152);
    hdrGrad.addColorStop(0, "#1e3a8a");
    hdrGrad.addColorStop(1, "#2563eb");
    ctx.fillStyle = hdrGrad;
    ctx.fillRect(56, 56, canvas.width - 112, 92);

    ctx.fillStyle = "#ffffff";
    ctx.font = "700 40px 'Public Sans', system-ui, sans-serif";
    ctx.fillText(title, 82, 116);

    // Gold decorative underline
    ctx.fillStyle = "#d97706";
    ctx.fillRect(56, 150, canvas.width - 112, 5);

    ctx.font = "600 30px 'JetBrains Mono', monospace";
    lines.forEach((line, idx) => {
      const y = 248 + idx * 108;
      ctx.fillStyle = "#1e293b";
      ctx.fillText(line, 82, y);
      ctx.strokeStyle = "#e2e8f0";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(82, y + 32);
      ctx.lineTo(canvas.width - 82, y + 32);
      ctx.stroke();
    });

    // Statutory stamp
    ctx.save();
    ctx.translate(canvas.width / 2, 855);
    ctx.rotate(-0.045);
    ctx.fillStyle = stamp.bg;
    ctx.fillRect(-200, -44, 400, 88);
    ctx.strokeStyle = stamp.textCol;
    ctx.lineWidth = 3;
    ctx.strokeRect(-200, -44, 400, 88);
    ctx.fillStyle = stamp.textCol;
    ctx.font = "700 32px 'JetBrains Mono', monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(stamp.text, 0, 2);
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Curves an open book page/block subtly upward out of the spine gutter,
 * eliminating flat slab geometry.
 */
function deformBookArc(
  geo: THREE.BufferGeometry,
  side: "left" | "right",
  halfSpan: number,
  archAmp = 0.085
) {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    // Distance 0 at inner spine edge -> 1 at outer fore-edge
    const u =
      side === "right"
        ? THREE.MathUtils.clamp((x + halfSpan) / (2 * halfSpan), 0, 1)
        : THREE.MathUtils.clamp((halfSpan - x) / (2 * halfSpan), 0, 1);
    const arch = Math.sin(u * Math.PI) * archAmp - (1 - u) * (1 - u) * 0.055;
    pos.setXYZ(i, x, y, z + arch);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
}

function computeGutterLayout(
  viewportWidth: number,
  viewportHeight: number,
  fovDeg: number,
  camZ: number,
  centerWidthPx: number
) {
  const sheetWidthPx = Math.min(viewportWidth * 0.72, centerWidthPx);
  const sheetHalfPx = sheetWidthPx / 2;
  const gutterPx = Math.max(0, (viewportWidth - sheetWidthPx) / 2);

  if (gutterPx < 120) {
    return { visible: false, centerOffset: 5.5, scale: 0.72 };
  }

  const dist = camZ + 1.8;
  const worldHeight = 2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2) * dist;
  const aspect = viewportWidth / Math.max(viewportHeight, 1);
  const worldWidth = worldHeight * aspect;
  const pxToWorld = worldWidth / Math.max(viewportWidth, 1);
  const gutterCenterPx = sheetHalfPx + gutterPx * 0.5;
  const centerOffset = gutterCenterPx * pxToWorld;
  const scale = THREE.MathUtils.clamp((gutterPx / 280) * 1.05, 0.72, 1.15);

  return { visible: true, centerOffset, scale };
}

export function NeobrutalistBg3D({
  specimenMode = "FAIL",
  theme = "fintech",
  centerWidthPx = 640,
}: {
  specimenMode?: BgSpecimenMode;
  theme?: BgSceneTheme;
  centerWidthPx?: number;
}) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const specimenModeRef = useRef<BgSpecimenMode>(specimenMode);

  useEffect(() => {
    specimenModeRef.current = specimenMode;
  }, [specimenMode]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container || typeof window === "undefined") return;

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        powerPreference: "high-performance",
      });
    } catch {
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    // Studio IBL Reflections so brushed brass, leather clearcoat & marble speculars look tactile
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.88;

    const fovDeg = 16;
    const camZ = 24;
    const aspect = window.innerWidth / Math.max(window.innerHeight, 1);
    const camera = new THREE.PerspectiveCamera(fovDeg, aspect, 0.5, 100);
    camera.position.set(0, 0.15, camZ);
    camera.lookAt(0, 0, 0);

    // Three-point studio lighting
    const hemi = new THREE.HemisphereLight(0xf8fafc, 0x94a3b8, 0.95);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(0xfffcf5, 2.2);
    keyLight.position.set(7, 10, 12);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x93c5fd, 1.35);
    rimLight.position.set(-8, 3, -4);
    scene.add(rimLight);
    const fillLight = new THREE.DirectionalLight(0xe2e8f0, 0.75);
    fillLight.position.set(0, -6, 9);
    scene.add(fillLight);

    const pool: DisposablePool = {
      geometries: [],
      materials: [],
      textures: [],
    };
    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      pool.geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      pool.materials.push(m);
      return m;
    };
    const trackTex = <T extends THREE.Texture>(t: T): T => {
      pool.textures.push(t);
      return t;
    };

    const leatherBump = trackTex(createLeatherBumpTexture());
    const paperEdgeTex = trackTex(createPaperEdgeTexture());
    const marbleTex = trackTex(createMarbleTexture());

    const matCover = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x172554,
        roughness: 0.42,
        metalness: 0.06,
        bumpMap: leatherBump,
        bumpScale: 0.015,
        clearcoat: 0.35,
        clearcoatRoughness: 0.32,
      })
    );
    const matSpine = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x1e3a8a,
        roughness: 0.36,
        metalness: 0.08,
        bumpMap: leatherBump,
        bumpScale: 0.018,
        clearcoat: 0.42,
        clearcoatRoughness: 0.25,
      })
    );
    const matBrass = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xd4a446,
        metalness: 0.88,
        roughness: 0.24,
        clearcoat: 0.35,
        clearcoatRoughness: 0.16,
      })
    );
    const matDarkSteel = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x334155,
        metalness: 0.82,
        roughness: 0.3,
      })
    );
    const matMarble = trackMat(
      new THREE.MeshPhysicalMaterial({
        map: marbleTex,
        roughness: 0.18,
        metalness: 0.04,
        clearcoat: 0.85,
        clearcoatRoughness: 0.12,
      })
    );
    const matPaperEdge = trackMat(
      new THREE.MeshStandardMaterial({
        map: paperEdgeTex,
        color: 0xfaf8f2,
        roughness: 0.72,
        metalness: 0.01,
      })
    );
    const matRibbon = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x1d4ed8,
        roughness: 0.48,
        metalness: 0.04,
        sheen: 0.85,
        sheenColor: new THREE.Color(0x93c5fd),
        side: THREE.DoubleSide,
      })
    );
    const matFailCore = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xdc2626,
        emissive: 0x7f1d1d,
        emissiveIntensity: 0.28,
        roughness: 0.18,
        metalness: 0.15,
        clearcoat: 0.85,
      })
    );
    const matPassCore = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x059669,
        emissive: 0x064e3b,
        emissiveIntensity: 0.28,
        roughness: 0.18,
        metalness: 0.15,
        clearcoat: 0.85,
      })
    );

    const leftPageTex = trackTex(
      createStatutoryPageTexture(
        "RBI KFS §29",
        [
          "APR_METHOD = IRR",
          "NET_DISB > 0",
          "PENAL_CAP <= NO",
          "BORROWER_AGE >= 21",
          "COOLING_OFF >= 3d",
        ],
        { text: "STATUTORY LAW", bg: "#EFF6FF", textCol: "#1D4ED8" },
        false
      )
    );
    const rightPageTex = trackTex(
      createStatutoryPageTexture(
        "AUDIT CHECK",
        [
          "DISCLOSED: 18.4%",
          "COMPUTED:  19.2%",
          "DRIFT:    +0.80%",
          "PENALIZED: NONE",
          "HASHED:  SHA-256",
        ],
        { text: "ZERO GUESSING", bg: "#ECFDF5", textCol: "#047857" },
        true
      )
    );
    const leafTex = trackTex(
      createStatutoryPageTexture(
        "ANNEX-I AST",
        [
          "rule apr_parity:",
          "  require |d - c|",
          "  <= 0.10%",
          "  else FAIL",
          "  cite RBI/2024",
        ],
        { text: "RULE SPEC", bg: "#EFF6FF", textCol: "#1D4ED8" },
        true
      )
    );

    const matLeftPage = trackMat(
      new THREE.MeshStandardMaterial({ map: leftPageTex, roughness: 0.68, metalness: 0.01 })
    );
    const matRightPage = trackMat(
      new THREE.MeshStandardMaterial({ map: rightPageTex, roughness: 0.68, metalness: 0.01 })
    );
    const matLeaf = trackMat(
      new THREE.MeshStandardMaterial({
        map: leafTex,
        roughness: 0.65,
        metalness: 0.01,
        side: THREE.DoubleSide,
      })
    );

    // =========================================================================
    // 1. LEFT GUTTER: LEATHERBOUND STATUTORY VOLUME WITH CURVED PAGES & BRASS TRIM
    // =========================================================================
    const bookGroup = new THREE.Group();
    bookGroup.rotation.set(0.32, 0.44, -0.05);

    // Rounded leather spine cradle + raised ribbed hubs & gold bands
    const spineGeo = trackGeo(
      new THREE.CylinderGeometry(0.19, 0.19, 1.98, 28, 1, false, Math.PI * 0.5, Math.PI)
    );
    const spineMesh = new THREE.Mesh(spineGeo, matSpine);
    spineMesh.position.set(0, 0, -0.04);
    spineMesh.rotation.y = Math.PI;
    bookGroup.add(spineMesh);

    const hubGeo = trackGeo(new THREE.TorusGeometry(0.195, 0.022, 12, 24, Math.PI));
    const goldBandGeo = trackGeo(new THREE.TorusGeometry(0.198, 0.008, 8, 24, Math.PI));
    [-0.68, -0.22, 0.24, 0.7].forEach((hy) => {
      const hub = new THREE.Mesh(hubGeo, matSpine);
      hub.position.set(0, hy, -0.04);
      hub.rotation.set(Math.PI / 2, 0, Math.PI);
      bookGroup.add(hub);

      const band = new THREE.Mesh(goldBandGeo, matBrass);
      band.position.set(0, hy + 0.032, -0.04);
      band.rotation.set(Math.PI / 2, 0, Math.PI);
      bookGroup.add(band);
    });

    // Beveled leather boards (RoundedBoxGeometry replaces sharp BoxGeometry slabs)
    const boardGeo = trackGeo(new RoundedBoxGeometry(1.38, 1.98, 0.075, 4, 0.022));
    const leftBoardPivot = new THREE.Group();
    leftBoardPivot.position.set(-0.08, 0, -0.02);
    leftBoardPivot.rotation.y = 0.22;
    bookGroup.add(leftBoardPivot);

    const leftBoard = new THREE.Mesh(boardGeo, matCover);
    leftBoard.position.set(-0.69, 0, 0);
    leftBoardPivot.add(leftBoard);

    const rightBoardPivot = new THREE.Group();
    rightBoardPivot.position.set(0.08, 0, -0.02);
    rightBoardPivot.rotation.y = -0.22;
    bookGroup.add(rightBoardPivot);

    const rightBoard = new THREE.Mesh(boardGeo, matCover);
    rightBoard.position.set(0.69, 0, 0);
    rightBoardPivot.add(rightBoard);

    // Brass corner protectors on outer corners of both covers
    const cornerShape = new THREE.Shape();
    cornerShape.moveTo(0, 0);
    cornerShape.lineTo(0.2, 0);
    cornerShape.lineTo(0, 0.2);
    cornerShape.closePath();
    const cornerGeo = trackGeo(
      new THREE.ExtrudeGeometry(cornerShape, {
        depth: 0.09,
        bevelEnabled: true,
        bevelThickness: 0.008,
        bevelSize: 0.008,
        bevelSegments: 2,
      })
    );
    cornerGeo.translate(0, 0, -0.045);

    const addCorner = (parent: THREE.Group, x: number, y: number, rotZ: number) => {
      const c = new THREE.Mesh(cornerGeo, matBrass);
      c.position.set(x, y, 0);
      c.rotation.z = rotZ;
      parent.add(c);
    };
    addCorner(leftBoardPivot, -1.385, 0.995, -Math.PI / 2);
    addCorner(leftBoardPivot, -1.385, -0.995, 0);
    addCorner(rightBoardPivot, 1.385, 0.995, Math.PI);
    addCorner(rightBoardPivot, 1.385, -0.995, Math.PI / 2);

    // Curved paper stacks (deformed along X for authentic gutter dip + arch)
    const leftStackGeo = trackGeo(new THREE.BoxGeometry(1.24, 1.82, 0.19, 18, 2, 2));
    deformBookArc(leftStackGeo, "left", 0.62, 0.075);
    const leftStack = new THREE.Mesh(leftStackGeo, matPaperEdge);
    leftStack.position.set(-0.64, 0, 0.13);
    leftBoardPivot.add(leftStack);

    const rightStackGeo = trackGeo(new THREE.BoxGeometry(1.24, 1.82, 0.19, 18, 2, 2));
    deformBookArc(rightStackGeo, "right", 0.62, 0.075);
    const rightStack = new THREE.Mesh(rightStackGeo, matPaperEdge);
    rightStack.position.set(0.64, 0, 0.13);
    rightBoardPivot.add(rightStack);

    // Curved printed page faces matching the stack arch cleanly
    const leftFaceGeo = trackGeo(new THREE.PlaneGeometry(1.18, 1.72, 20, 4));
    deformBookArc(leftFaceGeo, "left", 0.59, 0.078);
    const leftFace = new THREE.Mesh(leftFaceGeo, matLeftPage);
    leftFace.position.set(-0.64, 0, 0.232);
    leftBoardPivot.add(leftFace);

    const rightFaceGeo = trackGeo(new THREE.PlaneGeometry(1.18, 1.72, 20, 4));
    deformBookArc(rightFaceGeo, "right", 0.59, 0.078);
    const rightFace = new THREE.Mesh(rightFaceGeo, matRightPage);
    rightFace.position.set(0.64, 0, 0.232);
    rightBoardPivot.add(rightFace);

    // Flowing swallowtail silk bookmark ribbon extruded along curve
    const ribbonShape = new THREE.Shape();
    ribbonShape.moveTo(-0.07, 0);
    ribbonShape.lineTo(0.07, 0);
    ribbonShape.lineTo(0.085, -0.68);
    ribbonShape.lineTo(0.0, -0.54);
    ribbonShape.lineTo(-0.075, -0.68);
    ribbonShape.closePath();
    const ribbonGeo = trackGeo(
      new THREE.ExtrudeGeometry(ribbonShape, {
        depth: 0.012,
        bevelEnabled: true,
        bevelThickness: 0.003,
        bevelSize: 0.003,
        curveSegments: 8,
      })
    );
    const rPos = ribbonGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < rPos.count; i++) {
      const rx = rPos.getX(i);
      const ry = rPos.getY(i);
      const rz = rPos.getZ(i);
      const t = Math.abs(ry) / 0.68;
      rPos.setXYZ(i, rx + Math.sin(t * 2.4) * 0.055, ry, rz + Math.sin(t * Math.PI) * 0.065);
    }
    rPos.needsUpdate = true;
    ribbonGeo.computeVertexNormals();
    const ribbonMesh = new THREE.Mesh(ribbonGeo, matRibbon);
    ribbonMesh.position.set(0.04, -0.82, 0.08);
    bookGroup.add(ribbonMesh);

    // Animated turning page (32x8 mesh curling naturally from spine gutter)
    const leafGeo = trackGeo(new THREE.PlaneGeometry(1.18, 1.7, 28, 6));
    leafGeo.translate(0.59, 0, 0);
    const leafBasePos = (leafGeo.attributes.position.array as Float32Array).slice();
    const leafMesh = new THREE.Mesh(leafGeo, matLeaf);
    leafMesh.position.set(0.02, 0, 0.255);
    bookGroup.add(leafMesh);

    scene.add(bookGroup);

    // =========================================================================
    // 2. RIGHT GUTTER: ARCHITECTURAL LATHE BRASS & MARBLE JUSTICE SCALES
    // =========================================================================
    const scalesGroup = new THREE.Group();
    scalesGroup.rotation.set(0.14, -0.34, 0);

    // Stepped marble pedestal base (48-segment LatheGeometry)
    const marbleProfile = [
      new THREE.Vector2(0.0, -1.62),
      new THREE.Vector2(0.98, -1.62),
      new THREE.Vector2(0.98, -1.52),
      new THREE.Vector2(0.92, -1.44),
      new THREE.Vector2(0.76, -1.42),
      new THREE.Vector2(0.72, -1.32),
      new THREE.Vector2(0.58, -1.24),
      new THREE.Vector2(0.0, -1.24),
    ];
    const marblePedestalGeo = trackGeo(new THREE.LatheGeometry(marbleProfile, 48));
    scalesGroup.add(new THREE.Mesh(marblePedestalGeo, matMarble));

    // Brass base collar + turned baluster pillar (LatheGeometry)
    const columnProfile = [
      new THREE.Vector2(0.0, -1.24),
      new THREE.Vector2(0.46, -1.24),
      new THREE.Vector2(0.42, -1.16),
      new THREE.Vector2(0.24, -1.1),
      new THREE.Vector2(0.21, -0.96),
      new THREE.Vector2(0.14, -0.78),
      new THREE.Vector2(0.18, -0.35),
      new THREE.Vector2(0.13, 0.22),
      new THREE.Vector2(0.17, 0.34),
      new THREE.Vector2(0.11, 0.48),
      new THREE.Vector2(0.1, 0.96),
      new THREE.Vector2(0.16, 1.04),
      new THREE.Vector2(0.08, 1.2),
      new THREE.Vector2(0.14, 1.28),
      new THREE.Vector2(0.07, 1.42),
      new THREE.Vector2(0.015, 1.56),
      new THREE.Vector2(0.0, 1.58),
    ];
    const columnGeo = trackGeo(new THREE.LatheGeometry(columnProfile, 40));
    scalesGroup.add(new THREE.Mesh(columnGeo, matBrass));

    // Fulcrum pivot housing & equilibrium pointer needle
    const fulcrumHub = new THREE.Mesh(
      trackGeo(new RoundedBoxGeometry(0.28, 0.26, 0.22, 3, 0.04)),
      matDarkSteel
    );
    fulcrumHub.position.set(0, 0.98, 0);
    scalesGroup.add(fulcrumHub);

    const beamPivot = new THREE.Group();
    beamPivot.position.set(0, 0.98, 0);
    scalesGroup.add(beamPivot);

    // Traditional arched & tapered balance beam (ExtrudeGeometry with chamfer bevel)
    const beamShape = new THREE.Shape();
    beamShape.moveTo(-1.34, 0.02);
    beamShape.quadraticCurveTo(-0.68, 0.09, -0.14, 0.14);
    beamShape.lineTo(0.14, 0.14);
    beamShape.quadraticCurveTo(0.68, 0.09, 1.34, 0.02);
    beamShape.lineTo(1.34, -0.04);
    beamShape.quadraticCurveTo(0.68, -0.01, 0.16, -0.08);
    beamShape.lineTo(-0.16, -0.08);
    beamShape.quadraticCurveTo(-0.68, -0.01, -1.34, -0.04);
    beamShape.closePath();

    const beamGeo = trackGeo(
      new THREE.ExtrudeGeometry(beamShape, {
        depth: 0.09,
        bevelEnabled: true,
        bevelThickness: 0.014,
        bevelSize: 0.014,
        bevelSegments: 3,
      })
    );
    beamGeo.translate(0, 0, -0.045);
    beamPivot.add(new THREE.Mesh(beamGeo, matBrass));

    // Vertical equilibrium indicator pointer below fulcrum
    const pointerGeo = trackGeo(new THREE.ConeGeometry(0.028, 0.34, 16));
    pointerGeo.rotateX(Math.PI);
    const pointerNeedle = new THREE.Mesh(pointerGeo, matDarkSteel);
    pointerNeedle.position.set(0, -0.18, 0.08);
    beamPivot.add(pointerNeedle);

    // Scroll eyelets at both ends of the balance beam
    const eyeletGeo = trackGeo(new THREE.TorusGeometry(0.07, 0.018, 12, 24));
    [-1.34, 1.34].forEach((ex) => {
      const eye = new THREE.Mesh(eyeletGeo, matBrass);
      eye.position.set(ex, -0.03, 0);
      beamPivot.add(eye);
    });

    // Helper: 3-strand suspension rigging + LatheGeometry hammered brass concave weighing dish
    const panDishProfile = [
      new THREE.Vector2(0.0, -0.09),
      new THREE.Vector2(0.22, -0.085),
      new THREE.Vector2(0.45, -0.04),
      new THREE.Vector2(0.62, 0.05),
      new THREE.Vector2(0.66, 0.08),
      new THREE.Vector2(0.62, 0.095),
      new THREE.Vector2(0.46, 0.02),
      new THREE.Vector2(0.22, -0.035),
      new THREE.Vector2(0.0, -0.042),
    ];
    const panDishGeo = trackGeo(new THREE.LatheGeometry(panDishProfile, 40));

    // Calibrated Brass Weight geometry (LatheGeometry with waist & knob finial)
    const weightProfile = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.22, 0.0),
      new THREE.Vector2(0.23, 0.04),
      new THREE.Vector2(0.2, 0.24),
      new THREE.Vector2(0.14, 0.28),
      new THREE.Vector2(0.1, 0.34),
      new THREE.Vector2(0.15, 0.4),
      new THREE.Vector2(0.12, 0.46),
      new THREE.Vector2(0.0, 0.48),
    ];
    const weightGeo = trackGeo(new THREE.LatheGeometry(weightProfile, 32));
    const hookRingGeo = trackGeo(new THREE.TorusGeometry(0.045, 0.012, 10, 20));
    const rimRingGeo = trackGeo(new THREE.TorusGeometry(0.03, 0.01, 8, 16));

    const createPanAssembly = (isRight: boolean) => {
      const anchor = new THREE.Group();
      anchor.position.set(isRight ? 1.34 : -1.34, -0.06, 0);
      beamPivot.add(anchor);

      const hook = new THREE.Mesh(hookRingGeo, matBrass);
      hook.position.set(0, -0.04, 0);
      hook.rotation.y = Math.PI / 2;
      anchor.add(hook);

      const dishY = -1.24;
      const dish = new THREE.Mesh(panDishGeo, matBrass);
      dish.position.set(0, dishY, 0);
      anchor.add(dish);

      // Three radially spaced suspension rods from top hook to dish rim
      const topPt = new THREE.Vector3(0, -0.06, 0);
      [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3].forEach((ang) => {
        const rx = Math.cos(ang) * 0.56;
        const rz = Math.sin(ang) * 0.56;
        const botPt = new THREE.Vector3(rx, dishY + 0.08, rz);
        const dir = new THREE.Vector3().subVectors(botPt, topPt);
        const len = dir.length();
        const rodGeo = trackGeo(new THREE.CylinderGeometry(0.011, 0.011, len, 8));
        const rod = new THREE.Mesh(rodGeo, matDarkSteel);
        rod.position.copy(topPt).addScaledVector(dir, 0.5);
        rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
        anchor.add(rod);

        const rimEye = new THREE.Mesh(rimRingGeo, matBrass);
        rimEye.position.copy(botPt);
        rimEye.rotation.y = ang;
        anchor.add(rimEye);
      });

      if (!isRight) {
        const statutoryWeight = new THREE.Mesh(weightGeo, matBrass);
        statutoryWeight.position.set(0, dishY - 0.03, 0);
        anchor.add(statutoryWeight);
        return { anchor, coreMesh: null as THREE.Mesh | null };
      }

      // Right pan: brass bevel bezel + glowing semantic Compliance Seal prism
      const bezelRing = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.28, 0.3, 0.1, 32)),
        matBrass
      );
      bezelRing.position.set(0, dishY + 0.02, 0);
      anchor.add(bezelRing);

      const coreSeal = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.22, 0.22, 0.14, 32)),
        matFailCore
      );
      coreSeal.position.set(0, dishY + 0.04, 0);
      anchor.add(coreSeal);

      const sealCap = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(0.22, 0.02, 12, 32)),
        matBrass
      );
      sealCap.position.set(0, dishY + 0.1, 0);
      sealCap.rotation.x = Math.PI / 2;
      anchor.add(sealCap);

      return { anchor, coreMesh: coreSeal };
    };

    const leftPan = createPanAssembly(false);
    const rightPan = createPanAssembly(true);
    scene.add(scalesGroup);

    // =========================================================================
    // 3. LIFECYCLE, VISIBILITY PAUSE, RESIZE & SMOOTH PHYSICS MOTION
    // =========================================================================
    let layout = computeGutterLayout(
      container.clientWidth || window.innerWidth,
      container.clientHeight || 340,
      fovDeg,
      camZ,
      centerWidthPx
    );
    let pointerX = 0;
    let pointerY = 0;
    let targetX = 0;
    let targetY = 0;
    let currentBeamTilt = specimenModeRef.current === "FAIL" ? -0.2 : 0;
    let rafId = 0;
    let running = false;
    let contextLost = false;
    const clock = new THREE.Clock();

    const updateSize = () => {
      const width = container.clientWidth || window.innerWidth;
      const height = container.clientHeight || 340;
      camera.aspect = width / Math.max(height, 1);
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
      layout = computeGutterLayout(width, height, fovDeg, camZ, centerWidthPx);
    };

    const renderFrame = (elapsed: number) => {
      if (contextLost || !layout.visible) {
        renderer.clear();
        return;
      }

      const reduced = motionQuery.matches;
      const mode = specimenModeRef.current;

      pointerX += (targetX - pointerX) * 0.06;
      pointerY += (targetY - pointerY) * 0.06;

      const bookBob = reduced ? 0 : Math.sin(elapsed * 0.85) * 0.08;

      bookGroup.position.set(
        -layout.centerOffset + pointerX * 0.14,
        0.16 + bookBob + pointerY * 0.1,
        -1.8
      );
      bookGroup.scale.setScalar(layout.scale);
      bookGroup.rotation.x = 0.32 + (reduced ? 0 : Math.sin(elapsed * 0.5) * 0.045);
      bookGroup.rotation.y =
        0.44 + pointerX * 0.09 + (reduced ? 0 : Math.cos(elapsed * 0.42) * 0.06);

      // Realistic curved paper page turn arc
      const flipCycle = reduced ? 0.32 : (elapsed * 0.26) % 1;
      const tri = flipCycle < 0.65 ? flipCycle / 0.65 : (1 - flipCycle) / 0.35;
      const smoothProgress = tri * tri * (3 - 2 * tri);
      const flipAngle = THREE.MathUtils.lerp(0.14, Math.PI - 0.16, smoothProgress);
      const bendAmp = Math.sin(smoothProgress * Math.PI) * 0.28;

      const posAttr = leafGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < posAttr.count; i++) {
        const bx = leafBasePos[i * 3];
        const by = leafBasePos[i * 3 + 1];
        const u = THREE.MathUtils.clamp(bx / 1.18, 0, 1);
        const arcAngle = flipAngle + u * u * 0.32 * (flipCycle < 0.65 ? -1 : 1);
        const lift = Math.sin(u * Math.PI) * bendAmp;
        posAttr.setXYZ(i, Math.cos(arcAngle) * bx, by, Math.sin(arcAngle) * bx + lift);
      }
      posAttr.needsUpdate = true;
      leafGeo.computeVertexNormals();

      const targetTilt =
        mode === "FAIL"
          ? -0.2 + (reduced ? 0 : Math.sin(elapsed * 1.4) * 0.015)
          : reduced
          ? 0
          : Math.sin(elapsed * 1.1) * 0.02;
      currentBeamTilt = reduced
        ? targetTilt
        : THREE.MathUtils.lerp(currentBeamTilt, targetTilt, 0.07);

      if (rightPan.coreMesh) {
        rightPan.coreMesh.material = mode === "FAIL" ? matFailCore : matPassCore;
      }

      const scalesBob = reduced ? 0 : Math.cos(elapsed * 0.78) * 0.08;
      scalesGroup.position.set(
        layout.centerOffset - pointerX * 0.14,
        0.06 + scalesBob - pointerY * 0.08,
        -1.8
      );
      scalesGroup.scale.setScalar(layout.scale * 0.94);
      scalesGroup.rotation.y =
        -0.34 + pointerX * 0.1 + (reduced ? 0 : Math.sin(elapsed * 0.36) * 0.07);
      beamPivot.rotation.z = currentBeamTilt;
      leftPan.anchor.rotation.z = -currentBeamTilt;
      rightPan.anchor.rotation.z = -currentBeamTilt;

      renderer.render(scene, camera);
    };

    const stopLoop = () => {
      running = false;
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const startLoop = () => {
      if (running || document.hidden || motionQuery.matches || contextLost) {
        renderFrame(clock.getElapsedTime());
        return;
      }
      running = true;
      const tick = () => {
        if (!running || document.hidden || motionQuery.matches || contextLost) {
          stopLoop();
          return;
        }
        renderFrame(clock.getElapsedTime());
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
    };

    const onPointerMove = (e: PointerEvent) => {
      targetX = (e.clientX / Math.max(window.innerWidth, 1) - 0.5) * 2;
      targetY = -(e.clientY / Math.max(window.innerHeight, 1) - 0.5) * 2;
      if (motionQuery.matches) renderFrame(0);
    };

    const onVisibilityChange = () => {
      if (document.hidden) stopLoop();
      else startLoop();
    };

    const onMotionChange = () => {
      if (motionQuery.matches) {
        stopLoop();
        renderFrame(0);
      } else {
        startLoop();
      }
    };

    const onContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
      stopLoop();
    };

    const onContextRestored = () => {
      contextLost = false;
      startLoop();
    };

    updateSize();
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("visibilitychange", onVisibilityChange);
    motionQuery.addEventListener("change", onMotionChange);
    renderer.domElement.addEventListener("webglcontextlost", onContextLost);
    renderer.domElement.addEventListener("webglcontextrestored", onContextRestored);

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            updateSize();
            if (motionQuery.matches) renderFrame(0);
          })
        : null;
    resizeObserver?.observe(container);
    window.addEventListener("resize", updateSize, { passive: true });

    startLoop();

    return () => {
      stopLoop();
      resizeObserver?.disconnect();
      window.removeEventListener("resize", updateSize);
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      motionQuery.removeEventListener("change", onMotionChange);
      renderer.domElement.removeEventListener("webglcontextlost", onContextLost);
      renderer.domElement.removeEventListener("webglcontextrestored", onContextRestored);

      pool.geometries.forEach((g) => g.dispose());
      pool.materials.forEach((m) => m.dispose());
      pool.textures.forEach((t) => t.dispose());
      envRT.dispose();
      roomEnv.dispose();
      pmremGenerator.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [theme, centerWidthPx]);

  return (
    <div
      ref={mountRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-20 hidden opacity-95 lg:block"
    />
  );
}

export default NeobrutalistBg3D;
