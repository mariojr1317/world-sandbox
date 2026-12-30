const canvas = document.querySelector("#scene");
const ctx = canvas.getContext("2d");
const statusEl = document.querySelector("#engine-status");
const toastEl = document.querySelector("#toast");
const P = window.planck;
const ocean = window.OceanSimulation ? new window.OceanSimulation() : null;
const particleWorld = window.ParticleWorld ? new window.ParticleWorld() : null;
const softMatter = window.SoftMatterWorld ? new window.SoftMatterWorld() : null;
const atmosphere = window.AtmosphereSimulation ? new window.AtmosphereSimulation() : null;
const GRAVITY = 9.81;
let gravityScale = 1;
let earthquakeEvent = null;
let currentGroundMotion = null;
let activeMatterTool = null;
let activeParticleTool = null;
let activeGravityWellTool = false;
let gravityWells = [];
let activeSeaTool = "select";
let selectedShipMaterial = "steel";
let showStructureDebug = false;
const SHIP_MATERIALS = {
  steel: { density: 0.72, color: "#39596f", friction: 0.66 },
  wood: { density: 0.43, color: "#805b3e", friction: 0.78 },
  aluminium: { density: 0.55, color: "#748b99", friction: 0.58 },
  composite: { density: 0.49, color: "#476c70", friction: 0.52 }
};

let world = null;
let activeWorld = "city";
let landMapStyle = "city";
let cityRandomSeed = 1;
let cityRandomBuildingCount = 2;
let generatedRandomBuildingCount = 0;
let paused = false;
let speed = 1;
let lastFrame = 0;
let accumulator = 0;
let selected = null;
let entries = [];
let buildingGroups = [];
let pendingImpacts = [];
let pendingPlaneCrashes = [];
let pendingNPCImpacts = [];
let planeCrashEffects = [];
// Accident fire remains attached to the aircraft wreck and never spreads to structures.
let planeFireEffects = [];
let fireSmokeParticles = [];
let blueImpactEffects = [];
let toastTimer = 0;
let view = { x: 0, y: 5.1, scale: 34 };
let viewWidth = 0;
let viewHeight = 0;
let dpr = 1;
let pointerState = null;

const V = (x, y) => P.Vec2(x, y);
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

function toast(message) {
  toastEl.textContent = message;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2100);
}

function updateCount() {
  document.querySelector("#object-count").textContent = entries.length;
  const particleCount = document.querySelector("#particle-count");
  if (particleCount) particleCount.textContent = particleWorld ? particleWorld.particles.length : 0;
  const matterCount = document.querySelector("#matter-count");
  if (matterCount) matterCount.textContent = softMatter ? softMatter.bodies.reduce((sum, body) => sum + body.nodes.length, 0) + " / " + softMatter.bodies.reduce((sum, body) => sum + body.springs.length, 0) : "0 / 0";
}

function screenToWorld(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const px = clientX - rect.left;
  const py = clientY - rect.top;
  return {
    x: (px - viewWidth / 2) / view.scale + view.x,
    y: (viewHeight / 2 - py) / view.scale + view.y
  };
}

function worldToScreen(x, y) {
  return {
    x: viewWidth / 2 + (x - view.x) * view.scale,
    y: viewHeight / 2 - (y - view.y) * view.scale
  };
}

function addEntry(body, data) {
  const entry = Object.assign({ body, removed: false }, data);
  body.setUserData(entry);
  entries.push(entry);
  updateCount();
  return entry;
}

function makeGround(y) {
  const body = world.createBody({ position: V(0, y - 0.5) });
  body.setUserData({ kind: "ground", groundY: y });
  body.createFixture(new P.Box(100, 0.5), { friction: 0.85 });
}

function makeBuilding(x = 8.5, floors = 7, columns = 6, widthScale = 1) {
  const spacing = 0.76;
  const floorHeight = 2.8;
  const width = (columns + 1) * spacing * widthScale;
  const height = floors * floorHeight;
  const centerX = x + width * 0.5;
  const structure = softMatter.createBuildingStructure(centerX, 0, columns, floors, widthScale);
  if (!structure) {
    toast("Límite de estructuras alcanzado");
    return { label: "Edificio", parts: [], x, floors, columns, structure: null };
  }
  const body = world.createKinematicBody({ position: V(centerX, height * 0.5) });
  body.createFixture(new P.Box(width * 0.5, height * 0.5), { isSensor: true });
  const group = { label: "Edificio", parts: [], x, floors, columns, width, height, centerX, baseY: 0, floorHeight, structure, fireLevel: 0 };
  const entry = addEntry(body, {
    kind: "building",
    label: "Edificio",
    color: "#aebbc0",
    width, height,
    group,
    softBody: structure
  });
  group.parts.push(entry);
  buildingGroups.push(group);
  createBuildingPhysics(group);
  return group;
}

function createBuildingPhysics(group) {
  const structure = group.structure;
  const visual = structure && structure.visual;
  if (!visual) return;
  group.physicsFloors = [];
  group.physicsRamps = [];
  const floorHeight = group.floorHeight;
  const halfWidth = Math.max(0.65, group.width * 0.46);

  for (let level = 1; level < group.floors; level++) {
    const row = visual.foundationRows + level * 2;
    if (row >= structure.rows) continue;
    const body = world.createKinematicBody({ position: V(group.centerX, level * floorHeight) });
    body.setUserData({ kind: "buildingFloor", group, floorLevel: level });
    const fixture = body.createFixture(new P.Box(halfWidth, 0.075), {
      friction: 0.86, restitution: 0
    });
    group.physicsFloors.push({
      body, fixture, row, level, lastX: group.centerX,
      lastY: level * floorHeight, lastAngle: 0, active: true
    });
  }

  const run = Math.max(2.2, group.width - 0.42);
  const rise = floorHeight - 0.18;
  const length = Math.hypot(run, rise);
  for (let level = 0; level < group.floors - 1; level++) {
    const direction = level % 2 === 0 ? 1 : -1;
    const lowerX = direction > 0 ? group.x + 0.22 : group.x + group.width - 0.22;
    const upperX = direction > 0 ? group.x + group.width - 0.22 : group.x + 0.22;
    const lowerY = level * floorHeight + 0.12;
    const upperY = (level + 1) * floorHeight - 0.06;
    const centerX = (lowerX + upperX) * 0.5;
    const centerY = (lowerY + upperY) * 0.5;
    const angle = Math.atan2(upperY - lowerY, upperX - lowerX);
    const body = world.createKinematicBody({ position: V(centerX, centerY), angle });
    body.setUserData({ kind: "buildingStair", group, fromFloor: level, toFloor: level + 1 });
    const fixture = body.createFixture(new P.Box(length * 0.5, 0.105), {
      friction: 0.92, restitution: 0
    });
    group.physicsRamps.push({
      body, fixture, level, direction, lowerX, upperX, lowerY, upperY,
      lastX: centerX, lastY: centerY, lastAngle: angle, active: true
    });
  }
}

function syncBuildingPhysics(dt = 1 / 60) {
  for (const group of buildingGroups) {
    const structure = group.structure;
    if (!structure || structure.removed) {
      for (const part of [...(group.physicsFloors || []), ...(group.physicsRamps || [])]) {
        if (part.active) {
          part.fixture.setSensor(true);
          part.active = false;
        }
      }
      continue;
    }
    const visual = structure.visual;
    const grid = structure.grid;
    const leftCol = 0, rightCol = structure.cols - 1;

    for (const part of group.physicsFloors || []) {
      const left = grid[part.row] && grid[part.row][leftCol];
      const right = grid[part.row] && grid[part.row][rightCol];
      if (!left || !right) {
        part.fixture.setSensor(true);
        part.active = false;
        continue;
      }
      const x = (left.x + right.x) * 0.5;
      const y = (left.y + right.y) * 0.5;
      const angle = Math.atan2(right.y - left.y, right.x - left.x);
      part.body.setLinearVelocity(V((x - part.lastX) / dt, (y - part.lastY) / dt));
      part.body.setAngularVelocity((angle - part.lastAngle) / dt);
      part.body.setTransform(V(x, y), angle);
      part.lastX = x; part.lastY = y; part.lastAngle = angle;
      const intact = buildingFloorIntact(group, part.level);
      part.fixture.setSensor(!intact);
      part.active = intact;
    }

    for (const part of group.physicsRamps || []) {
      const lowRow = visual.foundationRows + part.level * 2;
      const highRow = visual.foundationRows + (part.level + 1) * 2;
      const lowCol = part.direction > 0 ? leftCol : rightCol;
      const highCol = part.direction > 0 ? rightCol : leftCol;
      const lower = grid[lowRow] && grid[lowRow][lowCol];
      const upper = grid[highRow] && grid[highRow][highCol];
      if (!lower || !upper) {
        part.fixture.setSensor(true);
        part.active = false;
        continue;
      }
      const x = (lower.x + upper.x) * 0.5;
      const y = (lower.y + upper.y) * 0.5;
      part.lowerX = lower.x; part.lowerY = lower.y;
      part.upperX = upper.x; part.upperY = upper.y;
      const angle = Math.atan2(upper.y - lower.y, upper.x - lower.x);
      part.body.setLinearVelocity(V((x - part.lastX) / dt, (y - part.lastY) / dt));
      part.body.setAngularVelocity((angle - part.lastAngle) / dt);
      part.body.setTransform(V(x, y), angle);
      part.lastX = x; part.lastY = y; part.lastAngle = angle;
      const intact = buildingFloorIntact(group, part.level + 1);
      part.fixture.setSensor(!intact);
      part.active = intact;
    }
  }
}

function makePlane(x = -10, y = 7.5) {
  const body = world.createDynamicBody({ position: V(x, y), linearDamping: 0.08, angularDamping: 0.16 });
  body.createFixture(new P.Box(2.0, 0.19), { density: 0.48, friction: 0.42, restitution: 0.08 });
  body.createFixture({ shape: new P.Box(0.62, 0.065, V(0.05, 0.17)), density: 0.18, friction: 0.4 });
  return addEntry(body, { kind: "plane", label: "Avión", color: "#e7edf0", width: 4.3, height: 0.82 });
}

function makeShip(x = 0, y = 2.3) {
  const material = SHIP_MATERIALS[selectedShipMaterial] || SHIP_MATERIALS.steel;
  const width = 5.46, height = 2.1;
  const structure = softMatter.createShipStructure(x, y - height * 0.5 - 1.4, selectedShipMaterial);
  if (!structure) {
    toast("Límite de estructuras alcanzado");
    return null;
  }
  const body = world.createKinematicBody({ position: V(x, y) });
  body.createFixture(new P.Box(width * 0.5, height * 0.5), { isSensor: true });
  const entry = addEntry(body, {
    kind: "ship", label: "Barco", color: material.color, material: selectedShipMaterial,
    width, height, softBody: structure,
    compartments: [-1.5, -0.5, 0.5, 1.5].map((localX, index) => ({ index, x: localX, water: 0, leak: 0, hole: false }))
  });
  structure.visual.entry = entry;
  if (ocean) ocean.registerShip(entry);
  return entry;
}

function makeCrate(x = 0, y = 9) {
  const body = world.createDynamicBody({ position: V(x, y), angularDamping: 0.08 });
  body.createFixture(new P.Box(0.65, 0.65), { density: 1.2, friction: 0.55, restitution: 0.08 });
  return addEntry(body, { kind: "crate", label: "Caja física", color: "#c88c4b", width: 1.3, height: 1.3 });
}

function makeNPC(x = 1, y = 0.86) {
  const body = world.createDynamicBody({
    position: V(x, y),
    fixedRotation: false,
    linearDamping: 0.12,
    angularDamping: 0.35,
    allowSleep: false
  });
  body.createFixture(new P.Box(0.18, 0.54, V(0, -0.02)), {
    density: 0.78, friction: 0.82, restitution: 0.02
  });
  body.createFixture(new P.Circle(V(0, -0.68), 0.18), {
    density: 0.52, friction: 0.48, restitution: 0.01
  });
  body.createFixture(new P.Circle(V(0, 0.68), 0.18), {
    density: 0.32, friction: 0.55, restitution: 0.02
  });
  const direction = Math.random() < 0.5 ? -1 : 1;
  const names = ["Lucía", "Mateo", "Nora", "Daniel", "Valeria", "Leo", "Sofía", "Alex", "Camila", "Samuel", "Mía", "Tomás"];
  const usedNames = new Set(entries.filter(item => item.kind === "npc").map(item => item.name));
  const availableNames = names.filter(candidate => !usedNames.has(candidate));
  const name = availableNames.length
    ? availableNames[Math.floor(Math.random() * availableNames.length)]
    : "Vecino " + (entries.filter(item => item.kind === "npc").length + 1);
  const personality = ["sociable", "prudente", "curioso"][Math.floor(Math.random() * 3)];
  return addEntry(body, {
    kind: "npc", label: "Persona · " + name, name, personality,
    color: "#e6b77d", width: 0.46, height: 1.72,
    walkDirection: direction, walkTimer: 1 + Math.random() * 3,
    aiState: "wandering", thought: "Explorando", thinkTimer: 1 + Math.random() * 2,
    targetBuilding: null, insideBuilding: null, floorLevel: 0, targetFloor: 0,
    health: 100, dead: false, airborne: false, fallPeakY: y,
    maxDownwardSpeed: 0, smokeExposure: 0,
    mood: "tranquilo", stress: 0,
    needs: {
      social: Math.random() * 0.55,
      curiosity: personality === "curioso" ? 0.82 : 0.35 + Math.random() * 0.35,
      rest: Math.random() * 0.25
    },
    memory: [], beliefs: Object.create(null),
    perceptionTimer: Math.random() * 0.6,
    conversationCooldown: 1 + Math.random() * 4,
    speech: "", speechTimer: 0,
    quakeEventRef: null, quakeBroadcastEventRef: null,
    quakeResponse: null, safeTargetX: null, covering: false,
    avoidBuilding: null, knownHazard: null, currentPlan: null
  });
}

function assignNPCToHome(npc, home) {
  if (!npc || !home || !home.structure || !home.structure.visual) return false;
  const doorway = home.structure.visual.doorway;
  home.isHome = true;
  home.residentName = npc.name;
  home.label = "Casa de " + npc.name;
  for (const part of home.parts || []) part.label = home.label;
  npc.home = home;
  npc.homeLabel = home.label;
  npc.insideBuilding = home;
  npc.floorLevel = 0;
  npc.aiState = "inside";
  npc.thought = "Está en casa";
  npc.thinkTimer = 4 + Math.random() * 5;
  if (doorway) npc.body.setTransform(V(doorway.x, 0.86), npc.body.getAngle());
  return true;
}

function makeHomeResident(home) {
  if (!home || !home.structure || !home.structure.visual) return null;
  const doorway = home.structure.visual.doorway;
  const npc = makeNPC(doorway ? doorway.x : home.centerX, 0.86);
  assignNPCToHome(npc, home);
  return npc;
}

function buildCity() {
  makeGround(0);
  makeBuilding(7.2, 7, 6);
  makeBuilding(15.1, 4, 5);
  makeCrate(-3.5, 4.5);

  const homes = [
    makeBuilding(-15.0, 1, 3, 0.9),
    makeBuilding(-10.3, 1, 3, 0.9),
    makeBuilding(-5.6, 1, 3, 0.9)
  ];
  for (const home of homes) makeHomeResident(home);
  if (landMapStyle === "city") {
    generatedRandomBuildingCount = addRandomCityBuildings(cityRandomBuildingCount);
  } else {
    generatedRandomBuildingCount = 0;
  }
  if (particleWorld) particleWorld.seedSoil(-7.5, 0, 92, "sand");
  if (softMatter) softMatter.createSoilPatch(-11.2, 0.38, 7, 3);
}

function addRandomCityBuildings(count = 8) {
  let seed = cityRandomSeed >>> 0;
  let created = 0;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < count; i++) {
    const floors = 2 + Math.floor(random() * 3);
    const columns = 3 + Math.floor(random() * 2);
    const group = makeBuilding(-25 + i * 6.3 + random() * 1.8, floors, columns);
    if (group && group.structure) created++;
  }
  cityRandomSeed = seed;
  return created;
}

function buildOcean() {
  makeGround(-8);
  makeShip(-2.3, 1.5);
  makeShip(7.2, 2.1);
  makeNPC(-1.1, 2.9);
  if (particleWorld) {
    const halfSpan = Math.max(12, viewWidth / view.scale / 2);
    particleWorld.seedOcean(view.x - halfSpan, view.x + halfSpan, ocean ? ocean.seaLevel : 0, -8, x => ocean ? ocean.surfaceAt(x) : 0);
  }

}

function clearWorld() {
  if (world) {
    let body = world.getBodyList();
    while (body) {
      const next = body.getNext();
      world.destroyBody(body);
      body = next;
    }
  }
  entries = [];
  if (particleWorld) particleWorld.clear();
  if (softMatter) softMatter.clear();
  buildingGroups = [];
  pendingImpacts = [];
  pendingPlaneCrashes = [];
  pendingNPCImpacts = [];
  planeCrashEffects = [];
  planeFireEffects = [];
  gravityWells = [];
  fireSmokeParticles = [];
  selected = null;
  showSelection(null);
  updateCount();
}

function switchWorld(type) {
  activeWorld = type;
  activeParticleTool = null;
  activeMatterTool = null;
  activeGravityWellTool = false;
  document.querySelector("#antimatter-well-tool")?.classList.remove("active");
  document.querySelectorAll("[data-matter-tool]").forEach(button => button.classList.remove("active"));
  particleWorld?.setEmitter(null);
  document.querySelectorAll("[data-particle-tool]").forEach(button => button.classList.remove("active"));
  clearWorld();
  world = new P.World({ gravity: V(0, -GRAVITY * gravityScale) });
  world.on("begin-contact", contact => {
    const bodyA = contact.getFixtureA().getBody();
    const bodyB = contact.getFixtureB().getBody();
    const a = bodyA.getUserData();
    const b = bodyB.getUserData();

    const npc = a && a.kind === "npc" ? a : b && b.kind === "npc" ? b : null;
    const support = [a, b].find(item =>
      item && (item.kind === "ground" || item.kind === "buildingFloor" || item.kind === "buildingStair")
    );
    if (npc && support && !npc.dead && !npc.removed) {
      const velocity = npc.body.getLinearVelocity();
      const position = npc.body.getPosition();
      pendingNPCImpacts.push({
        entry: npc,
        impactSpeed: Math.max(0, -velocity.y),
        peakY: Math.max(npc.fallPeakY || position.y, position.y),
        impactY: position.y
      });
    }

    if (a && b && a.kind === "crate" && (b.kind === "building" || b.kind === "ship")) {
      const manifold = contact.getWorldManifold ? contact.getWorldManifold() : null;
      pendingImpacts.push({ group: b.group || b, hit: b, impactor: a, point: manifold && manifold.points && manifold.points[0] });
    }
    if (b && a && b.kind === "crate" && (a.kind === "building" || a.kind === "ship")) {
      const manifold = contact.getWorldManifold ? contact.getWorldManifold() : null;
      pendingImpacts.push({ group: a.group || a, hit: a, impactor: b, point: manifold && manifold.points && manifold.points[0] });
    }

    const aircraft = [a, b].filter(entry => entry && entry.kind === "plane" && !entry.crashed);
    if (aircraft.length) {
      const manifold = contact.getWorldManifold ? contact.getWorldManifold() : null;
      const point = manifold && manifold.points && manifold.points[0];
      for (const plane of aircraft) pendingPlaneCrashes.push({ entry: plane, point });
    }
  });
  if (ocean) {
    ocean.time = 0;
    ocean.wakes = [];
    ocean.bubbles = [];
    ocean.vortices = [];
    ocean.spray = [];
    ocean.silt = [];
    ocean.tsunamis = [];
  }
  earthquakeEvent = null;
  currentGroundMotion = null;
  document.querySelector("#ocean-controls").hidden = type !== "ocean";
  if (type === "city") {
    buildCity();
    document.querySelector("#scene-name").textContent = "CIUDAD / ESCENARIO 01";
    toast("Escenario de ciudad 2D cargado");
  } else {
    buildOcean();
    document.querySelector("#scene-name").textContent = "MAR / ESCENARIO 01";
    activeSeaTool = "select";
    document.querySelectorAll("[data-sea-tool]").forEach(button => button.classList.toggle("active
