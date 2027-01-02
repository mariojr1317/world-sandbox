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
let simulationVisualTime = 0;
// Un día completo dura 1.200 segundos simulados (20 minutos a x1).
// Cada hora del reloj equivale a 50 segundos de simulación.
let worldClock = 7 * 50;
const WORLD_DAY_SECONDS = 1200;
const WORLD_HOUR_SECONDS = WORLD_DAY_SECONDS / 24;
let lastFrame = 0;
let accumulator = 0;
let selected = null;
let entries = [];
let buildingGroups = [];
let npcJobAssignmentTimer = 0;
let npcPartnerSearchTimer = 12;
let npcMinorRelationshipTimer = 9;
let npcArrivalTimer = 16;
let citySchool = null;
let policeStation = null;
let fireStation = null;
let schoolIsOpen = false;
let schoolScheduleTimer = 18;
const usedNPCNames = new Set();
let cemeterySite = null;
let cemeteryGraves = [];
let pendingImpacts = [];
let pendingPlaneCrashes = [];
let pendingNPCImpacts = [];
let planeCrashEffects = [];
// Accident fire remains attached to the aircraft wreck and never spreads to structures.
let planeFireEffects = [];
let fireSmokeParticles = [];
let fireEmberParticles = []; // Brasas decorativas: no colisionan ni alteran materiales.
let blueImpactEffects = [];
let toastTimer = 0;
let view = { x: 0, y: 5.1, scale: 34 };
// Flechas mantenidas para desplazar la cámara de forma continua.
const cameraKeys = new Set();
let viewWidth = 0;
let viewHeight = 0;
let dpr = 1;
let pointerState = null;
const touchPoints = new Map();
let typedCodeBuffer = "";
let cameraEventTracking = false;
let trackedCameraSession = null;

function getWorldHour() {
  return (worldClock / WORLD_HOUR_SECONDS) % 24;
}
function isWorldNight() {
  const hour = getWorldHour();
  return hour >= 20 || hour < 6;
}
function getWorldTimeLabel() {
  const hour = Math.floor(getWorldHour());
  const minute = Math.floor((getWorldClockMinuteFraction()) * 60);
  return String(hour).padStart(2, "0") + ":" + String(minute).padStart(2, "0");
}
function getWorldClockMinuteFraction() {
  return (worldClock / WORLD_HOUR_SECONDS) % 1;
}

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
  if (structure && floors > 1 && structure.visual && structure.visual.doorway) {
    // La primera rampa sube desde la izquierda hacia la derecha.
    // Desplaza la puerta al extremo derecho para que su hueco no coincida
    // con la hitbox diagonal de la escalera en la planta baja.
    structure.visual.doorway.x = x + width - 1.0;
  }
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

const NPC_COLLISION_CATEGORY = 0x0002;
const BUILDING_INTERIOR_CATEGORY = 0x0004;
const NPC_OUTSIDE_MASK = 0xFFF9; // Ignora NPC y plataformas interiores.
const NPC_INSIDE_MASK = 0xFFFD;  // Ignora NPC, pero conserva pisos y escaleras.

function makeServiceBuilding(x, floors, columns, serviceType, label) {
  const group = makeBuilding(x, floors, columns);
  if (!group || !group.structure) return null;
  group.serviceType = serviceType;
  group.serviceLabel = label;
  group.label = label;
  group.employees = group.employees || [];
  for (const part of group.parts || []) part.label = label;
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

  // Suelos físicos reales. Su posición sigue las filas de nodos del edificio.
  for (let level = 1; level < group.floors; level++) {
    const row = visual.foundationRows + level * 2;
    if (row >= structure.rows) continue;
    const body = world.createKinematicBody({ position: V(group.centerX, level * floorHeight) });
    body.setUserData({ kind: "buildingFloor", group, floorLevel: level });
    const fixture = body.createFixture(new P.Box(halfWidth, 0.075), {
      friction: 0.86, restitution: 0,
      filterCategoryBits: BUILDING_INTERIOR_CATEGORY,
      filterMaskBits: 0xFFFF
    });
    group.physicsFloors.push({
      body, fixture, row, level, lastX: group.centerX,
      lastY: level * floorHeight, lastAngle: 0, active: true
    });
  }

  // Rampas transitables entre plantas. La alternancia crea un recorrido en zigzag.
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
      friction: 0.92, restitution: 0,
      filterCategoryBits: BUILDING_INTERIOR_CATEGORY,
      filterMaskBits: 0xFFFF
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
  return addEntry(body, { kind: "plane", label: "Avión", color: "#e7edf0", width: 4.3, height: 0.82 });}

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

function createNPCCharacterFixtures(body, scale) {
  // Categoría exclusiva para NPC. Su máscara excluye esa misma categoría,
  // por lo que las personas no colisionan entre sí, pero sí con el escenario
  // y con los demás objetos físicos.
  const npcCollisionFilter = {
    filterCategoryBits: NPC_COLLISION_CATEGORY,
    filterMaskBits: NPC_OUTSIDE_MASK
  };
  return [
    body.createFixture(new P.Box(0.18 * scale, 0.54 * scale,
      V(0, -0.02 * scale)), {
      density: 0.78, friction: 0.82, restitution: 0.02,
      ...npcCollisionFilter
    }),
    body.createFixture(new P.Circle(V(0, -0.68 * scale), 0.18 * scale), {
      density: 0.52, friction: 0.48, restitution: 0.01,
      ...npcCollisionFilter
    }),
    body.createFixture(new P.Circle(V(0, 0.68 * scale), 0.18 * scale), {
      density: 0.32, friction: 0.55, restitution: 0.02,
      ...npcCollisionFilter
    })
  ];
}

function setNPCCharacterScale(entry, nextScale) {
  if (!entry || !entry.body || !entry.body.isDynamic()) return;
  const currentScale = entry.characterScale || 1;
  nextScale = clamp(nextScale, 0.55, 1);
  if (Math.abs(nextScale - currentScale) < 0.008) return;

  const body = entry.body;
  const position = body.getPosition();
  const velocity = body.getLinearVelocity();
  const angle = body.getAngle();
  for (const fixture of entry.characterFixtures || []) body.destroyFixture(fixture);
  entry.characterFixtures = createNPCCharacterFixtures(body, nextScale);

  // El origen del cuerpo queda a la altura de los pies al crecer.
  body.setTransform(V(position.x, position.y + (nextScale - currentScale) * 0.86), angle);
  body.setLinearVelocity(velocity);
  body.setAwake(true);
  entry.characterScale = nextScale;
  entry.width = 0.46 * nextScale;
  entry.height = 1.72 * nextScale;
}

function makeNPC(x = 1, y = 0.86, options = {}) {
  // Escala aproximada en metros; los nuevos miembros familiares son más pequeños.
  const characterScale = clamp(Number(options.scale) || 1, 0.55, 1.1);
  const body = world.createDynamicBody({
    position: V(x, y),
    fixedRotation: false,
    linearDamping: 0.12,
    angularDamping: 0.35,
    // Los NPC mantienen activa su IA y no quedan dormidos por el solver.
    allowSleep: false
  });
  // Un cuerpo dinámico con fixtures que pueden crecer durante la vida del NPC.
  const characterFixtures = createNPCCharacterFixtures(body, characterScale);
  const direction = Math.random() < 0.5 ? -1 : 1;
  const gender = options.gender === "masculino" || options.gender === "femenino"
    ? options.gender
    : (Math.random() < 0.5 ? "masculino" : "femenino");
  // Banco persistente de nombres para los NPC: 64 femeninos y 64 masculinos.
  // Los nombres utilizados permanecen reservados incluso si su NPC fallece,
  // y el generador añade un número si algún día se agota una lista.
  const femaleNames = [
    "Lucía", "Nora", "Valeria", "Sofía", "Camila", "Mía", "Elena", "Ana",
    "Isabella", "Daniela", "Victoria", "Mariana", "Paula", "Julia", "Emma", "Olivia",
    "Carolina", "Renata", "Andrea", "Claudia", "Adriana", "Regina", "Alma", "Clara",
    "Antonella", "Jimena", "Alexa", "Manuela", "Laura", "Gabriela", "Fernanda", "Natalia",
    "Sara", "Abril", "Aitana", "Alicia", "Amanda", "Ariadna", "Beatriz", "Bianca",
    "Brenda", "Celeste", "Cristina", "Diana", "Elisa", "Emilia", "Estrella", "Fabiola",
    "Gloria", "Irene", "Julieta", "Karla", "Lorena", "Luisa", "Marcela", "Miranda",
    "Noelia", "Patricia", "Raquel", "Rebeca", "Rocío", "Teresa", "Verónica", "Ximena"
  ];
  const maleNames = [
    "Mateo", "Daniel", "Leo", "Samuel", "Tomás", "Andrés", "Diego", "Gabriel",
    "Santiago", "Sebastián", "Nicolás", "Alejandro", "Emiliano", "Lucas", "Martín", "David",
    "Thiago", "Adrián", "Pablo", "Marcos", "Bruno", "Joaquín", "Gael", "Ian",
    "Benjamín", "Felipe", "Fernando", "Hugo", "Iván", "Javier", "José", "Juan",
    "Julián", "Lautaro", "Lorenzo", "Manuel", "Miguel", "Óscar", "Rafael", "Ricardo",
    "Rodrigo", "Rubén", "Salvador", "Simón", "Valentín", "Vicente", "Xavier", "Aarón",
    "Abel", "Alberto", "Ángel", "Antonio", "Arturo", "César", "Damián", "Eduardo",
    "Esteban", "Fabián", "Francisco", "Guillermo", "Héctor", "Ismael", "Jaime", "Luis"
  ];
  const names = gender === "femenino" ? femaleNames : maleNames;
  // Los nombres se reservan por familia, no para toda la ciudad.
  // Así, dos familias distintas pueden tener personas con el mismo nombre,
  // pero los miembros de un mismo hogar evitan repetirlo.
  const familyMembers = options.familyHome
    ? [...(options.familyHome.familyMembers || []), ...(options.familyHome.residents || [])]
    : [];
  const usedNames = new Set(familyMembers
    .filter(member => member && member.kind === "npc")
    .map(member => member.name));
  const availableNames = names.filter(candidate => !usedNames.has(candidate));
  const name = availableNames.length
    ? availableNames[Math.floor(Math.random() * availableNames.length)]
    : (gender === "femenino" ? "Vecina " : "Vecino ") +
      (familyMembers.length + 1);
  const personality = ["sociable", "prudente", "curioso"][Math.floor(Math.random() * 3)];
  return addEntry(body, {
    kind: "npc", label: "Persona · " + name, name, gender, personality,
    color: "#e6b77d", width: 0.46 * characterScale, height: 1.72 * characterScale,
    characterScale, characterFixtures,
    ageYears: options.isChild ? 0 : 20 + Math.floor(Math.random() * 25),
    isChild: !!options.isChild,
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
    socialTarget: null, relationship: null, relationshipCooldown: 0,
    minorPartner: null, minorRelationship: null,
    youthRelationships: [],
    jobApplication: null,
    griefTimer: 0, grievingFor: null, goalHistory: [],
    decisionTimer: 0, lastGoal: "explorar",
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
  // Registrar al residente para que los siguientes miembros de esta familia
  // puedan reutilizar nombres de otras familias, pero no duplicarlos aquí.
  home.familyMembers = home.familyMembers || [];
  if (!home.familyMembers.includes(npc)) home.familyMembers.push(npc);
  home.residents = home.residents || [];
  if (!home.residents.includes(npc)) home.residents.push(npc);
  home.residentName = npc.name;
  home.label = "Casa de " + npc.name;
  for (const part of home.parts || []) part.label = home.label;
  home.residents = home.residents || [];
  const residentIndex = Math.max(0, home.residents.indexOf(npc) >= 0
    ? home.residents.indexOf(npc) : home.residents.length);
  if (!home.residents.includes(npc)) home.residents.push(npc);
  npc.home = home;
  npc.homeLabel = home.label;
  npc.insideBuilding = home;
  npc.floorLevel = 0;
  npc.aiState = "inside";
  npc.thought = "Está en casa";
  npc.thinkTimer = 4 + Math.random() * 5;
  if (doorway) {
    const inward = Math.sign(home.centerX - doorway.x) || (residentIndex % 2 === 0 ? -1 : 1);
    npc.body.setTransform(V(doorway.x + inward * 0.76, 0.86), npc.body.getAngle());
  }
  return true;
}

function makeHomeResident(home, gender = null) {
  if (!home || !home.structure || !home.structure.visual) return null;
  const doorway = home.structure.visual.doorway;
  const npc = makeNPC(doorway ? doorway.x : home.centerX, 0.86, { gender });
  assignNPCToHome(npc, home);
  return npc;
}

function makeNPCFamily(parentA, parentB, home) {
  if (!parentA || !parentB || !home || !home.structure || parentA === parentB ||
      !parentA.gender || !parentB.gender || parentA.gender === parentB.gender) return false;
  const doorway = home.structure.visual && home.structure.visual.doorway;
  if (!doorway) return false;

  home.familyParents = [parentA, parentB];
  home.familyMembers = [parentA, parentB];
  home.residents = [parentA, parentB];
  home.familyBirthTimer = Infinity;
  home.familyNextAttempt = 16 + Math.random() * 12;
  home.familyLimit = 4;
  home.familyMode = "couple";
  home.isHome = true;
  const initialRelationship = {
    bond: 0.78, tension: 0.02, disagreements: 0,
    duration: 0, conflictTimer: 36 + Math.random() * 16
  };
  parentA.relationship = parentB.relationship = initialRelationship;
  home.residentName = parentA.name + " y " + parentB.name;
  home.label = "Casa de " + home.residentName;
  for (const part of home.parts || []) part.label = home.label;

  const inward = Math.sign(home.centerX - doorway.x);
  const familyPositions = inward
    ? [doorway.x + inward * 0.62, doorway.x + inward * 0.98]
    : [doorway.x - 0.72, doorway.x + 0.72];
  [parentA, parentB].forEach((parent, index) => {
    parent.partner = index === 0 ? parentB : parentA;
    parent.home = home;
    parent.homeLabel = home.label;
    parent.insideBuilding = home;
    parent.floorLevel = 0;
    parent.aiState = "inside";
    parent.thought = "Está con su familia";
    parent.body.setTransform(V(familyPositions[index], 0.86),
      parent.body.getAngle());
    parent.body.setLinearVelocity(V(0, 0));
  });
  return true;
}


function createResidentialHome(familySize = 2) {
  const floors = familySize >= 3 ? 2 : 1;
  const columns = 3;
  const widthScale = 0.9;
  const width = (columns + 1) * 0.76 * widthScale;
  const gap = 1.35;
  const existingHomes = buildingGroups.filter(group => group && group.isHome &&
    group.structure && !group.structure.removed);
  const leftMostHome = existingHomes.length
    ? Math.min(...existingHomes.map(home => home.x))
    : -15;
  let x = leftMostHome - width - gap;
  // Las nuevas casas continúan la hilera residencial y nunca se superponen
  // con edificios, otras viviendas ni sus márgenes visuales.
  for (let attempt = 0; attempt < 60; attempt++) {
    const overlaps = buildingGroups.some(group => group && group.structure &&
      !group.structure.removed &&
      x < group.x + group.width + 1.0 &&
      x + width + 1.0 > group.x);
    if (!overlaps) break;
    x -= width + gap;
  }
  const home = makeBuilding(x, floors, columns, widthScale);
  if (!home || !home.structure) return null;
  home.isHome = true;
  home.homeStyle = "suburban";
  home.label = "Vivienda disponible";
  home.residents = [];
  home.familyMembers = [];
  home.familyLimit = 4;
  for (const part of home.parts || []) part.label = home.label;
  toast("Se construyó una vivienda nueva en el barrio");
  return home;
}

function formAdultNPCPartnership(personA, personB) {
  if (!personA || !personB || personA === personB ||
      personA.dead || personB.dead || personA.removed || personB.removed ||
      personA.isChild || personB.isChild ||
      (personA.ageYears || 0) < 18 || (personB.ageYears || 0) < 18 ||
      !personA.gender || !personB.gender || personA.gender === personB.gender ||
      personA.partner || personB.partner) return false;

  const previousHomes = [personA.home, personB.home].filter(Boolean);
  let home = previousHomes.find(candidate =>
    candidate.isHome && candidate.structure && !candidate.structure.removed &&
    (candidate.residents || []).includes(personA)
  ) || previousHomes.find(candidate =>
    candidate.isHome && candidate.structure && !candidate.structure.removed &&
    (candidate.residents || []).includes(personB)
  );

  if (!home) {
    home = buildingGroups.find(candidate =>
      candidate && candidate.isHome && candidate.structure &&
      !candidate.structure.removed && candidate.fireLevel <= 0.015 &&
      !(candidate.residents || []).some(resident =>
        resident && !resident.dead && !resident.removed
      )
    );
  }
  if (!home) home = createResidentialHome(2);
  if (!home) {
    toast("No se pudo encontrar espacio para una vivienda nueva");
    return false;
  }

  for (const oldHome of previousHomes) {
    if (oldHome === home) continue;
    oldHome.residents = (oldHome.residents || []).filter(resident =>
      resident !== personA && resident !== personB
    );
    oldHome.familyMembers = (oldHome.familyMembers || []).filter(member =>
      member !== personA && member !== personB
    );
    if (oldHome.familyParents &&
        oldHome.familyParents.some(parent => parent === personA || parent === personB)) {
      oldHome.familyParents = null;
      oldHome.familyBirthTimer = Infinity;
    }
    if (!(oldHome.residents || []).some(resident => resident && !resident.dead && !resident.removed)) {
      oldHome.residentName = "";
      oldHome.label = "Vivienda disponible";
      for (const part of oldHome.parts || []) part.label = oldHome.label;
    }
  }

  const existingChildren = (home.familyMembers || []).filter(member =>
    member && member.isChild && !member.dead && !member.removed &&
    member !== personA && member !== personB
  );
  home.isHome = true;
  home.residents = [personA, personB];
  home.familyParents = [personA, personB];
  home.familyMembers = [personA, personB, ...existingChildren];
  home.familyLimit = 4;
  home.familyMode = "couple";
  home.familyBirthTimer = Infinity;
  home.familyNextAttempt = 18 + Math.random() * 18;
  home.residentName = personA.name + " y " + personB.name;
  home.label = "Casa de " + home.residentName;
  for (const part of home.parts || []) part.label = home.label;

  const relationship = {
    bond: 0.68,
    tension: 0.04,
    disagreements: 0,
    duration: 0,
    conflictTimer: 34 + Math.random() * 25
  };
  for (const person of [personA, personB]) {
    person.partner = person === personA ? personB : personA;
    person.relationship = relationship;
    person.relationshipCooldown = 0;
    person.griefTimer = 0;
    person.grievingFor = null;
    person.home = home;
    person.homeLabel = home.label;
    person.partnerCandidate = null;
    person.partnerMeetTimer = 0;
    person.targetBuilding = home;
    person.currentPlan = { type: "move-in-together", group: home, partner: null };
    person.aiState = "approach";
    person.thinkTimer = 2;
    person.thought = "Se muda con " + person.partner.name;
  }
  toast(personA.name + " y " + personB.name + " se mudan juntos");
  return true;
}

function areNPCsPhysicallyTogether(personA, personB, maxDistance = 2.8) {
  if (!personA || !personB || !personA.body || !personB.body ||
      personA.drivingVehicle || personB.drivingVehicle ||
      personA.insideBuilding !== personB.insideBuilding) return false;
  const a = personA.body.getPosition();
  const b = personB.body.getPosition();
  return Math.hypot(a.x - b.x, a.y - b.y) <= maxDistance;
}

function beginNPCAffectionSession(personA, personB, kind = "family", homeOverride = null, allowTravel = false) {
  // Los encuentros privados de parejas adultas se reservan para la noche.
  if (!isWorldNight()) return false;
  if (!personA || !personB || personA === personB ||
      personA.dead || personB.dead || personA.removed || personB.removed ||
      personA.isChild || personB.isChild ||
      (personA.ageYears || 0) < 18 || (personB.ageYears || 0) < 18 ||
      !personA.gender || !personB.gender || personA.gender === personB.gender ||
      personA.affectionSession || personB.affectionSession ||
      (personA.affectionCooldown || 0) > 0 || (personB.affectionCooldown || 0) > 0 ||
      personA.aiState === "evacuating" || personB.aiState === "evacuating" ||
      personA.aiState === "flee" || personB.aiState === "flee" ||
      (!allowTravel && !areNPCsPhysicallyTogether(personA, personB, kind === "family" ? 3.6 : 2.8))) return false;

  let home = homeOverride;
  if (kind === "family") {
    if (personA.partner !== personB || personB.partner !== personA) return false;
    if (!home || !home.structure || home.structure.removed ||
        home.fireLevel > 0.015 ||
        personA.insideBuilding !== home || personB.insideBuilding !== home) return false;
  } else {
    // Para una aventura se elige otra vivienda vacía, evitando que el encuentro
    // tenga que ocurrir en la casa que comparten con sus parejas habituales.
    const midpoint = (personA.body.getPosition().x + personB.body.getPosition().x) * 0.5;
    const availableHomes = buildingGroups.filter(candidate =>
      candidate && candidate !== personA.home && candidate !== personB.home &&
      candidate.isHome && candidate.structure && !candidate.structure.removed &&
      candidate.fireLevel <= 0.015 &&
      !(candidate.residents || []).some(resident =>
        resident && !resident.dead && !resident.removed
      ) &&
      !candidate.familyParents
    );
    availableHomes.sort((a, b) =>
      Math.abs(a.centerX - midpoint) - Math.abs(b.centerX - midpoint));
    home = availableHomes[0] || createResidentialHome(2);
    if (!home || !home.structure || home.structure.removed) return false;
    home.privateMeetingForAffair = true;
  }

  if (!home || !home.structure || home.structure.removed ||
      !home.structure.visual || !home.structure.visual.doorway) return false;

  const session = {
    active: true,
    kind,
    home,
    personA,
    personB,
    duration: 9 + Math.random() * 4,
    elapsed: 0,
    maxElapsed: allowTravel ? 240 : 75,
    stillTimer: 0,
    heartTime: 0
  };
  personA.affectionSession = personB.affectionSession = session;

  for (const person of [personA, personB]) {
    person.targetBuilding = home;
    person.currentPlan = { type: "private-meeting", group: home, partner: null };
    person.thinkTimer = 1.2;
    if (person.insideBuilding && person.insideBuilding !== home) {
      person.exitDirection = person.body.getPosition().x >= person.insideBuilding.centerX ? 1 : -1;
      person.aiState = "leaving";
    } else if (!person.insideBuilding) {
      person.aiState = "approach";
    } else {
      person.aiState = "bonding";
    }
  }
  return true;
}

function triggerRandomNPCAdventure() {
  if (activeWorld !== "city" || !world) {
    toast("Serius · cambia primero al mundo de ciudad");
    return false;
  }
  if (!isWorldNight()) {
    toast("Serius · usa night primero para iniciar una aventura");
    return false;
  }

  // Puede escoger NPC de cualquier punto de la ciudad: ambos viajarán
  // al mismo hogar disponible antes de que el encuentro pueda completarse.
  const eligible = entries.filter(person =>
    person && person.kind === "npc" &&
    !person.dead && !person.removed && !person.isChild &&
    (person.ageYears || 0) >= 18 &&
    !person.temporaryVisitor &&
    person.gender &&
    !person.affectionSession &&
    (person.affectionCooldown || 0) <= 0 &&
    (person.griefTimer || 0) <= 0 &&
    person.aiState !== "evacuating" &&
    person.aiState !== "flee" &&
    !person.drivingVehicle &&
    person.body
  );

  const pairs = [];
  for (let i = 0; i < eligible.length; i++) {
    for (let j = i + 1; j < eligible.length; j++) {
      const personA = eligible[i];
      const personB = eligible[j];
      if (personA.gender === personB.gender ||
          (personA.partner === personB && personB.partner === personA)) continue;
      pairs.push([personA, personB]);
    }
  }

  // Baraja todos los pares elegibles para elegir dos NPC al azar,
  // sin exigir que estén cerca ni en el mismo edificio.
  for (let i = pairs.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pairs[i], pairs[j]] = [pairs[j], pairs[i]];
  }

  let chosenPair = null;
  for (const pair of pairs) {
    if (beginNPCAffectionSession(pair[0], pair[1], "affair", null, true)) {
      chosenPair = pair;
      break;
    }
  }
  if (!chosenPair) {
    toast("Serius · no hay dos NPC adultos disponibles de sexos distintos");
    return false;
  }

  const [personA, personB] = chosenPair;
  for (const [person, other] of [[personA, personB], [personB, personA]]) {
    person.memory = person.memory || [];
    person.memory.unshift({
      key: "serius-affair:" + other.name + ":" + Math.floor(Date.now()),
      type: "personal",
      detail: "Va a reunirse en privado con " + other.name + ".",
      x: person.body.getPosition().x,
      y: person.body.getPosition().y,
      priority: 1, confidence: 1, age: 0, ttl: 180
    });
    person.memory = person.memory.slice(0, 18);

    const betrayedPartner = person.partner;
    const relationship = person.relationship ||
      (betrayedPartner && betrayedPartner.relationship);
    if (betrayedPartner && betrayedPartner !== other &&
        !betrayedPartner.dead && !betrayedPartner.removed && relationship) {
      relationship.affairOccurred = true;
      relationship.affairWith = other.name;
      registerNPCInfidelityDiscovery(person, betrayedPartner, other, relationship);
    }
    person.mood = "nervioso";
    person.moodTimer = 16;
    person.stress = clamp((person.stress || 0) + 0.2, 0, 1);
    person.thought = "Se dirige a reunirse con " + other.name;
  }

  toast("Serius · " + personA.name + " y " + personB.name +
    " van hacia el mismo lugar");
  return true;
}

function cancelNPCAffectionSession(session, message = "El encuentro se canceló") {
  if (!session || !session.active) return;
  session.active = false;
  for (const person of [session.personA, session.personB]) {
    if (!person || person.affectionSession !== session) continue;
    person.affectionSession = null;
    person.targetBuilding = null;
    person.currentPlan = null;
    if (!person.dead && !person.removed) {
      person.affectionCooldown = Math.max(person.affectionCooldown || 0, 75 + Math.random() * 45);
      person.aiState = person.insideBuilding ? "inside" : "wandering";
      person.thinkTimer = 2;
      person.thought = message;
    }
  }
}

function completeNPCAffectionSession(session) {
  if (!session || !session.active) return false;
  const { personA, personB, home } = session;
  if (!home || !home.structure || home.structure.removed ||
      !home.structure.visual || !home.structure.visual.doorway) {
    cancelNPCAffectionSession(session, "El lugar ya no está disponible");
    return false;
  }

  const livingMembers = (home.familyMembers || []).filter(member =>
    member && !member.dead && !member.removed
  );
  const limit = session.kind === "affair" ? 3 : (home.familyLimit || 4);
  if (livingMembers.length < limit) {
    const doorway = home.structure.visual.doorway;
    const inward = Math.sign(home.centerX - doorway.x) || 1;
    const child = makeNPC(doorway.x + inward * 0.62, 0.86 * 0.62,
      { scale: 0.62, isChild: true, familyHome: home });
    child.familyHome = home;
    child.familyParents = [personA, personB];
    child.home = home;
    child.homeLabel = home.label;
    child.insideBuilding = home;
    child.floorLevel = 0;
    child.aiState = "inside";
    child.thought = "Está con su familia";
    child.thinkTimer = 4;
    child.label = "Persona · " + child.name + " · Hijo/a";
    child.body.setLinearVelocity(V(0, 0));

    if (session.kind === "affair") {
      home.isHome = true;
      home.familyMode = "affair";
      home.familyParents = [personA, personB];
      home.familyMembers = [personA, personB, child];
      home.familyLimit = 3;
      home.familyNextAttempt = Infinity;
      home.familyBirthTimer = Infinity;
      home.residentName = "Familia de " + personA.name + " y " + personB.name;
      home.label = "Hogar de " + child.name;
      home.residents = [child];
      for (const part of home.parts || []) part.label = home.label;
    } else {
      home.familyMembers = home.familyMembers || [personA, personB];
      if (!home.familyMembers.includes(personA)) home.familyMembers.push(personA);
      if (!home.familyMembers.includes(personB)) home.familyMembers.push(personB);
      home.familyMembers.push(child);
      home.familyNextAttempt = 82 + Math.random() * 36;
      home.familyBirthTimer = Infinity;
    }
    child.familyHome = home;
    toast(session.kind === "affair"
      ? "Nació un hijo de la aventura de " + personA.name + " y " + personB.name
      : "Nació un hijo de " + personA.name + " y " + personB.name);
  } else {
    toast("La familia ya alcanzó el límite de miembros");
  }

  // Un encuentro de pareja adulta completado refuerza su vínculo.
  // Las aventuras no aumentan la relación oficial con la pareja engañada.
  if (session.kind === "family" &&
      personA.partner === personB && personB.partner === personA) {
    const relationship = personA.relationship || personB.relationship;
    if (relationship) {
      relationship.bond = clamp((relationship.bond || 0.6) + 0.11, 0, 1);
      relationship.tension = clamp((relationship.tension || 0) - 0.09, 0, 1);
      relationship.disagreements = Math.max(0, (relationship.disagreements || 0) - 1);
      personA.mood = personB.mood = "feliz";
      personA.moodTimer = personB.moodTimer = 12;
      personA.thought = "Siente que su relación con " + personB.name + " se ha fortalecido";
      personB.thought = "Siente que su relación con " + personA.name + " se ha fortalecido";
      personA.speech = "Me siento más unido/a a " + personB.name + ".";
      personB.speech = "Me siento más unido/a a " + personA.name + ".";
      personA.speechTimer = personB.speechTimer = 3.8;
    }
  }

  session.active = false;
  const cooldown = session.kind === "family" ? 220 + Math.random() * 110 : 180 + Math.random() * 90;
  if (session.kind === "family") home.familyNextAttempt = cooldown;
  for (const person of [personA, personB]) {
    if (person.affectionSession === session) person.affectionSession = null;
    person.targetBuilding = null;
    person.currentPlan = null;
    if (!person.dead && !person.removed) {
      person.affectionCooldown = Math.max(person.affectionCooldown || 0, cooldown);
      person.aiState = person.insideBuilding ? "inside" : "wandering";
      person.thinkTimer = 2.5;
      person.needs.rest = clamp((person.needs.rest || 0) + 0.12, 0, 1);
      person.thought = "Termina un momento tranquilo y continúa su día";
    }
  }
  return true;
}

function updateNPCAffectionSessions(dt) {
  const sessions = new Set();
  for (const person of entries) {
    if (person.kind === "npc" && person.affectionSession) {
      sessions.add(person.affectionSession);
    }
  }
  for (const session of sessions) {
    if (!session.active) continue;
    session.elapsed = (session.elapsed || 0) + dt;
    if (session.elapsed >= (session.maxElapsed || 75)) {
      cancelNPCAffectionSession(session, "El encuentro terminó porque tardó demasiado");
      continue;
    }
    const { personA, personB, home } = session;
    const invalidPerson = !personA || !personB || personA.dead || personB.dead ||
      personA.removed || personB.removed ||
      (personA.ageYears || 0) < 18 || (personB.ageYears || 0) < 18;
    const relationshipEnded = session.kind === "family" &&
      (personA.partner !== personB || personB.partner !== personA);
    if (invalidPerson || relationshipEnded || !home || !home.structure ||
        home.structure.removed || home.fireLevel > 0.015) {
      cancelNPCAffectionSession(session, "El encuentro se interrumpió");
      continue;
    }

    session.heartTime += dt;
    const bothInside = personA.insideBuilding === home && personB.insideBuilding === home;
    if (!bothInside) {
      session.stillTimer = 0;
      continue;
    }

    const targetAX = clamp(home.centerX - 0.43, home.x + 0.58, home.x + home.width - 0.58);
    const targetBX = clamp(home.centerX + 0.43, home.x + 0.58, home.x + home.width - 0.58);
    const posA = personA.body.getPosition();
    const posB = personB.body.getPosition();
    const velA = personA.body.getLinearVelocity();
    const velB = personB.body.getLinearVelocity();
    const settled = Math.abs(posA.x - targetAX) < 0.28 &&
      Math.abs(posB.x - targetBX) < 0.28 &&
      Math.hypot(velA.x, velA.y) < 0.72 &&
      Math.hypot(velB.x, velB.y) < 0.72 &&
      home.fireLevel <= 0.015;
    if (settled) session.stillTimer += dt;
    else session.stillTimer = Math.max(0, session.stillTimer - dt * 1.5);

    if (session.stillTimer >= session.duration) {
      completeNPCAffectionSession(session);
    }
  }
}

function beginNPCGrief(survivor, deceased) {
  if (!survivor || survivor.dead || survivor.removed) return;
  survivor.partner = null;
  survivor.relationship = null;
  survivor.socialTarget = null;
  survivor.grievingFor = deceased.name || "su pareja";
  survivor.griefTimer = 82 + Math.random() * 28;
  survivor.relationshipCooldown = survivor.griefTimer + 24;
  survivor.mood = "triste";
  survivor.moodTimer = survivor.griefTimer;
  survivor.stress = clamp((survivor.stress || 0) + 0.32, 0, 1);
  survivor.needs.social = Math.max(survivor.needs.social || 0, 0.72);
  survivor.thought = "Está de duelo por " + survivor.grievingFor;
  survivor.speech = "Voy a necesitar tiempo para asimilar lo ocurrido.";
  survivor.speechTimer = 4.5;
  survivor.memory.unshift({
    key: "loss:" + (deceased.name || "partner") + ":" + Math.floor(Date.now()),
    type: "personal",
    detail: "Su pareja " + (deceased.name || "") + " falleció. Necesita tiempo para recuperarse.",
    x: survivor.body.getPosition().x, y: survivor.body.getPosition().y,
    priority: 1, confidence: 1, age: 0, ttl: 150
  });
  survivor.memory = survivor.memory.slice(0, 18);
}

function endAdultNPCPartnership(personA, personB, reason = "desacuerdo") {
  if (!personA || !personB || personA.partner !== personB || personB.partner !== personA) return;
  const sharedHome = personA.home && personA.home === personB.home ? personA.home : null;
  personA.partner = null;
  personB.partner = null;
  personA.relationship = null;
  personB.relationship = null;
  personA.relationshipCooldown = personB.relationshipCooldown = 55 + Math.random() * 20;
  for (const person of [personA, personB]) {
    person.mood = "molesto";
    person.moodTimer = 12;
    person.stress = clamp((person.stress || 0) + 0.18, 0, 1);
    person.thought = "La relación terminó por varios desacuerdos";
    person.speech = "Necesito seguir mi camino por separado.";
    person.speechTimer = 4;
    person.socialTarget = null;
  }

  if (sharedHome && sharedHome.structure && !sharedHome.structure.removed) {
    const children = (sharedHome.familyMembers || []).filter(member =>
      member && member.isChild && !member.dead && !member.removed
    );
    const staying = children.length ? personA : (Math.random() < 0.5 ? personA : personB);
    const moving = staying === personA ? personB : personA;
    let newHome = buildingGroups.find(candidate =>
      candidate && candidate.isHome && candidate !== sharedHome &&
      candidate.structure && !candidate.structure.removed && candidate.fireLevel <= 0.015 &&
      !(candidate.residents || []).some(resident => resident && !resident.dead && !resident.removed)
    );
    if (!newHome) newHome = createResidentialHome(1);
    if (newHome && newHome !== sharedHome) {
      sharedHome.residents = (sharedHome.residents || []).filter(resident => resident !== moving);
      if (!sharedHome.residents.includes(staying)) sharedHome.residents.push(staying);
      sharedHome.familyMembers = (sharedHome.familyMembers || []).filter(member => member !== moving);
      if (sharedHome.familyParents &&
          sharedHome.familyParents.includes(personA) && sharedHome.familyParents.includes(personB)) {
        sharedHome.familyParents = null;
        sharedHome.familyBirthTimer = Infinity;
      }
      sharedHome.residentName = staying.name + (children.length ? " y familia" : "");
      sharedHome.label = "Casa de " + sharedHome.residentName;
      for (const part of sharedHome.parts || []) part.label = sharedHome.label;

      newHome.residents = [moving];
      newHome.familyMembers = [moving];
      newHome.familyParents = null;
      newHome.familyBirthTimer = Infinity;
      newHome.residentName = moving.name;
      newHome.label = "Casa de " + moving.name;
      for (const part of newHome.parts || []) part.label = newHome.label;
      moving.home = newHome;
      moving.homeLabel = newHome.label;
      if (moving.insideBuilding === sharedHome) {
        moving.moveToHomeAfterExit = newHome;
        moving.exitDirection = moving.body.getPosition().x >= sharedHome.centerX ? 1 : -1;
        moving.aiState = "leaving";
        moving.thought = "Sale de la vivienda después de la separación";
      } else {
        moving.targetBuilding = newHome;
        moving.currentPlan = { type: "move-after-separation", group: newHome, partner: null };
        moving.aiState = "approach";
        moving.thought = "Busca una vivienda independiente";
      }
    }
  }
  toast(personA.name + " y " + personB.name + " se separaron por desacuerdos");
}

function registerNPCInfidelityDiscovery(unfaithfulPerson, betrayedPartner, affairPartner, relationship) {
  if (!unfaithfulPerson || !betrayedPartner || !relationship ||
      relationship.infidelityDiscovered) return;

  relationship.infidelityDiscovered = true;
  relationship.tension = clamp((relationship.tension || 0) + 0.32, 0, 1);
  relationship.bond = clamp((relationship.bond || 0.6) - 0.16, 0, 1);
  relationship.disagreements = (relationship.disagreements || 0) + 2;
  relationship.conflictTimer = Math.min(relationship.conflictTimer || 18, 18);

  betrayedPartner.memory = betrayedPartner.memory || [];
  betrayedPartner.memory.unshift({
    key: "infidelity-discovered:" + unfaithfulPerson.name + ":" + Math.floor(Date.now()),
    type: "personal",
    detail: "Descubrió que su pareja " + unfaithfulPerson.name +
      " le fue infiel con " + (affairPartner && affairPartner.name || "otra persona") + ".",
    x: betrayedPartner.body.getPosition().x,
    y: betrayedPartner.body.getPosition().y,
    priority: 1, confidence: 1, age: 0, ttl: 240
  });
  betrayedPartner.memory = betrayedPartner.memory.slice(0, 18);
  betrayedPartner.mood = "molesto";
  betrayedPartner.moodTimer = 24;
  betrayedPartner.stress = clamp((betrayedPartner.stress || 0) + 0.42, 0, 1);
  betrayedPartner.thought = "Está enfadado/a porque descubrió la infidelidad de " +
    unfaithfulPerson.name;
  betrayedPartner.speech = "Me has engañado. Estoy muy enfadado/a contigo.";
  betrayedPartner.speechTimer = 5;
  betrayedPartner.socialTarget = null;

  unfaithfulPerson.mood = "nervioso";
  unfaithfulPerson.moodTimer = 18;
  unfaithfulPerson.stress = clamp((unfaithfulPerson.stress || 0) + 0.24, 0, 1);
  unfaithfulPerson.thought = "Sabe que " + betrayedPartner.name + " descubrió la infidelidad";
  unfaithfulPerson.speech = "No sé cómo voy a arreglar esto.";
  unfaithfulPerson.speechTimer = 4.5;

  toast(betrayedPartner.name + " descubrió la infidelidad de " + unfaithfulPerson.name);
}

function updateNPCRelationshipDynamics(dt) {
  const livingPeople = entries.filter(person =>
    person.kind === "npc" && !person.dead && !person.removed
  );
  for (const person of livingPeople) {
    if (person.griefTimer > 0) {
      person.griefTimer = Math.max(0, person.griefTimer - dt);
      person.mood = "triste";
      person.moodTimer = person.griefTimer;
      if (person.griefTimer <= 0) {
        person.mood = "tranquilo";
        person.grievingFor = null;
        person.relationshipCooldown = Math.max(person.relationshipCooldown || 0, 22);
        person.thought = "Poco a poco retoma su vida social";
        person.speech = "Creo que ya puedo volver a conocer gente.";
        person.speechTimer = 4;
      }
    }
    person.relationshipCooldown = Math.max(0, (person.relationshipCooldown || 0) - dt);
  }

  for (const person of livingPeople) {
    const partner = person.partner;
    if (!partner || partner.dead || partner.removed || entries.indexOf(person) > entries.indexOf(partner)) continue;
    let relationship = person.relationship || partner.relationship;
    if (!relationship) {
      relationship = { bond: 0.62, tension: 0, disagreements: 0, duration: 0, conflictTimer: 35 };
    }
    person.relationship = partner.relationship = relationship;
    relationship.duration = (relationship.duration || 0) + dt;
    relationship.conflictTimer = (relationship.conflictTimer || 0) - dt;
    const a = person.body.getPosition(), b = partner.body.getPosition();
    const distance = Math.hypot(a.x - b.x, a.y - b.y);
    if (distance < 5 && person.stress < 0.5 && partner.stress < 0.5) {
      relationship.bond = clamp((relationship.bond || 0.6) + dt * 0.0018, 0, 1);
      relationship.tension = Math.max(0, (relationship.tension || 0) - dt * 0.0017);
    } else if (distance > 11) {
      relationship.tension = clamp((relationship.tension || 0) + dt * 0.00042, 0, 1);
    }

    if (relationship.conflictTimer <= 0) {
      relationship.conflictTimer = 32 + Math.random() * 28;
      const personalityMismatch = person.personality === partner.personality ? 0.02 : 0.13;
      const stressPressure = ((person.stress || 0) + (partner.stress || 0)) * 0.16;
      const distancePressure = distance > 9 ? 0.12 : 0;
      const needsPressure = (person.needs.social > 0.78 && partner.needs.social > 0.78) ? 0.08 : 0;
      const disagreementChance = clamp(0.18 + personalityMismatch + stressPressure +
        distancePressure + needsPressure, 0.18, 0.62);
      if (Math.random() < disagreementChance) {
        relationship.disagreements = (relationship.disagreements || 0) + 1;
        relationship.tension = clamp((relationship.tension || 0) + 0.17 + stressPressure * 0.12, 0, 1);
        relationship.bond = clamp((relationship.bond || 0.6) - 0.055, 0, 1);
        person.mood = partner.mood = "molesto";
        person.moodTimer = partner.moodTimer = 8;
        person.thought = "No está de acuerdo con " + partner.name;
        partner.thought = "Tiene un desacuerdo con " + person.name;
        person.speech = "No estamos viendo esto de la misma manera.";
        partner.speech = "Necesitamos calmarnos y hablarlo.";
        person.speechTimer = partner.speechTimer = 3.8;
      } else if (distance < 6) {
        relationship.bond = clamp((relationship.bond || 0.6) + 0.035, 0, 1);
        relationship.tension = Math.max(0, (relationship.tension || 0) - 0.075);
      }
    }

    // Una relación muy deteriorada puede provocar una infidelidad.
    // Solo ocurre una vez por relación para evitar eventos repetitivos.
    if (isWorldNight() && !relationship.affairOccurred && relationship.tension >= 0.68 &&
        relationship.bond <= 0.3 && relationship.disagreements >= 3 &&
        relationship.duration > 55) {
      const affairCandidates = livingPeople.filter(candidate => {
        if (candidate.temporaryVisitor ||
            candidate === person || candidate === partner ||
            candidate.isChild || (candidate.ageYears || 0) < 18 ||
            candidate.dead || candidate.removed ||
            !candidate.gender || candidate.gender === person.gender ||
            (candidate.griefTimer || 0) > 0 || candidate.affectionSession) return false;
        return areNPCsPhysicallyTogether(person, candidate, 2.8);
      });
      if (affairCandidates.length && Math.random() < 0.32) {
        const affairPartner = affairCandidates[Math.floor(Math.random() * affairCandidates.length)];
        const meetingStarted = beginNPCAffectionSession(person, affairPartner, "affair");
        if (meetingStarted) {
          relationship.affairOccurred = true;
          relationship.affairWith = affairPartner.name;
          const memoryDetail = "Tuvo una aventura con " + affairPartner.name +
            " mientras seguía en una relación con " + partner.name + ".";
          person.memory.unshift({
            key: "affair:" + affairPartner.name + ":" + Math.floor(Date.now()),
            type: "personal", detail: memoryDetail,
            x: a.x, y: a.y, priority: 1, confidence: 1, age: 0, ttl: 180
          });
          partner.memory.unshift({
            key: "betrayal:" + person.name + ":" + Math.floor(Date.now()),
            type: "personal",
            detail: person.name + " le fue infiel con " + affairPartner.name + ".",
            x: b.x, y: b.y, priority: 1, confidence: 1, age: 0, ttl: 180
          });
          person.memory = person.memory.slice(0, 18);
          partner.memory = partner.memory.slice(0, 18);
          person.mood = "nervioso";
          person.moodTimer = 16;
          person.stress = clamp((person.stress || 0) + 0.2, 0, 1);
          person.thought = "Está ocultando lo que pasó con " + affairPartner.name;
          person.speech = "No sé si debería contar lo que pasó.";
          person.speechTimer = 4.5;
          // La pareja engañada descubre la infidelidad al registrarse la aventura.
          registerNPCInfidelityDiscovery(person, partner, affairPartner, relationship);
          toast(person.name + " se escapa para ver a " + affairPartner.name);
        }
      }
    }

    if ((relationship.tension >= 0.82 && relationship.disagreements >= 4 &&
        relationship.bond < 0.42) || relationship.tension >= 0.99) {
      endAdultNPCPartnership(person, partner, "desacuerdos");
    }
  }
}

function updateNPCRelationships(dt) {
  if (activeWorld !== "city") return;
  updateNPCRelationshipDynamics(dt);
  updateNPCMinorRelationships(dt);
  npcPartnerSearchTimer = Math.max(0, npcPartnerSearchTimer - dt);
  if (npcPartnerSearchTimer > 0) return;
  npcPartnerSearchTimer = 22 + Math.random() * 12;

  const available = entries.filter(person =>
    person.kind === "npc" && !person.dead && !person.removed &&
    !person.temporaryVisitor &&
    !person.isChild && (person.ageYears || 0) >= 18 &&
    !person.partner && !person.partnerCandidate &&
    (person.griefTimer || 0) <= 0 && (person.relationshipCooldown || 0) <= 0 &&
    !person.repairTarget && person.aiState !== "evacuating" &&
    person.aiState !== "flee"
  );
  if (available.length < 2) return;

  // Prioriza personas sociables y con necesidad social alta; la distancia
  // solo influye en la elección, no impide que se conozcan en la ciudad.
  let chosenA = null, chosenB = null, bestScore = -Infinity;
  for (let i = 0; i < available.length; i++) {
    for (let j = i + 1; j < available.length; j++) {
      const a = available[i], b = available[j];
      // En este simulador solo se forman parejas entre géneros diferentes.
      if (!a.gender || !b.gender || a.gender === b.gender) continue;
      const pa = a.body.getPosition(), pb = b.body.getPosition();
      const distance = Math.hypot(pa.x - pb.x, pa.y - pb.y);
      const score = (a.needs.social || 0) + (b.needs.social || 0) +
        (a.personality === "sociable" ? 0.3 : 0) +
        (b.personality === "sociable" ? 0.3 : 0) - distance * 0.012 +
        Math.random() * 0.08;
      if (score > bestScore) {
        bestScore = score;
        chosenA = a;
        chosenB = b;
      }
    }
  }
  if (!chosenA || !chosenB) return;
  for (const [person, candidate] of [[chosenA, chosenB], [chosenB, chosenA]]) {
    person.partnerCandidate = candidate;
    person.partnerMeetTimer = 55;
    person.thought = "Busca conocer a " + candidate.name;
    person.speech = "¿Nos conocemos?";
    person.speechTimer = 2.2;
    if (person.insideBuilding) {
      person.exitDirection = person.body.getPosition().x >= person.insideBuilding.centerX ? 1 : -1;
      person.aiState = "leaving";
    } else {
      person.aiState = "seeking-partner";
    }
  }
}

function endNPCMinorRelationship(person, partner, reason = "El noviazgo terminó") {
  if (!person || !partner || person.minorPartner !== partner ||
      partner.minorPartner !== person) return;
  person.minorPartner = null;
  partner.minorPartner = null;
  person.minorRelationship = null;
  partner.minorRelationship = null;
  if (!person.dead && !person.removed) {
    person.thought = reason;
    person.mood = "tranquilo";
    person.moodTimer = 3;
  }
  if (!partner.dead && !partner.removed) {
    partner.thought = reason;
    partner.mood = "tranquilo";
    partner.moodTimer = 3;
  }
}

function updateNPCMinorRelationships(dt) {
  const minors = entries.filter(person =>
    person.kind === "npc" && !person.dead && !person.removed &&
    (person.ageYears || 0) >= 13 && (person.ageYears || 0) < 18
  );

  // La mayoría de los noviazgos juveniles son temporales.
  // Una pequeña minoría puede durar hasta que ambos cumplan 18.
  for (const person of minors) {
    const partner = person.minorPartner;
    if (!partner || entries.indexOf(person) > entries.indexOf(partner)) continue;

    const relationship = person.minorRelationship || partner.minorRelationship;
    const lastsUntilAdulthood = !!(relationship && relationship.lastsUntilAdulthood);
    const partnerAge = partner.ageYears || 0;
    const valid = !partner.dead && !partner.removed &&
      partnerAge >= 13 && (partnerAge < 18 || lastsUntilAdulthood) &&
      Math.abs((person.ageYears || 0) - partnerAge) <= 2.5;

    if (!valid || !relationship) {
      endNPCMinorRelationship(person, partner, "El noviazgo terminó");
      continue;
    }

    person.minorRelationship = partner.minorRelationship = relationship;
    if (lastsUntilAdulthood) {
      // La pareja sigue junta mientras esperan a que ambos sean adultos.
      relationship.remaining = Infinity;
    } else {
      relationship.remaining = Math.max(0, (relationship.remaining || 0) - dt);
      if (relationship.remaining <= 0) {
        endNPCMinorRelationship(person, partner, "Decidieron terminar su noviazgo");
      }
    }
  }

  updateNPCYouthRelationshipContinuations();
  npcMinorRelationshipTimer = Math.max(0, npcMinorRelationshipTimer - dt);
  if (npcMinorRelationshipTimer > 0) return;
  npcMinorRelationshipTimer = 18 + Math.random() * 15;
  const available = minors.filter(person =>
    !person.temporaryVisitor &&
    !person.minorPartner && !person.partner && !person.partnerCandidate &&
    !person.affectionSession && (person.griefTimer || 0) <= 0 &&
    person.aiState !== "evacuating" && person.aiState !== "flee"
  );
  if (available.length < 2) return;

  const candidates = [];
  for (let i = 0; i < available.length; i++) {
    for (let j = i + 1; j < available.length; j++) {
      const a = available[i], b = available[j];
      if (!a.gender || !b.gender || a.gender === b.gender) continue;
      const ageGap = Math.abs((a.ageYears || 0) - (b.ageYears || 0));
      if (ageGap > 2.5) continue;
      const pa = a.body.getPosition(), pb = b.body.getPosition();
      const distance = Math.hypot(pa.x - pb.x, pa.y - pb.y);
      const sameSchool = a.insideBuilding === citySchool && b.insideBuilding === citySchool;
      const score = 1.2 - ageGap * 0.24 - distance * 0.035 +
        (sameSchool ? 0.45 : 0) +
        (a.personality === "sociable" || b.personality === "sociable" ? 0.12 : 0) +
        Math.random() * 0.22;
      candidates.push({ a, b, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const chosen = candidates[0];
  if (!chosen) return;

  const lastsUntilAdulthood = Math.random() < 0.02;
  const relationship = {
    remaining: lastsUntilAdulthood ? Infinity : 22 + Math.random() * 24,
    lastsUntilAdulthood
  };
  const youthRecord = {
    personA: chosen.a,
    personB: chosen.b,
    resolved: false,
    lastsUntilAdulthood
  };
  chosen.a.youthRelationships = chosen.a.youthRelationships || [];
  chosen.b.youthRelationships = chosen.b.youthRelationships || [];
  chosen.a.youthRelationships.push(youthRecord);
  chosen.b.youthRelationships.push(youthRecord);
  if (chosen.a.youthRelationships.length > 8) chosen.a.youthRelationships.shift();
  if (chosen.b.youthRelationships.length > 8) chosen.b.youthRelationships.shift();
  chosen.a.minorPartner = chosen.b;
  chosen.b.minorPartner = chosen.a;
  chosen.a.minorRelationship = chosen.b.minorRelationship = relationship;
  chosen.a.mood = chosen.b.mood = "feliz";
  chosen.a.moodTimer = chosen.b.moodTimer = lastsUntilAdulthood ? 12 : relationship.remaining;
  chosen.a.thought = "Está saliendo con " + chosen.b.name;
  chosen.b.thought = "Está saliendo con " + chosen.a.name;
  chosen.a.speech = "Me gusta pasar tiempo con " + chosen.b.name + ".";
  chosen.b.speech = "Me gusta pasar tiempo con " + chosen.a.name + ".";
  chosen.a.speechTimer = chosen.b.speechTimer = 3.2;
  toast(chosen.a.name + " y " + chosen.b.name + " comenzaron un noviazgo");
}

function updateNPCYouthRelationshipContinuations() {
  const records = new Set();
  for (const person of entries) {
    if (person.kind !== "npc" || !Array.isArray(person.youthRelationships)) continue;
    for (const record of person.youthRelationships) records.add(record);
  }

  for (const record of records) {
    if (!record || record.resolved) continue;
    const a = record.personA, b = record.personB;
    if (!a || !b || a.removed || b.removed || a.dead || b.dead) {
      record.resolved = true;
      continue;
    }

    // Solo las parejas marcadas como duraderas pueden llegar a la adultez juntas.
    if (!record.lastsUntilAdulthood) {
      if (a.minorPartner !== b || b.minorPartner !== a) record.resolved = true;
      continue;
    }
    if (a.minorPartner !== b || b.minorPartner !== a) {
      record.resolved = true;
      continue;
    }
    if ((a.ageYears || 0) < 18 || (b.ageYears || 0) < 18) continue;

    record.resolved = true;
    const eligible = !a.partner && !b.partner &&
      !a.temporaryVisitor && !b.temporaryVisitor &&
      !a.affectionSession && !b.affectionSession &&
      !a.isChild && !b.isChild &&
      a.gender && b.gender && a.gender !== b.gender;

    endNPCMinorRelationship(a, b, "Su noviazgo juvenil continuó hasta la adultez");
    if (eligible && formAdultNPCPartnership(a, b)) {
      a.thought = "Su relación continuó desde la adolescencia con " + b.name;
      b.thought = "Su relación continuó desde la adolescencia con " + a.name;
      toast(a.name + " y " + b.name + " convirtieron su noviazgo en una relación adulta");
    }
  }
}

const FOREIGN_ORIGINS = [
  "Guatemala", "Honduras", "Nicaragua", "Costa Rica", "Panamá",
  "México", "Colombia", "Venezuela", "Perú", "Chile", "Argentina",
  "Brasil", "República Dominicana", "Estados Unidos", "Canadá", "España"
];

function retireTemporaryVisitor(visitor) {
  if (!visitor || !visitor.temporaryVisitor || visitor.removed) return;
  if (selected === visitor) {
    selected = null;
    showSelection(null);
  }
  visitor.removed = true;
  if (world && visitor.body) world.destroyBody(visitor.body);
  const index = entries.indexOf(visitor);
  if (index >= 0) entries.splice(index, 1);
  for (const person of entries) {
    if (person.socialTarget === visitor) person.socialTarget = null;
    if (person.partnerCandidate === visitor) {
      person.partnerCandidate = null;
      person.partnerMeetTimer = 0;
    }
  }
  updateCount();
  toast(visitor.name + " terminó su visita y se marchó");
}

function updateNPCArrivals(dt) {
  if (activeWorld !== "city") return;
  npcArrivalTimer = Math.max(0, npcArrivalTimer - dt);
  if (npcArrivalTimer > 0) return;
  npcArrivalTimer = 48 + Math.random() * 42;

  const livingNPCs = entries.filter(person =>
    person.kind === "npc" && !person.dead && !person.removed
  );
  if (livingNPCs.length >= 34) return;
  const visitors = livingNPCs.filter(person => person.temporaryVisitor);
  const foreignResidents = livingNPCs.filter(person => person.foreignResident);
  const isVisitor = visitors.length < 3 &&
    (foreignResidents.length >= 7 || Math.random() < 0.68);
  const originCountry = FOREIGN_ORIGINS[Math.floor(Math.random() * FOREIGN_ORIGINS.length)];
  const gender = Math.random() < 0.5 ? "femenino" : "masculino";
  const fromLeft = Math.random() < 0.5;

  if (isVisitor) {
    const entryX = fromLeft ? -35 : 67;
    const visitor = makeNPC(entryX, 0.86, { gender });
    visitor.originCountry = originCountry;
    visitor.temporaryVisitor = true;
    visitor.arrivalType = "visitor";
    visitor.visitorRemaining = 24 + Math.random() * 18;
    visitor.visitorExitDirection = fromLeft ? -1 : 1;
    visitor.walkDirection = fromLeft ? 1 : -1;
    visitor.aiState = "wandering";
    visitor.thinkTimer = 1.5;
    visitor.thought = "Está de visita desde " + originCountry;
    visitor.speech = "¡Hola! Estoy de visita por unos días.";
    visitor.speechTimer = 4;
    toast("Llegó " + visitor.name + " de visita desde " + originCountry);
    return;
  }

  let home = createResidentialHome(2);
  if (!home || !home.structure || home.structure.removed) {
    toast("Llegó una persona extranjera, pero no hay vivienda disponible");
    return;
  }
  const immigrant = makeNPC(home.x - 4.2, 0.86, { gender });
  immigrant.originCountry = originCountry;
  immigrant.foreignResident = true;
  immigrant.arrivalType = "immigrant";
  immigrant.home = home;
  immigrant.homeLabel = home.label = "Casa de " + immigrant.name;
  home.isHome = true;
  home.residents = [immigrant];
  home.familyMembers = [];
  home.residentName = immigrant.name;
  for (const part of home.parts || []) part.label = home.label;
  immigrant.targetBuilding = home;
  immigrant.currentPlan = { type: "move-in-from-abroad", group: home, partner: null };
  immigrant.aiState = "approach";
  immigrant.walkDirection = 1;
  immigrant.thinkTimer = 1;
  immigrant.thought = "Acaba de llegar desde " + originCountry;
  toast(immigrant.name + " llegó desde " + originCountry + " para vivir en la ciudad");
}

function updateNPCDailySchedule(dt) {
  if (activeWorld !== "city") return;
  const hour = getWorldHour();
  // Turno adulto: salida hacia el trabajo desde las 06:00 y regreso a casa
  // al terminar a las 18:00. El margen de mañana permite los desplazamientos.
  const offDuty = hour >= 18 || hour < 6;
  for (const person of entries) {
    if (!person || person.kind !== "npc" || person.dead || person.removed ||
        person.temporaryVisitor || person.isChild || (person.ageYears || 0) < 18 ||
        !person.job || !person.workplace || !person.workplace.structure ||
        person.workplace.structure.removed || person.drivingVehicle ||
        person.aiState === "evacuating" || person.aiState === "flee" ||
        person.aiState === "repairing" || person.affectionSession) continue;

    const destination = offDuty ? person.home : person.workplace;
    // Algunos empleados iniciales todavía no tienen vivienda asignada;
    // permanecen en su puesto al terminar el turno en vez de perder su objetivo.
    if (!destination || !destination.structure || destination.structure.removed ||
        person.targetBuilding === destination ||
        person.insideBuilding === destination) continue;

    person.targetBuilding = destination;
    person.currentPlan = {
      type: offDuty ? "return-home" : "go-to-work",
      group: destination,
      partner: null
    };
    person.thought = offDuty
      ? "Vuelve a casa al terminar la jornada"
      : "Va a su trabajo durante el día";
    person.thinkTimer = 3 + Math.random() * 3;
    if (person.insideBuilding) {
      person.exitDirection = person.body.getPosition().x >= person.insideBuilding.centerX ? 1 : -1;
      person.aiState = "leaving";
    } else {
      person.aiState = "approach";
    }
  }
}

function updateNPCSchoolSchedule(dt) {
  if (!citySchool || !citySchool.structure || citySchool.structure.removed) return;
  const hour = getWorldHour();
  // Se abre desde las 06:00 para dar tiempo de llegar y cierra a las 17:00.
  const shouldBeOpen = hour >= 6 && hour < 17;
  if (shouldBeOpen === schoolIsOpen) return;
  schoolIsOpen = shouldBeOpen;
  toast(schoolIsOpen
    ? "La escuela abrió · comienza la jornada escolar"
    : "Terminó la jornada escolar");
}

function updateNPCFamilies(dt) {
  if (activeWorld !== "city") return;
  for (const home of buildingGroups) {
    // Los hijos crecen gradualmente hasta alcanzar la escala física adulta.
    for (const member of home.familyMembers || []) {
      if (!member || member.dead || member.removed || !member.isChild) continue;
      member.ageYears = Math.min(18, (member.ageYears || 0) + dt * 0.08);
      const growth = clamp(member.ageYears / 18, 0, 1);
      setNPCCharacterScale(member, 0.62 + growth * 0.38);
      if (member.ageYears >= 18) {
        member.isChild = false;
        member.label = "Persona · " + member.name;
        member.thought = "Ya es adulto/a";
      }
    }

    // Los hijos de una aventura se registran en su propio hogar, pero no
    // convierten a sus progenitores en una nueva pareja oficial.
    if (home.familyMode === "affair") continue;
    const parents = home.familyParents;
    if (!Array.isArray(parents) || parents.length !== 2 ||
        !home.structure || home.structure.removed || home.fireLevel > 0.015) continue;
    const [parentA, parentB] = parents;
    if (!parentA || !parentB || parentA.dead || parentB.dead ||
        parentA.removed || parentB.removed ||
        parentA.partner !== parentB || parentB.partner !== parentA ||
        parentA.isChild || parentB.isChild ||
        (parentA.ageYears || 0) < 18 || (parentB.ageYears || 0) < 18) continue;

    const livingMembers = (home.familyMembers || []).filter(member =>
      member && !member.dead && !member.removed
    );
    if (livingMembers.length >= (home.familyLimit || 4)) {
      home.familyNextAttempt = Infinity;
      continue;
    }
    if (!Number.isFinite(home.familyNextAttempt)) {
      home.familyNextAttempt = 18 + Math.random() * 18;
    }
    const affectionCooldown = Math.max(parentA.affectionCooldown || 0, parentB.affectionCooldown || 0);
    if (affectionCooldown > 0) {
      // Mantiene sincronizado el temporizador del hogar con el enfriamiento real
      // de la pareja; no añade segundos extra en cada iteración.
      home.familyNextAttempt = affectionCooldown;
      continue;
    }
    if (parentA.affectionSession || parentB.affectionSession) continue;
    home.familyNextAttempt = Math.max(0, home.familyNextAttempt - dt);
    if (home.familyNextAttempt > 0) continue;

    const relationship = parentA.relationship || parentB.relationship;
    const relationshipIsStable = !relationship ||
      ((relationship.bond || 0) >= 0.42 && (relationship.tension || 0) < 0.62);
    const parentsTogetherAtHome =
      parentA.insideBuilding === home && parentB.insideBuilding === home &&
      areNPCsPhysicallyTogether(parentA, parentB, 3.6);
    if (!parentsTogetherAtHome) {
      // Espera a que ambos estén realmente dentro y cerca antes de iniciar el momento.
      home.familyNextAttempt = 6 + Math.random() * 6;
      continue;
    }
    if (relationshipIsStable &&
        beginNPCAffectionSession(parentA, parentB, "family", home)) {
      home.familyNextAttempt = 82 + Math.random() * 36;
    } else {
      home.familyNextAttempt = 12 + Math.random() * 10;
    }
  }
}

function makeNPCWorker(workplace, job) {
  if (!workplace || !workplace.structure || !workplace.structure.visual) return null;
  const doorway = workplace.structure.visual.doorway;
  if (!doorway) return null;
  const npc = makeNPC(doorway.x + (Math.sign(workplace.centerX - doorway.x) || 1) * 0.86, 0.86);
  npc.job = job;
  npc.workplace = workplace;
  npc.insideBuilding = workplace;
  npc.floorLevel = 0;
  npc.targetFloor = 0;
  npc.aiState = "working";
  npc.thought = "Trabaja como " + job.toLowerCase();
  npc.thinkTimer = 2 + Math.random() * 3;
  npc.workScanTimer = 0;
  npc.repairProgress = 0;
  npc.label = "Persona · " + npc.name + " · " + job;
  workplace.employees = workplace.employees || [];
  workplace.employees.push(npc);
  return npc;
}


function seatNPCInVehicle(person, vehicle, state = "driving", seatIndex = 0) {
  if (!person || !person.body || !vehicle || vehicle.removed) return false;
  person.drivingVehicle = vehicle;
  person.vehicleSeatIndex = seatIndex;
  person.aiState = state;
  person.insideBuilding = null;
  person.targetBuilding = null;
  person.currentPlan = null;
  person.socialTarget = null;
  person.stuckTimer = 0;
  for (const fixture of person.characterFixtures || []) fixture.setSensor(true);
  const seatSpacing = vehicle.vehicleType === "firetruck" ? 0.22 : 0;
  const seatOffset = (seatIndex - 0.5) * seatSpacing;
  person.body.setTransform(
    V(vehicle.x + seatOffset, vehicle.laneY + 0.82),
    vehicle.direction < 0 ? Math.PI : 0
  );
  person.body.setLinearVelocity(V(0, 0));
  person.body.setAngularVelocity(0);
  return true;
}

function releaseNPCFromVehicle(person, x = null, y = 0.86) {
  if (!person || !person.body) return;
  const vehicle = person.drivingVehicle;
  const positionX = Number.isFinite(x) ? x :
    vehicle && Number.isFinite(vehicle.x) ? vehicle.x : person.body.getPosition().x;
  person.drivingVehicle = null;
  person.vehicleSeatIndex = null;
  for (const fixture of person.characterFixtures || []) fixture.setSensor(false);
  person.body.setTransform(V(positionX, y), 0);
  person.body.setLinearVelocity(V(0, 0));
  person.body.setAngularVelocity(0);
  person.body.setAwake(true);
}

function createCityVehicle(x, vehicleType, owner = null, options = {}) {
  const isFireTruck = vehicleType === "firetruck";
  const width = isFireTruck ? 3.7 : 2.55;
  const height = isFireTruck ? 1.12 : 0.82;
  const laneY = isFireTruck ? 0.62 : 0.52;
  const body = world.createKinematicBody({ position: V(x, laneY) });
  body.createFixture(new P.Box(width * 0.5, height * 0.5), {
    isSensor: true,
    filterCategoryBits: 0x0008,
    filterMaskBits: 0x0000
  });
  const vehicle = addEntry(body, {
    kind: "vehicle",
    vehicleType,
    label: isFireTruck ? "Camión de bomberos" :
      "Auto de " + (owner && owner.name ? owner.name : "un vecino"),
    owner,
    color: options.color || (isFireTruck ? "#c83d35" :
      ["#397b9d", "#d6a34b", "#607b63", "#8a6e91", "#d0d4d4"][Math.floor(Math.random() * 5)]),
    width,
    height,
    laneY,
    x,
    homeX: x,
    routeMin: -26,
    routeMax: 77,
    direction: options.direction || (Math.random() < 0.5 ? -1 : 1),
    speed: isFireTruck ? 5.1 : 1.45 + Math.random() * 0.8,
    stopTimer: isFireTruck ? 0 : Math.random() * 2.5,
    driveTimer: isFireTruck ? 0 : 14 + Math.random() * 18,
    parkTimer: 0,
    state: isFireTruck ? "stationed" : "driving",
    crew: [],
    targetGroup: null,
    targetNode: null,
    destinationX: x
  });
  if (owner) {
    owner.vehicle = vehicle;
    seatNPCInVehicle(owner, vehicle, "driving", 0);
    owner.thought = "Conduce por la ciudad";
  }
  return vehicle;
}

function updateCityVehicles(dt) {
  if (activeWorld !== "city") return;

  for (const person of entries) {
    if (person && person.kind === "npc" && person.drivingVehicle &&
        (person.dead || person.removed || person.drivingVehicle.removed)) {
      releaseNPCFromVehicle(person);
      person.aiState = person.dead ? "dead" : "wandering";
    }
  }

  // Los coches alternan recorridos con periodos de estacionamiento.
  // El conductor baja al aparcar y solo vuelve a subir si está cerca y libre.
  for (const vehicle of entries) {
    if (!vehicle || vehicle.kind !== "vehicle" ||
        vehicle.vehicleType === "firetruck" || vehicle.removed) continue;

    const owner = vehicle.owner;
    if (!owner || owner.dead || owner.removed) {
      if (owner && owner.drivingVehicle === vehicle) {
        releaseNPCFromVehicle(owner);
        owner.aiState = owner.dead ? "dead" : "wandering";
      }
      vehicle.owner = null;
      vehicle.state = "parked";
      vehicle.body.setLinearVelocity(V(0, 0));
      vehicle.body.setTransform(V(vehicle.x, vehicle.laneY), vehicle.direction < 0 ? Math.PI : 0);
      continue;
    }

    if (vehicle.state === "driving") {
      vehicle.driveTimer = Math.max(0, (vehicle.driveTimer || 0) - dt);
      vehicle.stopTimer = Math.max(0, (vehicle.stopTimer || 0) - dt);
      if (vehicle.stopTimer <= 0) {
        vehicle.x += vehicle.direction * vehicle.speed * dt;
        if (vehicle.x >= vehicle.routeMax) {
          vehicle.x = vehicle.routeMax;
          vehicle.direction = -1;
          vehicle.stopTimer = 0.8 + Math.random() * 1.8;
        } else if (vehicle.x <= vehicle.routeMin) {
          vehicle.x = vehicle.routeMin;
          vehicle.direction = 1;
          vehicle.stopTimer = 0.8 + Math.random() * 1.8;
        }
      }
      if (vehicle.driveTimer <= 0) {
        vehicle.state = "parked";
        vehicle.parkTimer = 10 + Math.random() * 20;
        vehicle.stopTimer = 0;
        if (owner.drivingVehicle === vehicle) {
          const exitX = vehicle.x + vehicle.direction * (vehicle.width * 0.5 + 0.5);
          releaseNPCFromVehicle(owner, exitX, 0.86);
          owner.aiState = "wandering";
          owner.thought = "Estaciona el coche y continúa a pie";
        }
      } else if (owner.drivingVehicle !== vehicle &&
          !owner.insideBuilding && owner.aiState === "wandering" &&
          Math.abs(owner.body.getPosition().x - vehicle.x) < 4.2) {
        seatNPCInVehicle(owner, vehicle, "driving", 0);
      }
    } else {
      vehicle.parkTimer = Math.max(0, (vehicle.parkTimer || 0) - dt);
      if (vehicle.parkTimer <= 0 && !owner.drivingVehicle &&
          !owner.insideBuilding && owner.aiState === "wandering" &&
          Math.abs(owner.body.getPosition().x - vehicle.x) < 4.2) {
        vehicle.state = "driving";
        vehicle.driveTimer = 12 + Math.random() * 20;
        vehicle.direction = owner.body.getPosition().x <= vehicle.x ? -1 : 1;
        seatNPCInVehicle(owner, vehicle, "driving", 0);
        owner.thought = "Vuelve a conducir su coche";
      }
    }

    vehicle.body.setTransform(V(vehicle.x, vehicle.laneY), vehicle.direction < 0 ? Math.PI : 0);
    vehicle.body.setLinearVelocity(V(
      vehicle.state === "driving" && vehicle.stopTimer <= 0
        ? vehicle.direction * vehicle.speed : 0, 0
    ));
    if (owner.drivingVehicle === vehicle) {
      seatNPCInVehicle(owner, vehicle, "driving", 0);
    }
  }

  const truck = entries.find(entry =>
    entry && entry.kind === "vehicle" && entry.vehicleType === "firetruck" && !entry.removed
  );
  if (!truck || !fireStation) return;

  // El camión sale cuando un bombero encuentra un foco atendible.
  if (!truck.targetGroup) {
    const availableCrew = entries.filter(person =>
      person && person.kind === "npc" && !person.dead && !person.removed &&
      person.job === "Bombero" && person.fireResponseTarget &&
      person.fireResponseNode && !person.fireResponseNode.removed &&
      Math.max(person.fireResponseNode.surfaceFireIntensity || 0,
        person.fireResponseNode.fireIntensity || 0) > 0.12 &&
      (!person.fireTruck || person.fireTruck === truck)
    );
    if (availableCrew.length) {
      truck.crew = availableCrew;
      truck.driver = availableCrew[0] || null;
      truck.targetGroup = availableCrew[0].fireResponseTarget;
      truck.targetNode = availableCrew[0].fireResponseNode;
      truck.state = "responding";
      for (let i = 0; i < truck.crew.length; i++) {
        const firefighter = truck.crew[i];
        firefighter.fireTruck = truck;
        seatNPCInVehicle(firefighter, truck, "riding-firetruck", i);
        firefighter.thought = i === 0
          ? "Conduce el camión hacia el incendio"
          : "Viaja en el camión para atender el incendio";
      }
    }
  }

  if (truck.targetGroup) {
    const lead = (truck.crew || []).find(person =>
      person && !person.dead && !person.removed &&
      person.fireResponseTarget === truck.targetGroup &&
      person.fireResponseNode && !person.fireResponseNode.removed
    );
    if (lead) truck.targetNode = lead.fireResponseNode;
    const node = truck.targetNode;
    const group = truck.targetGroup;
    const intensity = node && !node.removed
      ? Math.max(node.surfaceFireIntensity || 0, node.fireIntensity || 0) : 0;
    if (!group || !group.structure || group.structure.removed ||
        !node || node.removed || intensity <= 0.12) {
      truck.targetGroup = null;
      truck.targetNode = null;
      truck.destinationX = truck.homeX;
      truck.state = "returning";
    } else {
      const targetX = node.x < group.centerX
        ? group.x - truck.width * 0.55
        : group.x + group.width + truck.width * 0.55;
      truck.destinationX = targetX;
      const dx = targetX - truck.x;
      if (Math.abs(dx) > 0.72) {
        truck.state = "responding";
        truck.direction = Math.sign(dx);
        truck.x += truck.direction * Math.min(Math.abs(dx), truck.speed * dt);
      } else {
        truck.state = "fighting";
        truck.x = targetX;
        suppressFireAtNode(node, dt);
      }
    }
  } else if (truck.state !== "stationed") {
    truck.state = "returning";
    const dx = truck.homeX - truck.x;
    if (Math.abs(dx) > 0.35) {
      truck.direction = Math.sign(dx);
      truck.x += truck.direction * Math.min(Math.abs(dx), truck.speed * dt);
    } else {
      truck.x = truck.homeX;
      truck.state = "stationed";
      for (let i = 0; i < (truck.crew || []).length; i++) {
        const firefighter = truck.crew[i];
        if (!firefighter || firefighter.dead || firefighter.removed) continue;
        firefighter.fireTruck = null;
        firefighter.fireResponseTarget = null;
        firefighter.fireResponseNode = null;
        releaseNPCFromVehicle(
          firefighter,
          fireStation.centerX + (i - (truck.crew.length - 1) * 0.5) * 0.32,
          0.86
        );
        firefighter.insideBuilding = fireStation;
        firefighter.aiState = "working";
        firefighter.thought = "Regresa a la estación de bomberos";
      }
      truck.crew = [];
      truck.driver = null;
    }
  }

  truck.body.setTransform(V(truck.x, truck.laneY), truck.direction < 0 ? Math.PI : 0);
  truck.body.setLinearVelocity(V(
    truck.state === "responding" || truck.state === "returning"
      ? truck.direction * truck.speed : 0, 0
  ));
  for (let i = 0; i < (truck.crew || []).length; i++) {
    const firefighter = truck.crew[i];
    if (firefighter && !firefighter.dead && !firefighter.removed) {
      seatNPCInVehicle(firefighter, truck, "riding-firetruck", i);
    }
  }
}

function createCemeterySite() {
  cemeterySite = { left: 22.5, baseY: 0, initialWidth: 8.8 };
  cemeteryGraves = [];
}

function reserveCemeteryGrave(person) {
  if (!cemeterySite) createCemeterySite();
  const spacing = 1.02;
  const x = cemeterySite.left + 1.05 + cemeteryGraves.length * spacing;
  const grave = {
    x,
    y: cemeterySite.baseY,
    name: person.name || "Vecino",
    age: Math.max(0, Math.floor(person.ageYears || 0)),
    reason: person.deathReason || "Fallecimiento",
    initials: (person.name || "V").split(/\s+/).map(part => part[0] || "").slice(0, 2).join("").toUpperCase()
  };
  cemeteryGraves.push(grave);
  return grave;
}

function drawCemetery() {
  if (activeWorld !== "city" || !cemeterySite) return;
  const left = cemeterySite.left;
  const right = Math.max(left + cemeterySite.initialWidth,
    cemeteryGraves.length ? cemeteryGraves[cemeteryGraves.length - 1].x + 1.2 : left + cemeterySite.initialWidth);
  const top = 2.15;
  const a = worldToScreen(left, top);
  const b = worldToScreen(right, cemeterySite.baseY);
  ctx.save();
  ctx.fillStyle = "rgba(91, 119, 82, 0.24)";
  ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);

  // Cercado bajo con una entrada abierta en el extremo izquierdo.
  ctx.strokeStyle = "#59675b";
  ctx.lineWidth = Math.max(1, view.scale * 0.045);
  const fenceY1 = worldToScreen(left + 0.55, 0.62);
  const fenceY2 = worldToScreen(right - 0.12, 0.62);
  const fenceTop1 = worldToScreen(left + 0.55, 1.25);
  const fenceTop2 = worldToScreen(right - 0.12, 1.25);
  ctx.beginPath();
  ctx.moveTo(fenceY1.x, fenceY1.y); ctx.lineTo(fenceY2.x, fenceY2.y);
  ctx.moveTo(fenceTop1.x, fenceTop1.y); ctx.lineTo(fenceTop2.x, fenceTop2.y);
  ctx.stroke();
  for (let x = left + 0.65; x < right; x += 1.05) {
    const low = worldToScreen(x, 0.5), high = worldToScreen(x, 1.37);
    ctx.beginPath(); ctx.moveTo(low.x, low.y); ctx.lineTo(high.x, high.y); ctx.stroke();
  }

  const sign = worldToScreen(left + 0.55, 1.78);
  ctx.fillStyle = "#3f5148";
  ctx.fillRect(sign.x - 4, sign.y - 13, 92, 23);
  ctx.fillStyle = "#f0eadb";
  ctx.font = "bold 10px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("CEMENTERIO", sign.x + 3, sign.y - 2);

  for (const grave of cemeteryGraves) {
    const base = worldToScreen(grave.x, 0.13);
    const topStone = worldToScreen(grave.x, 0.94);
    const width = Math.max(9, view.scale * 0.48);
    const height = Math.max(13, base.y - topStone.y);
    ctx.fillStyle = "rgba(52, 62, 54, 0.24)";
    ctx.beginPath();
    ctx.ellipse(base.x, base.y + 1, width * 0.78, Math.max(2, view.scale * 0.11), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#9ba5a2";
    ctx.strokeStyle = "#596663";
    ctx.lineWidth = Math.max(1, view.scale * 0.025);
    ctx.beginPath();
    ctx.roundRect(base.x - width * 0.5, topStone.y, width, height, [width * 0.35, width * 0.35, 2, 2]);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#4c5c58";
    ctx.font = "bold " + Math.max(6, view.scale * 0.22) + "px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(grave.initials, base.x, topStone.y + height * 0.48);
    ctx.fillStyle = "#e2e7df";
    ctx.font = Math.max(6, view.scale * 0.17) + "px system-ui, sans-serif";
    ctx.fillText(grave.name, base.x, topStone.y - 5);
  }
  ctx.restore();
}

function buildCity() {
  createCemeterySite();
  makeGround(0);
  const mainBuildings = [
    makeBuilding(7.2, 7, 6),
    makeBuilding(15.1, 4, 5)
  ];

  // Servicios públicos y comercios del barrio.
  policeStation = makeServiceBuilding(32.8, 2, 4, "police", "Comisaría");
  fireStation = makeServiceBuilding(62.2, 2, 4, "fire", "Estación de bomberos");
  const firstShop = makeServiceBuilding(38.0, 1, 3, "shop", "Tienda");
  const secondShop = makeServiceBuilding(42.1, 1, 3, "shop", "Tienda");
  const supermarket = makeServiceBuilding(46.2, 2, 4, "supermarket", "Supermercado");
  const bank = makeServiceBuilding(51.1, 2, 4, "bank", "Banco");
  citySchool = makeServiceBuilding(56.0, 2, 5, "school", "Escuela");

  const homes = [
    makeBuilding(-15.0, 1, 3, 0.9),
    makeBuilding(-10.3, 1, 3, 0.9),
    makeBuilding(-5.6, 1, 3, 0.9)
  ];
  const residents = [
    makeHomeResident(homes[0], "femenino"),
    makeHomeResident(homes[0], "masculino"),
    makeHomeResident(homes[1])
  ].filter(Boolean);
  if (residents.length >= 2) makeNPCFamily(residents[0], residents[1], homes[0]);

  // Empleados de cada servicio: solo los adultos pueden ocupar estos puestos.
  makeNPCWorker(mainBuildings[0], "Recepcionista");
  makeNPCWorker(mainBuildings[1], "Técnico de mantenimiento");
  if (policeStation) makeNPCWorker(policeStation, "Policía");
  if (fireStation) makeNPCWorker(fireStation, "Bombero");
  if (firstShop) makeNPCWorker(firstShop, "Comerciante");
  if (secondShop) makeNPCWorker(secondShop, "Comerciante");
  if (supermarket) {
    makeNPCWorker(supermarket, "Cajero/a");
    makeNPCWorker(supermarket, "Repositor/a");
  }
  if (bank) makeNPCWorker(bank, "Banquero/a");
  if (citySchool) {
    makeNPCWorker(citySchool, "Maestro/a");
    makeNPCWorker(citySchool, "Maestro/a");
  }

  if (fireStation) {
    const truckX = fireStation.centerX + fireStation.width * 0.5 + 1.9;
    fireStation.fireTruck = createCityVehicle(truckX, "firetruck");
  }

  const civilianDrivers = entries.filter(person =>
    person && person.kind === "npc" && !person.dead && !person.removed &&
    !person.isChild && (person.ageYears || 0) >= 18 &&
    !person.job && !person.workplace && !person.temporaryVisitor
  ).slice(0, 4);
  const parkedCarPositions = [-20.5, -11.5, 4.5, 48.5];
  civilianDrivers.forEach((driver, index) => {
    createCityVehicle(parkedCarPositions[index] ?? (-20 + index * 8), "car", driver, {
      direction: index % 2 === 0 ? 1 : -1
    });
  });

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
    const x = -25 + i * 6.3 + random() * 1.8;
    const width = (columns + 1) * 0.76;
    const cemeteryRight = cemeterySite ? cemeterySite.left + cemeterySite.initialWidth : -Infinity;
    if (cemeterySite && x < cemeteryRight + 1.0 && x + width + 1.0 > cemeterySite.left) continue;
    const overlapsService = buildingGroups.some(group =>
      group && group.serviceType && group.structure && !group.structure.removed &&
      x < group.x + group.width + 1.0 &&
      x + width + 1.0 > group.x
    );
    if (overlapsService) continue;
    const group = makeBuilding(x, floors, columns);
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
  citySchool = null;
  policeStation = null;
  fireStation = null;
  schoolIsOpen = false;
  schoolScheduleTimer = 18;
  npcMinorRelationshipTimer = 9;
  npcArrivalTimer = 16;
  cemeterySite = null;
  cemeteryGraves = [];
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
  fireEmberParticles = [];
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

    // Se captura la velocidad al comenzar el contacto, antes del solver de colisiones.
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

    // Colisiones de objetos físicos comunes contra estructuras. Los aviones no se
    // procesan aquí: este sistema cubre pruebas de carga y objetos de sandbox.
    if (a && b && a.kind === "crate" && (b.kind === "building" || b.kind === "ship")) {
      const manifold = contact.getWorldManifold ? contact.getWorldManifold() : null;
      pendingImpacts.push({ group: b.group || b, hit: b, impactor: a, point: manifold && manifold.points && manifold.points[0] });
    }
    if (b && a && b.kind === "crate" && (a.kind === "building" || a.kind === "ship")) {
      const manifold = contact.getWorldManifold ? contact.getWorldManifold() : null;
      pendingImpacts.push({ group: a.group || a, hit: a, impactor: b, point: manifold && manifold.points && manifold.points[0] });
    }

    // Any physical contact queues a brief, non-damaging visual collision effect and despawn.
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
    buildOcean();    document.querySelector("#scene-name").textContent = "MAR / ESCENARIO 01";
    activeSeaTool = "select";
    document.querySelectorAll("[data-sea-tool]").forEach(button => button.classList.toggle("active", button.dataset.seaTool === "select"));
    toast("Océano físico 2D cargado");
  }
  document.querySelectorAll("[data-world]").forEach(button => button.classList.toggle("active", button.dataset.world === type));
  updateCount();
  document.querySelector("#physics-status").textContent = "Planck + masa/resortes";
}

function damageBuilding(group, hit, impactor, point) {
  const structure = group && group.structure ? group.structure : hit && hit.softBody;
  if (!structure || structure.removed || !hit || hit.removed || !impactor || impactor.removed) return;
  const velocity = impactor.body.getLinearVelocity();
  const impactSpeed = Math.hypot(velocity.x, velocity.y);
  if (impactSpeed < 3.5) return;
  const p = point && Number.isFinite(point.x) && Number.isFinite(point.y)
    ? point
    : impactor.body.getPosition();
  let nearest = null;
  let nearestDistance = Infinity;
  for (const node of structure.nodes) {
    const distance = Math.hypot(node.x - p.x, node.y - p.y);
    if (distance < nearestDistance) { nearest = node; nearestDistance = distance; }
  }
  if (!nearest) return;
  const mass = Math.max(0.2, impactor.body.getMass ? impactor.body.getMass() : 1);
  const impactEnergy = 0.5 * mass * impactSpeed * impactSpeed;
  const severity = clamp(impactEnergy / 18, 0.65, 2.2);
  const radius = clamp(0.55 + severity * 0.28, 0.7, 1.2);
  const broken = softMatter.damageBodyAt(structure, nearest.x, nearest.y, radius);
  softMatter.applyRadialImpulse(nearest.x, nearest.y, radius * 1.25, clamp(impactSpeed * severity * 0.32, 2, 9), structure);
  if (broken) toast((hit.kind === "ship" ? "Daño en el casco · " : "Daño estructural · ") + broken + " conexiones afectadas");
}
function processImpacts() {
  if (!pendingImpacts.length) return;
  const unique = new Map();
  for (const hit of pendingImpacts) unique.set(hit.group || hit.hit, hit);
  pendingImpacts = [];
  for (const hit of unique.values()) damageBuilding(hit.group, hit.hit, hit.impactor, hit.point);
}

function processNPCImpacts() {
  const impacts = pendingNPCImpacts;
  pendingNPCImpacts = [];
  for (const impact of impacts) {
    const entry = impact.entry;
    if (!entry || entry.removed || entry.dead) continue;
    const peakY = Math.max(impact.peakY, entry.fallPeakY || impact.peakY);
    const drop = peakY - impact.impactY;
    const impactSpeed = Math.max(impact.impactSpeed, entry.maxDownwardSpeed || 0);
    if (drop >= 2.8 && impactSpeed >= 5.0) {
      killNPC(entry, "caída de gran altura");
    } else {
      entry.airborne = false;
      entry.fallPeakY = impact.impactY;
      entry.maxDownwardSpeed = 0;
    }
  }
}

function processPlaneCrashes() {
  if (!pendingPlaneCrashes.length) return;
  const unique = new Map();
  for (const crash of pendingPlaneCrashes) {
    if (crash.entry && !crash.entry.removed && !crash.entry.crashed) unique.set(crash.entry, crash);
  }
  pendingPlaneCrashes = [];
  for (const { entry, point } of unique.values()) {
    if (!entry || entry.removed || entry.crashed) continue;
    
    // Calcula dónde ocurrió exactamente el choque
    const position = point && Number.isFinite(point.x) && Number.isFinite(point.y)
      ? point
      : entry.body.getPosition();
    const velocity = entry.body.getLinearVelocity();
    const angle = entry.body.getAngle();
    const particles = [];
    
    // Genera el polvo y los escombros visuales iniciales
    for (let i = 0; i < 26; i++) {
      const direction = Math.random() * Math.PI * 2;
      const speed = 0.35 + Math.random() * 1.3;
      particles.push({
        x: position.x, y: position.y,
        vx: Math.cos(direction) * speed + velocity.x * 0.025,
        vy: Math.sin(direction) * speed + velocity.y * 0.025,
        age: 0, life: 0.2 + Math.random() * 0.22,
        radius: 0.045 + Math.random() * 0.07,
        smoke: true
      });
    }
    planeCrashEffects.push({ x: position.x, y: position.y, age: 0, flash: 0.16, particles, angle });

    // NUEVO: Romper e incendiar cualquier estructura en el punto del choque
    if (softMatter) {
      // 1. Rompe las conexiones físicas del edificio en un radio de 2.0
      softMatter.damageAt(position.x, position.y, 2.0, 1.5);
      
      // 2. Empuja violentamente los escombros hacia afuera
      softMatter.applyRadialImpulse(position.x, position.y, 3.5, 18);
      
      // 3. Aplica un pico de calor extremo en la zona
      softMatter.applyHeatAt(position.x, position.y, 2.5, 600);
      
      // 4. Inicia el fuego en todos los nodos estructurales inflamables cercanos
      softMatter.igniteAt(position.x, position.y, 2.0);
    }

    // NUEVO: Añadir fuego continuo a los restos del propio avión
    planeFireEffects.push({
      entry,
      x: position.x,
      y: position.y,
      angle,
      age: 0,
      life: 15,
      emitTimer: 0,
      particles: []
    });

    entry.crashed = true;
    entry.crashRemovalTimer = 0.35; 
    
    entry.body.setLinearVelocity(V(velocity.x * 0.18, velocity.y * 0.18));
    entry.body.setAngularVelocity(0);
    entry.body.setAwake(true);
    toast("Impacto de aeronave · Daños estructurales e incendio masivo");
  }
  updateCount();
}

function updatePlaneCrashEffects(dt) {
  for (const effect of planeCrashEffects) {
    effect.age += dt;
    effect.flash = Math.max(0, effect.flash - dt);
    for (const particle of effect.particles) {
      particle.age += dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vx *= Math.pow(particle.smoke ? 0.91 : 0.84, dt * 60);
      particle.vy = particle.vy * Math.pow(particle.smoke ? 0.93 : 0.86, dt * 60) - (particle.smoke ? 0.18 : 1.8) * dt;
      if (particle.smoke) particle.radius += dt * 0.055;
    }
  }
  planeCrashEffects = planeCrashEffects.filter(effect =>
    effect.particles.some(particle => particle.age < particle.life)
  );

  let removedPlanes = 0;
  for (const entry of entries) {
    if (entry.kind !== "plane" || !entry.crashed || entry.removed ||
        !Number.isFinite(entry.crashRemovalTimer)) continue;
    entry.crashRemovalTimer -= dt;
    if (entry.crashRemovalTimer > 0) continue;
    entry.removed = true;
    if (entry.softBody) softMatter.removeBody(entry.softBody);
    if (world && entry.body) world.destroyBody(entry.body);
    if (entry.group) entry.group.parts = entry.group.parts.filter(part => part !== entry);
    if (selected === entry) {
      selected = null;
      showSelection(null);
    }
    removedPlanes++;
  }
  if (removedPlanes) {
    entries = entries.filter(entry => !entry.removed);
    updateCount();
  }

  for (const effect of planeFireEffects) {
    const entry = effect.entry;
    if (!entry || entry.removed || entry.fireExtinguished) {
      effect.age = effect.life;
      continue;
    }
    effect.age += dt;
    const position = entry.body.getPosition();
    effect.x = position.x;
    effect.y = position.y;
    effect.angle = entry.body.getAngle();
    effect.emitTimer -= dt;
    if (effect.emitTimer <= 0) {
      const air = atmosphere ? atmosphere.windAt(position.x, position.y) : { x: 0, y: 0 };
      effect.particles.push({
        x: position.x + (Math.random() - 0.5) * 0.85,
        y: position.y + 0.2 + Math.random() * 0.22,
        vx: air.x * 0.035 + (Math.random() - 0.5) * 0.12,
        vy: 0.28 + Math.random() * 0.28,
        radius: 0.09 + Math.random() * 0.09,
        age: 0, life: 2.2 + Math.random() * 1.2
      });
      effect.emitTimer = 0.16;
    }
    for (const particle of effect.particles) {
      particle.age += dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 0.08 * dt;
      particle.radius += dt * 0.045;
    }
    effect.particles = effect.particles.filter(particle => particle.age < particle.life);
  }
  planeFireEffects = planeFireEffects.filter(effect =>
    effect.age < effect.life && effect.entry && !effect.entry.removed && !effect.entry.fireExtinguished
  );
}

function drawPlaneCrashEffects() {
  for (const effect of planeCrashEffects) {
    if (effect.flash > 0) {
      const p = worldToScreen(effect.x, effect.y);
      const progress = 1 - effect.flash / 0.2;
      ctx.save();
      ctx.globalAlpha = effect.flash / 0.2;
      ctx.fillStyle = "#edf1f3";
      ctx.beginPath();
      ctx.arc(p.x, p.y, (0.2 + progress * 1.15) * view.scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = (1 - progress) * 0.72;
      ctx.strokeStyle = "#9aa4aa";
      ctx.lineWidth = Math.max(2, view.scale * 0.055);
      ctx.beginPath();
      ctx.arc(p.x, p.y, (0.3 + progress * 1.65) * view.scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    for (const particle of effect.particles) {
      const fade = Math.max(0, 1 - particle.age / particle.life);
      if (fade <= 0) continue;
      const p = worldToScreen(particle.x, particle.y);
      ctx.save();
      ctx.globalAlpha = fade * 0.48;
      ctx.fillStyle = "#62676b";
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(1, particle.radius * view.scale), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // Flames and smoke are visual-only and stay attached to the crashed aircraft.
  for (const effect of planeFireEffects) {
    const entry = effect.entry;
    if (!entry || entry.removed || entry.fireExtinguished) continue;
    const p = worldToScreen(effect.x, effect.y);
    const flicker = 0.82 + Math.sin(effect.age * 18) * 0.13 + Math.sin(effect.age * 31) * 0.05;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(-(effect.angle || 0));    const flameSize = Math.max(3, view.scale * 0.16);
    for (let i = 0; i < 3; i++) {
      const offset = (i - 1) * flameSize * 1.05;
      ctx.globalAlpha = 0.86;
      ctx.fillStyle = "#e66b35";
      ctx.beginPath();
      ctx.ellipse(offset, -flameSize * 0.17, flameSize * 0.48, flameSize * flicker, -0.18 * i, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffc15c";
      ctx.beginPath();
      ctx.ellipse(offset, -flameSize * 0.22, flameSize * 0.22, flameSize * 0.62 * flicker, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    for (const particle of effect.particles) {
      const fade = Math.max(0, 1 - particle.age / particle.life);
      const smokePoint = worldToScreen(particle.x, particle.y);
      ctx.save();
      ctx.globalAlpha = fade * 0.34;
      ctx.fillStyle = "#515b61";
      ctx.beginPath();
      ctx.arc(smokePoint.x, smokePoint.y, Math.max(2, particle.radius * view.scale), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
}

function extinguishPlaneFires() {
  let extinguished = 0;
  for (const effect of planeFireEffects) {
    if (effect.entry && !effect.entry.removed && !effect.entry.fireExtinguished) {
      effect.entry.fireExtinguished = true;
      extinguished++;
    }
  }
  planeFireEffects = [];
  toast(extinguished ? "Fuegos de aeronave extinguidos" : "No hay fuegos de aeronave activos");
}

function repairBuildings() {
  let repaired = 0;
  let sealedShips = 0;
  for (const entry of entries) {
    if (!entry.softBody) continue;
    softMatter.repairBody(entry.softBody);
    if (entry.kind === "ship") {
      if (ocean) ocean.repair(entry);
      sealedShips++;
    } else if (entry.kind === "building") repaired++;
  }
  syncSoftStructures();
  toast(repaired || sealedShips ? "Reparación completada · " + sealedShips + " cascos y " + repaired + " edificios restaurados" : "No hay estructuras que reparar");
}

function showSelection(entry) {
  const empty = document.querySelector("#inspector-empty");
  const content = document.querySelector("#inspector-content");
  empty.hidden = !!entry;
  content.hidden = !entry;
  document.querySelector("#selection-name").textContent = entry ? entry.label : "Ninguno";
  document.querySelector("#selection-detail").textContent = entry
    ? (entry.kind === "building" && entry.softBody
      ? "Concreto armado · " + entry.softBody.visual.frameCols.length + " ejes de acero ocultos"
      : "Tipo: " + entry.kind)
    : "Selecciona un objeto del mundo";
  if (entry) {
    document.querySelector("#inspect-name").textContent = entry.label;
    updateInspector();
  }
}

function updateInspector() {
  if (!selected || selected.removed) return;
  const p = selected.body.getPosition();
  document.querySelector("#pos-x").textContent = p.x.toFixed(2);
  document.querySelector("#pos-y").textContent = p.y.toFixed(2);
  const v = selected.body.getLinearVelocity();
  const moving = Math.hypot(v.x, v.y) > 0.25;
  const state = document.querySelector("#object-state");
  state.textContent = moving ? "En movimiento" : "En reposo";
  if (selected.kind === "ship" && selected.compartments) {
    const flooded = selected.compartments.reduce((sum, c) => sum + c.water, 0) / selected.compartments.length;
    document.querySelector("#selection-detail").textContent = "Inundación: " + Math.round(flooded * 100) + "% · Vías abiertas: " + selected.compartments.filter(c => c.leak > 0).length;
    document.querySelector("#flood-readout").textContent = Math.round(flooded * 100) + "%";
  } else if (selected.kind === "plane") {
    const burning = selected.crashed && !selected.fireExtinguished &&
      planeFireEffects.some(effect => effect.entry === selected);
    document.querySelector("#selection-detail").textContent = !selected.crashed
      ? "Aeronave · sin daños"
      : (burning ? "Accidente · fuego localizado" : "Accidente · fuego extinguido");
    state.textContent = selected.crashed ? (burning ? "Fuego localizado" : "Aeronave accidentada") : state.textContent;
  } else if (selected.kind === "npc") {
    const states = {
      wandering: "Explorando", approach: "Buscando entrada", inside: "Dentro del edificio",
      working: "Trabajando", "responding-fire": "Acudiendo a un incendio",
      firefighting: "Apagando un incendio", repairing: "Reparando un edificio",
      stairs: "Usando escaleras", leaving: "Saliendo", evacuating: "Evacuando",
      flee: "Alejándose del peligro", falling: "Cayendo", dead: "Sin vida",
      covering: "Protegiéndose del terremoto", "seeking-safety": "Buscando una zona abierta",
      safe: "En una zona segura"
    };
    const lastMemory = (selected.memory || []).filter(memory => memory.age < memory.ttl)
      .sort((a, b) => a.age - b.age)[0];
    document.querySelector("#selection-detail").textContent =
      (selected.dead ? "Sin vida" : (states[selected.aiState] || "Decidiendo")) +
      " · Género: " + (selected.gender || "no especificado") +
      (Number.isFinite(selected.ageYears) ? " · Edad: " + Math.floor(selected.ageYears) + " años" : "") +
      (selected.homeLabel ? " · Vive en: " + selected.homeLabel : "") +
      " · Ánimo: " + (selected.mood || "tranquilo") +
      " · Personalidad: " + (selected.personality || "normal") +
      " · Recuerdos: " + (selected.memory || []).length +
      (lastMemory ? " · Recuerda: " + lastMemory.detail : "") +
      " · Pensamiento: " + (selected.thought || "Decidiendo") +
      " · Salud: " + Math.round(selected.health) + "%";
  }
  state.className = moving ? "" : "good";
  document.querySelector("#coordinates").textContent = "X: " + p.x.toFixed(1) + " · Y: " + p.y.toFixed(1);
}

function pointInside(entry, point) {
  const p = entry.body.getPosition();
  const angle = entry.body.getAngle();
  const dx = point.x - p.x;
  const dy = point.y - p.y;
  const localX = dx * Math.cos(angle) + dy * Math.sin(angle);
  const localY = -dx * Math.sin(angle) + dy * Math.cos(angle);
  return Math.abs(localX) <= entry.width / 2 + 0.12 && Math.abs(localY) <= entry.height / 2 + 0.12;
}

function pickEntry(point) {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (!entry.removed && pointInside(entry, point)) return entry;
  }
  return null;
}

function removeSelected() {
  if (!selected) return;
  const entry = selected;
  entry.removed = true;
  if (entry.softBody) softMatter.removeBody(entry.softBody);
  world.destroyBody(entry.body);
  entries = entries.filter(item => item !== entry);
  if (entry.group) entry.group.parts = entry.group.parts.filter(item => item !== entry);
  selected = null;
  showSelection(null);
  updateCount();
  toast("Elemento eliminado");
}

function spawn(type) {
  let entry;
  if (type === "building") {
    const group = makeBuilding(view.x + 5, 5, 5);
    entry = group.parts[0];
  } else if (type === "plane") {
    entry = makePlane(view.x - 8, view.y + 2.5);
  } else if (type === "ship") {
    entry = makeShip(view.x, activeWorld === "ocean" ? 2.5 : 4.5);
  } else if (type === "npc") {
    entry = makeNPC(view.x, 0.86);
    if (activeWorld === "city") {
      const home = makeBuilding(view.x - 1.52, 1, 3);
      if (!assignNPCToHome(entry, home)) toast("Persona creada · no se pudo asignar una casa");
    }
  } else if (type === "soft") {
    if (activeWorld === "ocean") softMatter.createFloatingMesh(view.x + 1, Math.max(0.2, ocean ? ocean.seaLevel + 0.25 : 0.25));
    else softMatter.createSoilPatch(view.x - 1, 0.5, 8, 4);
    updateCount();
    toast(activeWorld === "ocean" ? "Malla flexible de prueba creada" : "Terreno de partículas creado");
    return;
  } else {
    entry = makeCrate(view.x, view.y + 3.5);
  }
  if (!entry) {
    toast("No se pudo crear el objeto: límite de estructuras");
    return;
  }
  selected = entry;
  showSelection(selected);
  toast("Añadido: " + entry.label);
}

function resize() {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  viewWidth = rect.width;
  viewHeight = rect.height;
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function drawBackground() {
  const night = activeWorld === "city" && isWorldNight();
  const hour = getWorldHour();
  const twilight = activeWorld === "city" &&
    ((hour >= 5 && hour < 7) || (hour >= 17 && hour < 19));
  const gradient = ctx.createLinearGradient(0, 0, 0, viewHeight);
  if (activeWorld === "ocean") {
    gradient.addColorStop(0, "#78aabd");
    gradient.addColorStop(0.58, "#b8d3d5");
    gradient.addColorStop(1, "#dce7df");
  } else {
    gradient.addColorStop(0, night ? "#101b38" : twilight ? "#bd806e" : "#79a9bf");
    gradient.addColorStop(0.62, night ? "#34445e" : twilight ? "#e2ad83" : "#b8d1d4");
    gradient.addColorStop(1, night ? "#647080" : twilight ? "#d8b99a" : "#e0e3d7");
  }
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, viewWidth, viewHeight);
  const celestialX = viewWidth * 0.78;
  const celestialY = viewHeight * 0.16;
  const glow = ctx.createRadialGradient(celestialX, celestialY, 3,
    celestialX, celestialY, viewWidth * 0.22);
  glow.addColorStop(0, night ? "rgba(160,190,255,0.17)" : "rgba(255,246,211,0.30)");
  glow.addColorStop(1, "rgba(255,246,211,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, viewWidth, viewHeight * 0.55);
  ctx.save();
  ctx.fillStyle = night ? "#e8edff" : "#ffe7a1";
  ctx.shadowColor = night ? "#a9c3ff" : "#ffe6a0";
  ctx.shadowBlur = night ? 18 : 22;
  ctx.beginPath();
  ctx.arc(celestialX, celestialY, Math.max(7, view.scale * 0.34), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  if (night) {
    ctx.save();
    ctx.fillStyle = "rgba(238,244,255,0.78)";
    for (let i = 0; i < 48; i++) {
      const x = (i * 83.17 + 19) % Math.max(1, viewWidth);
      const y = (i * 47.31 + 13) % Math.max(1, viewHeight * 0.48);
      ctx.globalAlpha = 0.35 + ((i * 7) % 10) / 16;
      ctx.fillRect(x, y, 1.5, 1.5);
    }
    ctx.restore();
  }
  if (activeWorld === "city") {
    if (night) {
      ctx.fillStyle = "rgba(255,221,130,0.12)";
      for (const group of buildingGroups) {
        if (!group || !group.structure || group.structure.removed) continue;
        const p = worldToScreen(group.centerX, group.height * 0.52);
        ctx.fillRect(p.x - 3, p.y - 5, 6, 9);
      }
      ctx.fillStyle = "rgba(255,231,160,0.16)";
      ctx.fillRect(0, viewHeight * 0.68, viewWidth, viewHeight * 0.32);
    }
    const horizon = viewHeight * 0.68;
    if (landMapStyle === "hills" || landMapStyle === "valley") {
      ctx.fillStyle = landMapStyle === "hills" ? "rgba(74,125,88,0.46)" : "rgba(82,139,112,0.42)";
      ctx.beginPath(); ctx.moveTo(0, horizon + 25);
      for (let x = 0; x <= viewWidth + 16; x += 16) {
        const wx = (x - viewWidth / 2) / view.scale + view.x;
        const wave = Math.sin(wx * 0.19) * 34 + Math.sin(wx * 0.07 + 1.3) * 50;
        const y = horizon - (landMapStyle === "valley" ? Math.abs(wave) * 0.65 : wave);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(viewWidth, viewHeight); ctx.lineTo(0, viewHeight); ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = "rgba(70,105,116,0.17)";
    if (landMapStyle === "city") {
      for (let i = 0; i < 18; i++) {
        const x = ((i * 137 - view.x * 9) % (viewWidth + 100) + viewWidth + 100) % (viewWidth + 100) - 50;
        const h = 24 + (i * 29 % 65);
        ctx.fillRect(x, horizon - h, 38 + (i % 3) * 14, h);
      }
    }
  } else {
    ctx.fillStyle = "rgba(255,255,255,0.18)";
    for (let i = 0; i < 5; i++) {
      const x = (i * 191 + 70 - view.x * 5) % (viewWidth + 160);
      const y = viewHeight * (0.18 + (i % 3) * 0.09);
      ctx.beginPath(); ctx.ellipse(x, y, 42, 7, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(x + 18, y - 5, 25, 9, 0, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.strokeStyle = "rgba(35,75,91,0.055)";
  ctx.lineWidth = 1;
  const spacing = view.scale;
  const firstX = ((viewWidth / 2 - view.x * spacing) % spacing + spacing) % spacing;
  for (let x = firstX; x < viewWidth; x += spacing) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, viewHeight); ctx.stroke();
  }
}
function drawGround() {
  const groundY = (activeWorld === "ocean" ? -8 : 0) + (activeWorld === "city" && currentGroundMotion ? currentGroundMotion.y : 0);
  const p = worldToScreen(0, groundY);
  const ground = ctx.createLinearGradient(0, p.y, 0, viewHeight);
  if (activeWorld === "ocean") {
    ground.addColorStop(0, "#82765f"); ground.addColorStop(1, "#4d5149");
  } else {
    ground.addColorStop(0, "#78866b"); ground.addColorStop(1, "#4b5a4e");
  }
  ctx.fillStyle = ground;
  ctx.fillRect(0, p.y, viewWidth, viewHeight - p.y + 2);
  ctx.fillStyle = activeWorld === "ocean" ? "#b0a080" : "#a7aa8a";
  ctx.fillRect(0, p.y, viewWidth, Math.max(3, view.scale * 0.12));
  if (activeWorld === "city") {
    if (landMapStyle === "desert") {
      ctx.fillStyle = "#b99a68"; ctx.fillRect(0, p.y, viewWidth, viewHeight - p.y);
      ctx.fillStyle = "rgba(235,204,143,0.6)";
      for (let i = 0; i < 10; i++) {
        const x = ((i * 173 - view.x * 4) % (viewWidth + 100) + viewWidth + 100) % (viewWidth + 100);
        ctx.beginPath(); ctx.ellipse(x, p.y + 12, 32 + (i % 3) * 14, 7, 0, Math.PI, 0); ctx.fill();
      }
    }
    const roadY = p.y + 12;
    ctx.fillStyle = "#59636a";
    ctx.fillRect(0, roadY, viewWidth, Math.max(32, view.scale * 1.45));
    ctx.fillStyle = "rgba(232,224,190,0.72)";
    ctx.fillRect(0, roadY + Math.max(15, view.scale * 0.68), viewWidth, 2);
    ctx.fillStyle = "rgba(235,237,224,0.55)";
    const dash = Math.max(18, view.scale * 0.7);
    const offset = ((view.x * view.scale * 0.4) % (dash * 2));
    for (let x = -dash * 2 - offset; x < viewWidth; x += dash * 2) ctx.fillRect(x, roadY + Math.max(15, view.scale * 0.68), dash, 2);
  } else {
    ctx.fillStyle = "rgba(41,54,48,0.48)";
    for (let i = 0; i < 34; i++) {
      const x = ((i * 97 - view.x * 1.8) % (viewWidth + 90) + viewWidth + 90) % (viewWidth + 90) - 45;
      const rockW = 5 + (i * 13 % 18);
      ctx.beginPath(); ctx.ellipse(x, p.y - 2, rockW, 3 + (i % 4), 0, Math.PI, 0); ctx.fill();
      if (i % 3 === 0) {
        ctx.strokeStyle = "rgba(58,103,84,0.8)"; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(x, p.y - 2); ctx.quadraticCurveTo(x - 8, p.y - 20, x - 4, p.y - 28); ctx.moveTo(x, p.y - 2); ctx.quadraticCurveTo(x + 8, p.y - 16, x + 5, p.y - 24); ctx.stroke();
      }
    }
  }
}

function drawEarthquakeFocus() {
  if (activeWorld !== "city" || !earthquakeEvent) return;
  const event = earthquakeEvent;
  const groundMotion = currentGroundMotion && currentGroundMotion.at ? currentGroundMotion.at(event.epicenterX) : null;
  const surface = worldToScreen(event.epicenterX, groundMotion ? groundMotion.y : 0);
  const depthRatio = Math.sqrt(event.depthKm / 700);
  const focus = { x: surface.x, y: Math.min(viewHeight - 28, surface.y + 24 + depthRatio * viewHeight * 0.42) };
  ctx.save();
  ctx.setLineDash([5, 5]);
  ctx.strokeStyle = "rgba(255,220,128,0.72)";
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(surface.x, surface.y); ctx.lineTo(focus.x, focus.y); ctx.stroke();
  ctx.setLineDash([]);
  const waveRadius = 18 + event.elapsed * 46;
  ctx.strokeStyle = "rgba(255,220,128,0.42)";
  ctx.lineWidth = 2;
  for (let ring = 0; ring < 2; ring++) {
    const radius = waveRadius - ring * 34;
    if (radius > 0) { ctx.globalAlpha = Math.max(0.12, 0.55 - ring * 0.18); ctx.beginPath(); ctx.arc(focus.x, focus.y, radius, 0, Math.PI * 2); ctx.stroke(); }
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#ffd36a"; ctx.beginPath(); ctx.arc(surface.x, surface.y, 5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#ffb84c"; ctx.beginPath(); ctx.arc(focus.x, focus.y, 6, 0, Math.PI * 2); ctx.fill();
  ctx.font = "bold 10px system-ui"; ctx.textAlign = "left";
  ctx.fillStyle = "#fff0c8"; ctx.fillText("EPICENTRO", surface.x + 9, surface.y - 9);
  ctx.fillStyle = "#ffe0a3"; ctx.fillText("HIPOCENTRO · " + event.depthKm + " km", focus.x + 10, focus.y + 4);
  ctx.restore();
}

function drawWater(time) {
  if (activeWorld !== "ocean" || !ocean) return;
  ocean.draw(ctx, viewWidth, viewHeight, view, view.scale, worldToScreen, time);
}

function drawEntry(entry) {
  if (entry.removed || entry.softBody || entry.buried ||
      (entry.kind === "npc" && entry.drivingVehicle)) return;
  const p = entry.body.getPosition();
  const screen = worldToScreen(p.x, p.y);
  const angle = entry.body.getAngle();
  const w = entry.width * view.scale;
  const h = entry.height * view.scale;
  ctx.save();
  ctx.translate(screen.x, screen.y);
  ctx.rotate(-angle);
  if (entry.kind === "plane") {
    ctx.fillStyle = entry.crashed ? "#69727a" : "#f2f4f1";
    ctx.strokeStyle = entry.crashed ? "#29343b" : "#42596b";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-w * 0.49, 0);
    ctx.lineTo(-w * 0.38, -h * 0.18);
    ctx.lineTo(w * 0.38, -h * 0.18);
    ctx.lineTo(w * 0.49, 0);
    ctx.lineTo(w * 0.37, h * 0.18);
    ctx.lineTo(-w * 0.4, h * 0.18);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#4c91b5";
    ctx.beginPath();
    ctx.moveTo(-w * 0.12, -h * 0.08);
    ctx.lineTo(w * 0.08, -h * 0.95);
    ctx.lineTo(w * 0.2, -h * 0.95);
    ctx.lineTo(w * 0.12, -h * 0.06);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-w * 0.32, -h * 0.12);
    ctx.lineTo(-w * 0.43, -h * 0.65);
    ctx.lineTo(-w * 0.32, -h * 0.65);
    ctx.lineTo(-w * 0.17, -h * 0.12);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#314b5d";
    ctx.beginPath(); ctx.arc(w * 0.27, 0, h * 0.1, 0, Math.PI * 2); ctx.fill();
  } else if (entry.kind === "ship") {
    ctx.fillStyle = entry.color || "#314d63";
    ctx.strokeStyle = "#e5eef0";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-w * 0.5, -h * 0.03);
    ctx.lineTo(w * 0.5, -h * 0.03);
    ctx.lineTo(w * 0.38, h * 0.28);
    ctx.lineTo(-w * 0.36, h * 0.28);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#e7e3d8";
    ctx.fillRect(-w * 0.24, -h * 0.58, w * 0.49, h * 0.53);
    ctx.fillStyle = "#7db1c5";
    ctx.fillRect(-w * 0.13, -h * 0.48, w * 0.1, h * 0.16);
    ctx.fillRect(w * 0.02, -h * 0.48, w * 0.1, h * 0.16);
    ctx.fillStyle = "#d4d9d8";
    ctx.fillRect(-w * 0.34, -h * 0.3, w * 0.15, h * 0.27);
    ctx.fillStyle = "#b8c3c4";
    ctx.fillRect(-w * 0.28, -h * 0.68, w * 0.12, h * 0.2);
    ctx.fillRect(w * 0.11, -h * 0.68, w * 0.12, h * 0.2);
    ctx.fillStyle = "#f0eee4";
    for (let i = 0; i < 7; i++) ctx.fillRect(-w * 0.22 + i * w * 0.066, -h * 0.48, Math.max(2, w * 0.028), h * 0.09);
    ctx.fillStyle = entry.material === "wood" ? "#4d382a" : "#a94f43";
    ctx.fillRect(-w * 0.39, h * 0.2, w * 0.77, h * 0.055);
    if (entry.material === "wood") {
      ctx.strokeStyle = "rgba(229,190,139,0.5)"; ctx.lineWidth = 1;
      for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.moveTo(-w * 0.34, h * (0.015 + i * 0.038)); ctx.lineTo(w * 0.31, h * (0.015 + i * 0.038)); ctx.stroke(); }
    }
    if (entry.compartments) {
      for (const compartment of entry.compartments) {
        const fill = clamp(compartment.water, 0, 1);
        const cx = compartment.x / 2.65 * (w * 0.4);
        if (fill > 0.01) {
          ctx.fillStyle = "rgba(46,151,194,0.82)";
          ctx.fillRect(cx - w * 0.075, h * 0.16 - h * 0.16 * fill, w * 0.15, h * 0.16 * fill);
        }
        if (compartment.hole) {
          ctx.fillStyle = "#182b35";
          ctx.beginPath(); ctx.arc(cx, h * 0.19, Math.max(2, view.scale * 0.07), 0, Math.PI * 2); ctx.fill();
        }
      }
      if (entry.rustFactor > 0) {
        const rustAlpha = entry.rustFactor * 0.34;
        ctx.fillStyle = `rgba(153,91,52,${rustAlpha})`;
        for (let i = 0; i < 7; i++) {
          const rx = -w * 0.34 + i * w * 0.105;
          ctx.beginPath(); ctx.ellipse(rx, h * (0.12 + (i % 2) * 0.035), w * 0.035, h * 0.018, 0, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = `rgba(76,115,78,${rustAlpha * 0.65})`;
        ctx.fillRect(-w * 0.32, h * 0.245, w * 0.62, h * 0.025);
      }
    }
  } else if (entry.kind === "vehicle") {
    const isTruck = entry.vehicleType === "firetruck";
    const chassis = entry.color || (isTruck ? "#c83d35" : "#397b9d");
    ctx.fillStyle = "#202a30";
    for (const wheelX of [-w * 0.31, w * 0.31]) {
      ctx.beginPath();
      ctx.arc(wheelX, h * 0.29, Math.max(3, h * 0.19), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#aeb9bd";
      ctx.beginPath();
      ctx.arc(wheelX, h * 0.29, Math.max(1.5, h * 0.075), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#202a30";
    }
    ctx.fillStyle = chassis;
    ctx.strokeStyle = "#263a45";
    ctx.lineWidth = Math.max(1, view.scale * 0.025);
    ctx.beginPath();
    ctx.roundRect(-w * 0.49, -h * 0.12, w * 0.98, h * 0.42, Math.max(3, h * 0.11));
    ctx.fill(); ctx.stroke();
    if (isTruck) {
      ctx.fillStyle = "#e7e8df";
      ctx.fillRect(-w * 0.24, -h * 0.38, w * 0.47, h * 0.27);
      ctx.fillStyle = "#b9d8e2";
      ctx.fillRect(-w * 0.18, -h * 0.34, w * 0.13, h * 0.15);
      ctx.fillRect(-w * 0.02, -h * 0.34, w * 0.17, h * 0.15);
      ctx.fillStyle = "#f1c84d";
      ctx.fillRect(-w * 0.48, h * 0.02, w * 0.94, h * 0.075);
      ctx.fillStyle = "#343e45";
      ctx.fillRect(w * 0.13, -h * 0.3, w * 0.28, h * 0.14);
      ctx.fillStyle = "#f1f5f5";
      ctx.font = "bold " + Math.max(5, h * 0.17) + "px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("BOMBEROS", -w * 0.07, h * 0.01, w * 0.42);
      ctx.fillStyle = "#f4e7a0";
      ctx.fillRect(w * 0.43, -h * 0.07, w * 0.055, h * 0.09);
      ctx.fillStyle = "#d9efff";
      ctx.fillRect(-w * 0.48, -h * 0.07, w * 0.055, h * 0.09);
      ctx.fillStyle = "#e6eff3";
      ctx.fillRect(-w * 0.08, -h * 0.52, w * 0.17, h * 0.09);
      ctx.fillStyle = "#e34e4e";
      ctx.fillRect(-w * 0.08, -h * 0.55, w * 0.07, h * 0.055);
      ctx.fillStyle = "#398fd1";
      ctx.fillRect(w * 0.015, -h * 0.55, w * 0.07, h * 0.055);
    } else {
      ctx.fillStyle = "#253b4c";
      ctx.beginPath();
      ctx.moveTo(-w * 0.2, -h * 0.12);
      ctx.lineTo(-w * 0.1, -h * 0.43);
      ctx.lineTo(w * 0.23, -h * 0.43);
      ctx.lineTo(w * 0.36, -h * 0.12);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#9cc4d2";
      ctx.beginPath();
      ctx.moveTo(-w * 0.14, -h * 0.16);
      ctx.lineTo(-w * 0.07, -h * 0.36);
      ctx.lineTo(w * 0.18, -h * 0.36);
      ctx.lineTo(w * 0.27, -h * 0.16);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#f6e6b7";
      ctx.fillRect(w * 0.43, -h * 0.02, w * 0.045, h * 0.08);
      const driver = entry.owner;
      if (driver && !driver.dead && !driver.removed) {
        ctx.fillStyle = "#e8b985";
        ctx.beginPath();
        ctx.arc(w * 0.08, -h * 0.255, Math.max(2, h * 0.105), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = driver.job === "Policía" ? "#263e70" : "#354b5e";
        ctx.fillRect(w * 0.015, -h * 0.18, w * 0.16, h * 0.09);
      }
    }
    if (isTruck) {
      const crew = (entry.crew || []).filter(person => person && !person.dead && !person.removed);
      for (let i = 0; i < Math.min(2, crew.length); i++) {
        const seatX = i === 0 ? -w * 0.105 : w * 0.065;
        ctx.fillStyle = "#e8b985";
        ctx.beginPath();
        ctx.arc(seatX, -h * 0.275, Math.max(2.5, h * 0.105), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#263e70";
        ctx.fillRect(seatX - w * 0.035, -h * 0.19, w * 0.07, h * 0.075);
      }
    }
  } else if (entry.kind === "npc") {
    const bodyColor = entry.dead ? "#4b555a" :
      entry.job === "Policía" ? "#263e70" :
      entry.job === "Maestro/a" ? "#536b78" : "#354b5e";
    const skinColor = entry.dead ? "#747e82" : "#e8b985";
    ctx.fillStyle = bodyColor;
    ctx.beginPath();
    ctx.roundRect(-w * 0.22, -h * 0.23, w * 0.44, h * 0.43, w * 0.09);
    ctx.fill();
    ctx.fillStyle = skinColor;
    ctx.beginPath(); ctx.arc(0, -h * 0.37, w * 0.18, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = entry.dead ? "#4b555a" : "#263a4c";
    ctx.lineWidth = Math.max(1.5, w * 0.12);
    ctx.beginPath();
    ctx.moveTo(-w * 0.19, -h * 0.12); ctx.lineTo(-w * 0.31, h * 0.13);
    ctx.moveTo(w * 0.19, -h * 0.12); ctx.lineTo(w * 0.31, h * 0.13);
    ctx.moveTo(-w * 0.1, h * 0.18); ctx.lineTo(-w * 0.13, h * 0.49);
    ctx.moveTo(w * 0.1, h * 0.18); ctx.lineTo(w * 0.13, h * 0.49);
    ctx.stroke();
    if (entry.speech && entry.speechTimer > 0 && !entry.dead) {
      const bubbleText = entry.speech.length > 25 ? entry.speech.slice(0, 24) + "…" : entry.speech;
      ctx.font = "10px system-ui, sans-serif";
      const bubbleWidth = Math.min(154, Math.max(62, ctx.measureText(bubbleText).width + 16));
      const bubbleY = -h * 0.72;
      ctx.fillStyle = "rgba(250, 249, 239, 0.96)";
      ctx.strokeStyle = "rgba(46, 65, 76, 0.72)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(-bubbleWidth * 0.5, bubbleY - 15, bubbleWidth, 21, 6);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#243744";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(bubbleText, 0, bubbleY - 4, bubbleWidth - 10);
    }
  } else if (entry.kind === "landmark") {
    const facade = ctx.createLinearGradient(-w/2,0,w/2,0);
    facade.addColorStop(0,"#607987"); facade.addColorStop(0.5,"#d0dce0"); facade.addColorStop(1,"#718995");
    ctx.fillStyle=facade; ctx.fillRect(-w/2,-h/2,w,h);
    ctx.strokeStyle="#435b68"; ctx.lineWidth=1.4; ctx.strokeRect(-w/2,-h/2,w,h);
    ctx.fillStyle="rgba(36,67,82,0.78)";
    for(let row=0;row<30;row++) for(let col=0;col<4;col++)
      ctx.fillRect(-w*0.38+col*w*0.205,-h*0.47+row*h*0.031,Math.max(1.4,w*0.075),Math.max(1.4,h*0.012));
    ctx.fillStyle="#526c7b"; ctx.fillRect(-w*0.12,-h/2-Math.max(4,view.scale*0.18),w*0.24,Math.max(4,view.scale*0.18));
  } else if (entry.kind === "buildingPart") {
    const facade = ctx.createLinearGradient(-w / 2, 0, w / 2, 0);
    facade.addColorStop(0, entry.color || "#aab8bc");
    facade.addColorStop(0.55, "#d0d0c6");
    facade.addColorStop(1, "#879ba3");
    ctx.fillStyle = facade;
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.fillStyle = "rgba(53,76,88,0.68)";
    const winW = Math.max(4, w * 0.22);
    const winH = Math.max(5, h * 0.48);
    ctx.fillRect(-w * 0.31, -winH * 0.25, winW, winH);
    ctx.fillRect(w * 0.09, -winH * 0.25, winW, winH);
    ctx.fillStyle = "rgba(188,224,231,0.72)";
    ctx.fillRect(-w * 0.29, -winH * 0.2, winW * 0.35, winH * 0.78);
    ctx.fillRect(w * 0.11, -winH * 0.2, winW * 0.35, winH * 0.78);
    ctx.fillStyle = "rgba(66,82,88,0.42)";
    ctx.fillRect(-w / 2, h * 0.39, w, Math.max(1, h * 0.035));
    ctx.strokeStyle = "rgba(67,85,94,0.7)";
    ctx.lineWidth = 0.8;
    ctx.strokeRect(-w / 2, -h / 2, w, h);
  } else {
    const material = ctx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
    material.addColorStop(0, entry.color || "#c68d50");
    material.addColorStop(1, "#765b43");
    ctx.fillStyle = material;
    ctx.strokeStyle = "#5d4935";
    ctx.lineWidth = 1.5;
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    if (entry.kind === "crate") {
      ctx.strokeStyle = "#8a5a2e";
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-w * 0.42, -h * 0.42); ctx.lineTo(w * 0.42, h * 0.42); ctx.moveTo(w * 0.42, -h * 0.42); ctx.lineTo(-w * 0.42, h * 0.42); ctx.stroke();
    }
  }
  if (entry === selected) {
    ctx.strokeStyle = "#ffe08a";
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 3]);    ctx.strokeRect(-w / 2 - 4, -h / 2 - 4, w + 8, h + 8);
    ctx.setLineDash([]);
  }
  ctx.restore();
}

function drawSoftStructureSelection() {
  if (!selected || !selected.softBody || selected.softBody.removed) return;
  const nodes = selected.softBody.nodes;
  if (!nodes.length) return;
  const xs = nodes.map(node => node.x), ys = nodes.map(node => node.y);
  const topLeft = worldToScreen(Math.min(...xs), Math.max(...ys));
  const bottomRight = worldToScreen(Math.max(...xs), Math.min(...ys));
  ctx.save();
  ctx.strokeStyle = "#ffe08a";
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  ctx.strokeRect(topLeft.x - 4, topLeft.y - 4, bottomRight.x - topLeft.x + 8, bottomRight.y - topLeft.y + 8);
  ctx.restore();
}

function syncSoftStructures() {
  for (const entry of entries) {
    if (!entry.softBody || entry.softBody.removed || !entry.softBody.nodes.length) continue;
    const nodes = entry.softBody.nodes;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const node of nodes) {
      minX = Math.min(minX, node.x); maxX = Math.max(maxX, node.x);
      minY = Math.min(minY, node.y); maxY = Math.max(maxY, node.y);
    }
    entry.width = Math.max(0.2, maxX - minX);
    entry.height = Math.max(0.2, maxY - minY);
    const centerX = (minX + maxX) * 0.5;
    const centerY = (minY + maxY) * 0.5;
    const previous = entry.body.getPosition();
    entry.body.setLinearVelocity(V(clamp((centerX - previous.x) * 60, -36, 36), clamp((centerY - previous.y) * 60, -36, 36)));
    entry.body.setTransform(V(centerX, centerY), 0);
  }
}

function updateGravityWells(dt) {
  if (!gravityWells.length) return;
  for (const well of gravityWells) {
    well.age += dt;
    if (!particleWorld) continue;
    for (let i = particleWorld.particles.length - 1; i >= 0; i--) {
      const particle = particleWorld.particles[i];
      const dx = well.x - particle.x;
      const dy = well.y - particle.y;
      const distance = Math.hypot(dx, dy);
      if (distance > well.radius) continue;
      if (distance < 0.16) {
        particleWorld.particles.splice(i, 1);
        continue;
      }
      const falloff = 1 - distance / well.radius;
      const acceleration = 22 * falloff * falloff;
      const nx = dx / distance;
      const ny = dy / distance;
      // Remolino fantástico limitado a partículas sueltas; no aplica fuerzas a objetos.
      const radial = acceleration * 0.82;
      const tangential = acceleration * 0.48;
      particle.vx += (nx * radial - ny * tangential) * dt;
      particle.vy += (ny * radial + nx * tangential) * dt;
      particle.vx = clamp(particle.vx, -13, 13);
      particle.vy = clamp(particle.vy, -13, 13);
    }
  }
  gravityWells = gravityWells.filter(well => well.age < well.life);
  if (particleWorld) particleWorld.recount();
}

function drawGravityWells(time) {
  for (const well of gravityWells) {
    const center = worldToScreen(well.x, well.y);
    const radius = well.radius * view.scale;
    const fadeIn = Math.min(1, well.age / 0.35);
    const fadeOut = Math.min(1, (well.life - well.age) / 1.1);
    const alpha = Math.max(0, Math.min(fadeIn, fadeOut));
    const spin = time * 0.00075 + well.age * 0.8;
    ctx.save();
    ctx.translate(center.x, center.y);
    ctx.globalAlpha = alpha;

    const glow = ctx.createRadialGradient(0, 0, radius * 0.035, 0, 0, radius);
    glow.addColorStop(0, "rgba(2, 3, 12, 0.98)");
    glow.addColorStop(0.22, "rgba(13, 10, 31, 0.78)");
    glow.addColorStop(0.58, "rgba(74, 48, 112, 0.22)");
    glow.addColorStop(1, "rgba(74, 48, 112, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();

    for (let ring = 0; ring < 3; ring++) {
      ctx.save();
      ctx.rotate(spin * (ring % 2 ? -1 : 1) + ring * 1.7);
      ctx.strokeStyle = ring === 1 ? "rgba(190, 164, 255, 0.72)" : "rgba(112, 202, 235, 0.46)";
      ctx.lineWidth = Math.max(1, view.scale * (ring === 1 ? 0.055 : 0.035));
      ctx.beginPath();
      ctx.ellipse(0, 0, radius * (0.35 + ring * 0.09), radius * (0.105 + ring * 0.025), 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.fillStyle = "#02030a";
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(3, radius * 0.13), 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(224, 211, 255, 0.82)";
    ctx.lineWidth = Math.max(1, view.scale * 0.045);
    ctx.beginPath();
    ctx.ellipse(0, 0, radius * 0.22, radius * 0.065, spin * 0.3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

function drawNPCNames() {
  ctx.save();
  ctx.font = "bold 11px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const entry of entries) {
    if (entry.kind !== "npc" || entry.removed || entry.buried ||
        entry.drivingVehicle) continue;
    const position = entry.body.getPosition();
    const point = worldToScreen(position.x, position.y + 1.02);
    const genderMark = entry.gender === "femenino" ? "♀ " : "♂ ";
    const nameTag = genderMark + (entry.name || "Vecino");
    const originTag = entry.originCountry
      ? " · " + (entry.temporaryVisitor ? "Visita" : "Residente") + " · " + entry.originCountry
      : "";
    const label = (entry.job
      ? nameTag + " · " + entry.job
      : entry.isChild
        ? nameTag + " · " + Math.floor(entry.ageYears || 0) + " años" +
          (entry.minorPartner ? " · Noviazgo" : "")
        : nameTag) + originTag;
    const width = Math.min(156, Math.max(38, ctx.measureText(label).width + 12));
    ctx.fillStyle = entry.dead ? "rgba(40,48,52,0.78)" : "rgba(248,248,239,0.9)";
    ctx.strokeStyle = "rgba(35,55,66,0.65)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(point.x - width * 0.5, point.y - 8, width, 16, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = entry.dead ? "#e1e5e5" : "#263d4a";
    ctx.fillText(label, point.x, point.y, width - 8);
  }
  ctx.restore();
}

function drawNPCAffectionHearts(time) {
  const sessions = new Set();
  for (const person of entries) {
    if (person.kind === "npc" && person.affectionSession) {
      sessions.add(person.affectionSession);
    }
  }
  for (const session of sessions) {
    if (!session.active || !session.personA || !session.personB ||
        session.personA.insideBuilding !== session.home ||
        session.personB.insideBuilding !== session.home) continue;
    const a = session.personA.body.getPosition();
    const b = session.personB.body.getPosition();
    const centerX = (a.x + b.x) * 0.5;
    const centerY = Math.max(a.y, b.y) + 1.05;
    const bob = Math.sin(time * 0.004 + session.heartTime * 2) * 0.08;
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.shadowColor = "rgba(236, 112, 158, 0.45)";
    ctx.shadowBlur = Math.max(2, view.scale * 0.07);
    for (let i = 0; i < 3; i++) {
      const p = worldToScreen(centerX + (i - 1) * 0.23, centerY + bob + (i % 2) * 0.1);
      ctx.globalAlpha = 0.78 + Math.sin(time * 0.003 + i) * 0.16;
      ctx.fillStyle = i === 1 ? "#f17aa9" : "#f5a0bd";
      ctx.font = "bold " + Math.max(8, Math.min(14, view.scale * 0.38)) + "px system-ui, sans-serif";
      ctx.fillText("♥", p.x, p.y);
    }
    ctx.restore();
  }
}

function drawNPCMinorDatingHearts(time) {
  for (const person of entries) {
    const partner = person.minorPartner;
    if (person.kind !== "npc" || !partner || person.dead || person.removed ||
        entries.indexOf(person) > entries.indexOf(partner) ||
        partner.dead || partner.removed) continue;
    const a = person.body.getPosition();
    const b = partner.body.getPosition();
    if (Math.hypot(a.x - b.x, a.y - b.y) > 3.8) continue;
    const p = worldToScreen((a.x + b.x) * 0.5,
      Math.max(a.y, b.y) + 0.98 + Math.sin(time * 0.003) * 0.06);
    ctx.save();
    ctx.globalAlpha = 0.82;
    ctx.textAlign = "center";
    ctx.font = "bold " + Math.max(7, Math.min(11, view.scale * 0.28)) + "px system-ui, sans-serif";
    ctx.fillStyle = "#ef91b3";
    ctx.fillText("♥", p.x, p.y);
    ctx.restore();
  }
}

function drawCityServiceSigns() {
  if (activeWorld !== "city") return;
  const labels = {
    police: "POLICÍA",
    fire: "BOMBEROS",
    shop: "TIENDA",
    supermarket: "SUPERMERCADO",
    bank: "BANCO",
    school: "ESCUELA"
  };
  for (const group of buildingGroups) {
    if (!group || !group.serviceType || !group.structure || group.structure.removed) continue;
    const center = worldToScreen(group.centerX, group.baseY + group.height + 0.55);
    const label = labels[group.serviceType] || group.serviceLabel || "SERVICIO";
    ctx.save();
    ctx.font = "bold " + Math.max(7, Math.min(10, view.scale * 0.28)) + "px system-ui, sans-serif";
    const width = Math.max(48, ctx.measureText(label).width + 14);
    ctx.fillStyle = group.serviceType === "police"
      ? "rgba(39,61,99,0.92)"
      : group.serviceType === "fire"
        ? "rgba(166,54,43,0.94)" : "rgba(245,242,229,0.94)";
    ctx.strokeStyle = "rgba(34,49,61,0.8)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(center.x - width * 0.5, center.y - 9, width, 18, 5);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = group.serviceType === "police" || group.serviceType === "fire"
      ? "#ffffff" : "#253b4c";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, center.x, center.y, width - 8);
    ctx.restore();
  }
}

function drawHomeDetails() {
  if (activeWorld !== "city") return;
  for (const home of buildingGroups) {
    if (!home.isHome || !home.structure || home.structure.removed) continue;
    const topRow = home.structure.grid[home.structure.rows - 1];
    const left = topRow && topRow[0];
    const right = topRow && topRow[topRow.length - 1];
    if (!left || !right) continue;
    const a = worldToScreen(left.x - 0.08, left.y + 0.02);
    const b = worldToScreen((left.x + right.x) * 0.5, (left.y + right.y) * 0.5 + 0.46);
    const c = worldToScreen(right.x + 0.08, right.y + 0.02);
    ctx.save();
    ctx.fillStyle = "#79513d";
    ctx.strokeStyle = "#493d35";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(c.x, c.y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.font = "bold 9px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = "#fff7e9";
    ctx.fillText(home.residentName || "Hogar", b.x, b.y - 8);
    ctx.restore();
  }
}

function draw(time) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.save();
  if (currentGroundMotion && activeWorld === "city") {
    ctx.translate(currentGroundMotion.x * view.scale * 0.55, 0);
  }
  drawBackground();
  drawGround();
  drawCemetery();
  drawEarthquakeFocus();
  drawWater(time);
  drawGravityWells(time);
  if (atmosphere) atmosphere.draw(ctx, viewWidth, viewHeight, view, worldToScreen, view.scale);
  for (const entry of entries) if (entry.kind !== "npc" && entry.kind !== "vehicle") drawEntry(entry);
  drawPlaneCrashEffects();
  drawBlueImpactEffects();
  if (particleWorld) particleWorld.draw(ctx, worldToScreen, view.scale);
  if (softMatter) softMatter.draw(ctx, worldToScreen, view.scale, showStructureDebug);
  for (const entry of entries) if (entry.kind === "vehicle") drawEntry(entry);
  drawHomeDetails();
  drawCityServiceSigns();
  drawFireEffects(time);
  drawFirefighterStreams();
  for (const entry of entries) if (entry.kind === "npc") drawEntry(entry);
  drawNPCAffectionHearts(time);
  drawNPCMinorDatingHearts(time);
  drawNPCNames();
  drawSoftStructureSelection();
  ctx.restore();
}

function applyGravityScale() {
  const acceleration = GRAVITY * gravityScale;
  if (world && typeof world.setGravity === "function") world.setGravity(V(0, -acceleration));
  if (softMatter) softMatter.gravity = acceleration;
  if (particleWorld) particleWorld.gravity = acceleration;
  const readout = document.querySelector("#gravity-value");
  if (readout) readout.textContent = acceleration.toFixed(2) + " m/s²";
}

function readDisasterIntensity() {
  return clamp(Number(document.querySelector("#disaster-intensity").value) / 100, 0.2, 1);
}

function earthquakeDepthClass(depthKm) {
  if (depthKm <= 70) return "superficial";
  if (depthKm <= 300) return "intermedio";
  return "profundo";
}

function sampleEarthquakeMotion(event, worldX) {
  const horizontalDistance = Math.abs(worldX - event.epicenterX);
  // Simulación calibrada para el mundo del juego: el foco más profundo y
  // los puntos más alejados producen una respuesta superficial menor.
  const depthRatio = event.depthKm / 70;
  const distanceRatio = horizontalDistance / 12;
  const attenuation = 1 / Math.sqrt(1 + depthRatio * depthRatio + distanceRatio * distanceRatio);
  const hypocentralDistance = Math.hypot(horizontalDistance, depthRatio * 8);
  const localTime = event.elapsed - hypocentralDistance / 20;
  if (localTime <= 0 || localTime >= event.duration) return { x: 0, y: 0, vx: 0, vy: 0, ax: 0, ay: 0 };
  const t = localTime;
  const omega = Math.PI * 2 * event.frequency;
  const envelope = Math.sin(Math.PI * t / event.duration);
  const envelopeRate = Math.PI / event.duration * Math.cos(Math.PI * t / event.duration);
  const envelopeAccel = -Math.PI * Math.PI / (event.duration * event.duration) * envelope;
  const phaseX = omega * t;
  const phaseY = omega * 1.31 * t + 0.7;
  const amplitude = event.amplitude * attenuation;
  const x = amplitude * envelope * Math.sin(phaseX);
  const vx = amplitude * (envelopeRate * Math.sin(phaseX) + envelope * omega * Math.cos(phaseX));
  const ax = amplitude * ((envelopeAccel - envelope * omega * omega) * Math.sin(phaseX) + 2 * envelopeRate * omega * Math.cos(phaseX));
  const verticalAmplitude = amplitude * 0.18;
  const verticalOmega = omega * 1.31;
  const y = verticalAmplitude * envelope * Math.sin(phaseY);
  const vy = verticalAmplitude * (envelopeRate * Math.sin(phaseY) + envelope * verticalOmega * Math.cos(phaseY));
  const ay = verticalAmplitude * ((envelopeAccel - envelope * verticalOmega * verticalOmega) * Math.sin(phaseY) + 2 * envelopeRate * verticalOmega * Math.cos(phaseY));
  return { x, y, vx, vy, ax, ay, attenuation };
}

function advanceEarthquake(dt) {
  if (!earthquakeEvent) return null;
  const event = earthquakeEvent;
  event.elapsed += dt;
  // Mantén activo el evento hasta que el frente de onda alcance la zona visible.
  const visibleHalfWidth = Math.max(12, viewWidth / Math.max(1, view.scale) * 0.5);
  const maxTravelDelay = Math.hypot(visibleHalfWidth, (event.depthKm / 70) * 8) / 20;
  if (event.elapsed >= event.duration + maxTravelDelay + 0.2) {
    earthquakeEvent = null;
    const zeroMotion = { x: 0, y: 0, vx: 0, vy: 0, ax: 0, ay: 0 };
    zeroMotion.at = () => zeroMotion;
    return zeroMotion;
  }
  const at = worldX => sampleEarthquakeMotion(event, worldX);
  const motion = at(view.x);
  motion.at = at;
  for (const entry of entries) {
    if (!entry || entry.removed || entry.softBody || !entry.body.isDynamic()) continue;
    const localMotion = at(entry.body.getPosition().x);
    const mass = Math.max(0.01, entry.body.getMass());
    entry.body.applyForceToCenter(V(-localMotion.ax * mass * 0.65, -localMotion.ay * mass * 0.65), true);
  }
  return motion;
}

function triggerEarthquake() {
  if (activeWorld !== "city") switchWorld("city");
  const intensity = readDisasterIntensity();
  const depthControl = document.querySelector("#earthquake-depth");
  const depthKm = depthControl ? clamp(Number(depthControl.value) || 0, 0, 700) : 10;
  const category = earthquakeDepthClass(depthKm);
  earthquakeEvent = {
    elapsed: 0,
    duration: 9 + intensity * 5,
    amplitude: 0.10 + intensity * 0.72,
    frequency: 0.9 + intensity * 0.55,
    depthKm,
    epicenterX: view.x
  };
  toast("Terremoto " + category + " · foco a " + depthKm + " km de profundidad");
}
function triggerTsunami() {
  if (activeWorld !== "ocean") switchWorld("ocean");
  if (!ocean) return;
  const intensity = readDisasterIntensity();
  const originX = view.x - Math.max(18, viewWidth / view.scale * 0.72);
  const event = ocean.triggerTsunami(originX, 0.75 + intensity * 2.75, 1);
  toast("Maremoto generado · ola de " + event.amplitude.toFixed(1) + " m avanzando por el mar");
}

function addBlueImpactEffect(entry) {
  const p = entry.body.getPosition();
  const droplets = [];
  for (let i = 0; i < 13; i++) {
    const angle = Math.random() * Math.PI * 2;
    const distance = 0.12 + Math.random() * 0.48;
    droplets.push({
      x: p.x + Math.cos(angle) * distance,
      y: Math.max(0.035, p.y - 0.48 + Math.sin(angle) * distance * 0.55),
      radius: 0.025 + Math.random() * 0.055,
      rotation: Math.random() * Math.PI
    });
  }
  blueImpactEffects.push({ x: p.x, y: Math.max(0.035, p.y - 0.48), age: 0, life: 7, droplets });
}

function updateBlueImpactEffects(dt) {
  for (const effect of blueImpactEffects) effect.age += dt;
  blueImpactEffects = blueImpactEffects.filter(effect => effect.age < effect.life);
}

function drawBlueImpactEffects() {
  for (const effect of blueImpactEffects) {
    const fade = Math.max(0, 1 - effect.age / effect.life);
    for (const drop of effect.droplets) {
      const p = worldToScreen(drop.x, drop.y);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(drop.rotation);
      ctx.globalAlpha = fade * 0.72;
      ctx.fillStyle = "#168fe8";
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.max(1, drop.radius * view.scale * 1.35),
        Math.max(1, drop.radius * view.scale * 0.72), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    const center = worldToScreen(effect.x, effect.y);
    ctx.save();
    ctx.globalAlpha = fade * 0.5;
    ctx.fillStyle = "#087bd0";
    ctx.beginPath();
    ctx.ellipse(center.x, center.y, Math.max(2, 0.13 * view.scale),
      Math.max(1, 0.035 * view.scale), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function killNPC(entry, reason) {
  if (!entry || entry.dead || entry.removed) return;
  const survivingPartner = entry.partner && !entry.partner.dead && !entry.partner.removed
    ? entry.partner : null;
  if (survivingPartner) beginNPCGrief(survivingPartner, entry);
  entry.partner = null;
  entry.relationship = null;
  entry.dead = true;
  if (reason !== "derrumbe" && reason !== "quemaduras") addBlueImpactEffect(entry);
  entry.aiState = "dead";
  entry.thought = "Sin vida";
  entry.deathReason = reason;
  entry.health = 0;
  entry.insideBuilding = null;
  entry.targetBuilding = null;
  // Sigue siendo un cuerpo dinámico: conserva inercia, gravedad y colisiones.
  // Solo se detiene la IA; no se convierte en estático ni se congela su posición.
  entry.body.setLinearDamping(0.12);
  entry.body.setAngularDamping(0.18);
  if (activeWorld === "city" && cemeterySite) {
    const grave = reserveCemeteryGrave(entry);
    entry.grave = grave;
    entry.buried = true;
    entry.body.setTransform(V(grave.x, 0.86), entry.body.getAngle());
    entry.body.setLinearVelocity(V(0, 0));
    entry.body.setAngularVelocity(0);
    if (typeof entry.body.setGravityScale === "function") entry.body.setGravityScale(0);
    let fixture = entry.body.getFixtureList();
    while (fixture) {
      fixture.setSensor(true);
      fixture = fixture.getNext();
    }
    entry.body.setAwake(false);
    if (entry.home && entry.home.residents) {
      entry.home.residents = entry.home.residents.filter(resident => resident !== entry);
      const livingResidents = entry.home.residents.filter(resident =>
        resident && !resident.dead && !resident.removed
      );
      entry.home.residentName = livingResidents.map(resident => resident.name).join(" y ");
      entry.home.label = livingResidents.length
        ? "Casa de " + entry.home.residentName
        : "Vivienda disponible";
      for (const part of entry.home.parts || []) part.label = entry.home.label;
    }
  }
  if (selected === entry) updateInspector();
  toast(reason === "caída de gran altura"
    ? "Una persona murió por una caída · efecto no gráfico"
    : reason === "derrumbe"
      ? "Una persona quedó atrapada en un derrumbe · efecto no gráfico"
      : reason === "quemaduras"
        ? "Una persona murió por quemaduras · efecto no gráfico"
        : "Una persona murió por exposición al humo · efecto no gráfico");
}

function buildingFloorIntact(group, level) {
  if (!group || !group.structure || group.structure.removed) return false;
  const structure = group.structure;
  const row = Math.min(structure.rows - 2,
    (structure.visual.foundationRows || 0) + Math.max(0, level) * 2);
  const beams = structure.springs.filter(spring =>
    spring.kind === "structural" && spring.a.row === row && spring.b.row === row
  );
  if (!beams.length) return true;
  return beams.filter(spring => spring.broken).length / beams.length < 0.45;
}

function npcHasGroundSupport(entry) {
  const body = entry.body;
  let edge = body.getContactList ? body.getContactList() : null;
  while (edge) {
    const contact = edge.contact;
    if (contact && contact.isTouching && contact.isTouching()) {
      const fixtureA = contact.getFixtureA();
      const fixtureB = contact.getFixtureB();
      const bodyA = fixtureA.getBody();
      const bodyB = fixtureB.getBody();
      const otherBody = bodyA === body ? bodyB : bodyA;
      const otherData = otherBody && otherBody.getUserData ? otherBody.getUserData() : null;
      const supportsCharacter = otherData &&
        (otherData.kind === "ground" || otherData.kind === "buildingFloor" || otherData.kind === "buildingStair");
      if (supportsCharacter) {
        const manifold = contact.getWorldManifold && contact.getWorldManifold();
        if (!manifold || !manifold.normal) return true;
        // World-manifold normal points from fixture A to B; convert it to support -> NPC.
        const supportNormalY = bodyA === body ? -manifold.normal.y : manifold.normal.y;
        if (supportNormalY > 0.35) return true;
      }
    }
    edge = edge.next;
  }
  return false;
}

function balanceNPC(entry) {
  if (!entry || entry.dead || !entry.body || !entry.body.isDynamic()) return;
  const body = entry.body;
  if (!npcHasGroundSupport(entry)) {
    entry.isSupported = false;
    return; // En el aire no se aplica una fuerza que cancele la caída o la rotación.
  }
  entry.isSupported = true;
  let angle = body.getAngle();
  while (angle > Math.PI) angle -= Math.PI * 2;
  while (angle < -Math.PI) angle += Math.PI * 2;
  const angularVelocity = body.getAngularVelocity();
  const mass = Math.max(0.1, body.getMass());
  // Control postural activo y limitado: equilibra al caminar, pero no bloquea los giros.
  const torque = clamp(
    -angle * mass * 34 - angularVelocity * mass * 9,
    -mass * 42,
    mass * 42
  );
  body.applyTorque(torque, true);
}

function driveNPC(entry, direction, speed = 0.9) {
  if (!entry || entry.dead || !entry.body || !entry.body.isDynamic()) return;
  const body = entry.body;
  if (body.setAwake) body.setAwake(true);
  const velocity = body.getLinearVelocity();
  const mass = Math.max(0.1, body.getMass());
  const targetVelocity = clamp(direction, -1, 1) * speed;
  // La fuerza anterior no superaba la fricción estática de los pies:
  // el objetivo de velocidad producía menos fuerza que la necesaria para arrancar.
  const forceX = clamp((targetVelocity - velocity.x) * mass * 24, -mass * 36, mass * 36);
  body.applyForceToCenter(V(forceX, 0), true);
}

function findSafeShelterX(originX) {
  const candidates = [originX];
  for (let step = 1; step <= 12; step++) {
    candidates.push(originX - step * 2.8, originX + step * 2.8);
  }
  let safest = originX;
  let bestClearance = -Infinity;
  let nearestSafe = null;
  let nearestSafeDistance = Infinity;
  for (const x of candidates) {
    let clearance = Infinity;
    for (const group of buildingGroups) {
      if (!group || !group.structure || group.structure.removed) continue;
      clearance = Math.min(clearance, Math.abs(x - group.centerX) - group.width * 0.5);
    }
    if (!Number.isFinite(clearance)) clearance = 99;
    if (clearance > bestClearance) {
      bestClearance = clearance;
      safest = x;
    }
    if (clearance >= 2.8 && Math.abs(x - originX) < nearestSafeDistance) {
      nearestSafe = x;
      nearestSafeDistance = Math.abs(x - originX);
    }
  }
  return nearestSafe === null ? safest : nearestSafe;
}

function rememberNPCFact(entry, fact) {
  if (!entry || !fact || !fact.key) return null;
  if (!Array.isArray(entry.memory)) entry.memory = [];
  const existing = entry.memory.find(item => item.key === fact.key);
  if (existing) {
    existing.age = 0;
    existing.confidence = Math.max(existing.confidence || 0, fact.confidence || 0.85);
    existing.detail = fact.detail || existing.detail;
    existing.group = fact.group || existing.group;
    existing.event = fact.event || existing.event;
    return existing;
  }
  const memory = {
    key: fact.key,
    type: fact.type || "observation",
    detail: fact.detail || "",
    x: Number.isFinite(fact.x) ? fact.x : 0,
    y: Number.isFinite(fact.y) ? fact.y : 0,
    group: fact.group || null,
    event: fact.event || null,
    priority: Number.isFinite(fact.priority) ? fact.priority : 0.4,
    confidence: Number.isFinite(fact.confidence) ? fact.confidence : 0.85,
    age: 0,
    ttl: Number.isFinite(fact.ttl) ? fact.ttl : 24,
    heardFrom: fact.heardFrom || null
  };
  entry.memory.push(memory);
  if (entry.memory.length > 18) {
    entry.memory.sort((a, b) => (b.priority - a.priority) || (a.age - b.age));
    entry.memory.length = 18;  }
  entry.beliefs[fact.key] = { type: memory.type, confidence: memory.confidence, detail: memory.detail };
  return memory;
}

function npcHasMemory(entry, key) {
  return !!(entry && Array.isArray(entry.memory) &&
    entry.memory.some(memory => memory.key === key && memory.age < memory.ttl));
}

function observeNPCWorld(entry) {
  const p = entry.body.getPosition();
  for (const group of buildingGroups) {
    if (!group || !group.structure || group.structure.removed) continue;
    const dx = group.centerX - p.x;
    const dy = group.baseY + group.height * 0.5 - p.y;
    const distance = Math.hypot(dx, dy);
    if (distance > 11.5 || Math.abs(dy) > 9.5) continue;

    if (group.fireLevel > 0.015) {
      rememberNPCFact(entry, {
        key: "fire:" + Math.round(group.centerX * 10),
        type: "fire",
        detail: "Hay fuego o humo en " + group.label.toLowerCase(),
        x: group.centerX, y: group.baseY + group.height * 0.5,
        group, priority: 1, confidence: 0.98, ttl: 30
      });
    }

    const total = group.structure.springs.length;
    const broken = group.structure.springs.reduce((count, spring) => count + (spring.broken ? 1 : 0), 0);
    const damageRatio = total ? broken / total : 0;
    if (damageRatio > 0.12) {
      rememberNPCFact(entry, {
        key: "unstable:" + Math.round(group.centerX * 10),
        type: "unstable",
        detail: group.label + " tiene conexiones estructurales dañadas",
        x: group.centerX, y: group.baseY + group.height * 0.5,
        group, priority: 0.88, confidence: 0.82, ttl: 26
      });
    }

    if (distance < 6.5 && group.fireLevel <= 0.015 && damageRatio < 0.12 &&
        entry.personality === "curioso") {
      rememberNPCFact(entry, {
        key: "building:" + Math.round(group.centerX * 10),
        type: "building",
        detail: "La entrada de " + group.label.toLowerCase() + " parece accesible",
        x: group.centerX, y: group.baseY,
        group, priority: 0.28, confidence: 0.76, ttl: 15
      });
    }
  }
}

function chooseNPCSharedFact(speaker, listener) {
  const available = (speaker.memory || []).filter(fact =>
    fact.age < fact.ttl && !npcHasMemory(listener, fact.key)
  );
  available.sort((a, b) =>
    (b.priority * b.confidence) - (a.priority * a.confidence));
  return available[0] || null;
}

function npcFactMessage(speaker, listener, fact, replying = false) {
  const name = fact.group ? fact.group.label.toLowerCase() : "esa zona";
  const distance = Math.hypot(fact.x - listener.body.getPosition().x,
    fact.y - listener.body.getPosition().y);
  const direction = fact.x < listener.body.getPosition().x ? "a la izquierda" : "a la derecha";
  const metres = Math.max(1, distance).toFixed(1);
  if (fact.type === "fire") {
    return replying
      ? "Entendido. Recordaré evitar " + name + "; está aproximadamente a " + metres + " metros."
      : "He visto humo en " + name + ", " + direction + " y a unos " + metres + " metros. Deberíamos alejarnos.";
  }
  if (fact.type === "unstable") {
    return replying
      ? "Lo tendré en cuenta. Cambiaré mi ruta y no entraré ahí."
      : "Observé que " + name + " tiene conexiones rotas. No parece buena idea acercarse.";
  }
  if (fact.type === "earthquake") {
    return replying
      ? "Ya lo noto. Voy a buscar un sitio despejado y te aviso si veo otra cosa."
      : "El suelo está vibrando. El movimiento viene de la zona del epicentro; busquemos un lugar seguro.";
  }
  if (fact.type === "building") {
    return replying
      ? "Podemos acercarnos juntos, pero primero comprobaré que siga siendo seguro."
      : "La entrada de " + name + " parece accesible. Estoy pensando en explorar el interior.";
  }
  return replying
    ? "Gracias por contármelo. Lo tendré presente mientras decido qué hacer."
    : fact.detail + ". Quería compartirlo contigo.";
}

function applySharedNPCFact(listener, fact) {
  rememberNPCFact(listener, {
    ...fact,
    confidence: (fact.confidence || 0.8) * 0.82,
    heardFrom: fact.heardFrom || fact.sourceName || "otro NPC"
  });
  listener.needs.curiosity = clamp(listener.needs.curiosity + 0.12, 0, 1);

  if (fact.type === "fire") {
    listener.knownHazard = { x: fact.x, y: fact.y, age: 0, type: "fire", group: fact.group };
    listener.stress = Math.max(listener.stress || 0, 0.76);
    listener.mood = "asustado";
    listener.safeTargetX = findSafeShelterX(listener.body.getPosition().x);
    listener.walkDirection = listener.body.getPosition().x <= fact.x ? -1 : 1;
    if (listener.insideBuilding) {
      listener.aiState = "evacuating";
      listener.thought = "Le avisaron de un incendio cercano; busca salir";
    } else {
      listener.aiState = "flee";
      listener.thinkTimer = 6.5;
      listener.thought = "Se aleja de la zona de incendio que le indicaron";
    }
  } else if (fact.type === "unstable") {
    listener.avoidBuilding = fact.group || null;
    if (listener.targetBuilding === fact.group) {
      listener.targetBuilding = null;
      listener.aiState = "wandering";
    }
    listener.thought = "Evita un edificio que le describieron como inestable";
  } else if (fact.type === "earthquake" && fact.event && earthquakeEvent === fact.event) {
    giveEarthquakeAlert(listener, fact.event, false);
  } else if (fact.type === "building" && fact.group &&
      fact.group.structure && !fact.group.structure.removed &&
      fact.group.fireLevel <= 0.015 && listener.personality === "curioso") {
    listener.sharedInterest = fact.group;
    listener.thought = "Recuerda la ubicación de un edificio interesante";
  }
}

function beginNPCConversation(speaker, listener, fact) {
  speaker.conversationCooldown = 5.5 + Math.random() * 2.5;
  listener.conversationCooldown = Math.max(listener.conversationCooldown || 0, 5);
  speaker.needs.social = Math.max(0, speaker.needs.social - 0.48);
  listener.needs.social = Math.max(0, listener.needs.social - 0.42);
  if ((speaker.griefTimer || 0) <= 0) speaker.mood = "atento";
  if ((listener.griefTimer || 0) <= 0) listener.mood = "atento";
  speaker.moodTimer = (speaker.griefTimer || 0) > 0 ? speaker.griefTimer : 5.5;
  listener.moodTimer = (listener.griefTimer || 0) > 0 ? listener.griefTimer : 5.5;

  if (fact) {
    const delivered = {
      ...fact,
      age: 0,
      heardFrom: speaker.name,
      sourceName: speaker.name
    };
    speaker.speech = npcFactMessage(speaker, listener, fact, false);
    speaker.speechTimer = 4.8;
    speaker.thought = "Comparte un recuerdo sobre " + (fact.group ? fact.group.label.toLowerCase() : "lo que observó");
    applySharedNPCFact(listener, delivered);
    listener.speech = npcFactMessage(speaker, listener, fact, true);
    listener.speechTimer = 4.8;
    listener.thought = "Actualiza sus recuerdos con la información de " + speaker.name;
    return;
  }

  const group = speaker.targetBuilding || speaker.sharedInterest || listener.sharedInterest ||
    (speaker.memory || []).filter(m => m.type === "building" && m.group && m.age < m.ttl)
      .map(m => m.group).find(g => g && g.structure && !g.structure.removed && g.fireLevel <= 0.015);
  if (group && speaker.personality !== "prudente" && listener.personality !== "prudente" &&
      group !== speaker.insideBuilding && group !== listener.insideBuilding) {
    const acceptChance = 0.38 +
      (speaker.personality === "curioso" ? 0.2 : 0) +
      (listener.personality === "sociable" ? 0.24 : 0) +
      listener.needs.curiosity * 0.18;
    speaker.speech = "Estoy pensando en explorar " + group.label.toLowerCase() +
      ". ¿Vienes conmigo? Quiero ver cómo está por dentro.";
    speaker.speechTimer = 4.8;
    speaker.thought = "Invita a " + listener.name + " a explorar un lugar que recuerda";
    if (Math.random() < acceptChance) {
      listener.speech = "Sí, vamos juntos. Si vemos algo extraño, cambiamos de ruta.";
      listener.thought = "Acepta el plan de " + speaker.name;
      speaker.targetBuilding = listener.targetBuilding = group;
      speaker.aiState = listener.aiState = "approach";
      speaker.currentPlan = listener.currentPlan = { type: "explore", group, partner: listener };
      speaker.thinkTimer = listener.thinkTimer = 8;
      listener.needs.curiosity = Math.max(0, listener.needs.curiosity - 0.2);
    } else {
      listener.speech = "Prefiero quedarme por aquí. Después me cuentas qué encontraste.";
      listener.thought = "Rechaza la invitación y mantiene su propio plan";
    }
    listener.speechTimer = 4.8;
    return;
  }

  const direction = speaker.walkDirection < 0 ? "la zona de la izquierda" : "la zona de la derecha";
  const nearby = buildingGroups.find(g => g && g.structure && !g.structure.removed &&
    Math.abs(g.centerX - speaker.body.getPosition().x) < 8);
  speaker.speech = nearby
    ? "Estoy observando " + nearby.label.toLowerCase() + " desde aquí. ¿Has notado si hay algo interesante cerca?"
    : "Estoy recorriendo " + direction + ". ¿Qué has podido observar por tu lado?";
  speaker.speechTimer = 4.8;
  speaker.thought = "Pregunta por información del entorno";
  const listenerMemory = (listener.memory || []).filter(m => m.age < m.ttl)
    .sort((a, b) => b.priority - a.priority)[0];
  listener.speech = listenerMemory
    ? "Recuerdo esto: " + listenerMemory.detail + ". Podemos usarlo para decidir por dónde ir."
    : "No he observado nada importante todavía. Seguiré explorando y te contaré si descubro algo.";
  listener.speechTimer = 4.8;
  listener.thought = "Responde usando sus propios recuerdos";
}

function giveEarthquakeAlert(entry, event, announce = true) {
  if (!entry || entry.dead || entry.removed || entry.quakeEventRef === event) return;
  entry.quakeEventRef = event;
  rememberNPCFact(entry, {
    key: "quake:" + Math.round(event.epicenterX * 10) + ":" + event.depthKm,
    type: "earthquake", detail: "Se detectó un terremoto",
    x: event.epicenterX, y: 0, event, priority: 1, confidence: 1, ttl: 30
  });
  entry.quakeBroadcastEventRef = null;
  entry.stress = Math.max(entry.stress || 0, 0.95);
  entry.mood = "asustado";
  entry.speech = announce ? "¡Terremoto! ¡Protégete!" : "¡Busca un lugar seguro!";
  entry.speechTimer = 2.7;
  if (entry.insideBuilding) {
    entry.quakeResponse = "cover";
    entry.covering = true;
    entry.safeTargetX = entry.insideBuilding.centerX;
    entry.aiState = "covering";
    entry.thought = "Busca una zona interior protegida";
  } else {
    entry.quakeResponse = "seek";
    entry.covering = false;
    entry.safeTargetX = findSafeShelterX(entry.body.getPosition().x);
    entry.aiState = "seeking-safety";
    entry.thought = "Busca un espacio abierto";
  }
}

function updateNPCCommunications(dt) {
  const people = entries.filter(entry => entry.kind === "npc" && !entry.dead && !entry.removed);
  for (const entry of people) {
    entry.speechTimer = Math.max(0, (entry.speechTimer || 0) - dt);
    if (entry.speechTimer <= 0) entry.speech = "";
    entry.conversationCooldown = Math.max(0, (entry.conversationCooldown || 0) - dt);
    if (entry.quakeResponse === "safe") {
      entry.safeTimer = Math.max(0, (entry.safeTimer || 0) - dt);
      if (entry.safeTimer <= 0) {
        entry.quakeResponse = null;
        entry.quakeEventRef = null;
        entry.quakeBroadcastEventRef = null;
        entry.aiState = "wandering";
        entry.thought = "Continúa explorando";
        entry.thinkTimer = 1.2;
      }
    }    if (!entry.quakeResponse) {
      entry.stress = Math.max(0, (entry.stress || 0) - dt * 0.08);
      if (entry.stress < 0.08 && entry.mood === "asustado") entry.mood = "tranquilo";
    }
    entry.moodTimer = Math.max(0, (entry.moodTimer || 0) - dt);
    if (entry.moodTimer <= 0 && (entry.mood === "atento" || entry.mood === "molesto")) {
      entry.mood = "tranquilo";
    }
    for (const memory of entry.memory || []) memory.age += dt;
    entry.memory = (entry.memory || []).filter(memory => memory.age < memory.ttl);
    if (entry.knownHazard) {
      entry.knownHazard.age += dt;
      if (entry.knownHazard.age > 18) entry.knownHazard = null;
    }

    entry.needs.social = clamp((entry.needs.social || 0) + dt *
      (entry.personality === "sociable" ? 0.018 : 0.009), 0, 1);
    entry.needs.curiosity = clamp((entry.needs.curiosity || 0) + dt *
      (entry.personality === "curioso" ? 0.012 : 0.004), 0, 1);
    const restingAtHome = !!(entry.home && entry.insideBuilding === entry.home &&
      entry.home.fireLevel <= 0.015 && !entry.dead);
    entry.needs.rest = clamp((entry.needs.rest || 0) +
      (restingAtHome ? -dt * 0.12 : dt * 0.002), 0, 1);

    entry.perceptionTimer = (entry.perceptionTimer || 0) - dt;
    if (entry.perceptionTimer <= 0) {
      entry.perceptionTimer = 0.65 + Math.random() * 0.35;
      observeNPCWorld(entry);
    }
  }

  for (const speaker of people) {
    if (speaker.conversationCooldown > 0 || speaker.stress > 0.72 ||
        speaker.quakeResponse === "seek" || speaker.quakeResponse === "cover") continue;
    const position = speaker.body.getPosition();
    let listener = null;
    let nearest = 5.4;
    for (const other of people) {
      if (other === speaker || other.conversationCooldown > 1.5 ||
          other.quakeResponse === "seek" || other.quakeResponse === "cover") continue;
      const p = other.body.getPosition();
      const distance = Math.hypot(p.x - position.x, p.y - position.y);
      if (distance < nearest) { nearest = distance; listener = other; }
    }
    if (!listener) continue;

    const fact = chooseNPCSharedFact(speaker, listener);
    const urgentFact = fact && fact.priority >= 0.78;
    const wantsToTalk = speaker.needs.social > 0.62 &&
      (listener.needs.social > 0.28 || speaker.personality === "sociable");
    if (!urgentFact && !wantsToTalk) continue;
    beginNPCConversation(speaker, listener, fact);
  }
}

function leaveBuilding(entry, group, flee = false) {
  entry.insideBuilding = null;
  entry.targetBuilding = null;
  entry.floorLevel = 0;
  if (entry.temporaryVisitor && entry.visitorDepartureRequested) {
    entry.aiState = "departing";
    entry.walkDirection = entry.visitorExitDirection || 1;
  } else if (!flee && entry.job === "Bombero" && entry.fireResponseTarget) {
    entry.aiState = "responding-fire";
    entry.thought = "Sale de la estación para atender el incendio";
  } else if (!flee && entry.job === "Policía" && group === entry.workplace) {
    entry.aiState = "patrolling";
    entry.policePatrolTimer = 17 + Math.random() * 13;
    entry.policeTurnTimer = 3 + Math.random() * 3;
    entry.walkDirection = Math.random() < 0.5 ? -1 : 1;
    entry.thought = "Patrulla las calles del barrio";
    entry.thinkTimer = entry.policePatrolTimer;
  } else {
  // Después de una separación, termina de salir antes de caminar a su nueva casa.
  const nextHome = entry.moveToHomeAfterExit;
  if (nextHome && nextHome.structure && !nextHome.structure.removed) {
    entry.targetBuilding = nextHome;
    entry.currentPlan = { type: "move-after-separation", group: nextHome, partner: null };
    entry.moveToHomeAfterExit = null;
    entry.aiState = "approach";
    entry.thought = "Se dirige a su nueva vivienda";
    entry.thinkTimer = 1;
  } else {
    entry.aiState = flee ? "flee" : (entry.socialTarget ? "socializing" : "wandering");
    entry.thought = flee ? "Alejándose del peligro" :
      entry.socialTarget ? "Sale para encontrarse con otra persona" : "Volviendo a explorar";
    entry.thinkTimer = flee ? 2.8 : 1.5;
  }
  }
  // No teletransportar: sale por el hueco y conserva la velocidad real.
  entry.walkDirection = entry.exitDirection || entry.walkDirection || 1;
}

function getBuildingDamageState(group) {
  if (!group || !group.structure || group.structure.removed || group.fireLevel > 0.015) {
    return { work: 0, collapsed: false, brokenRatio: 0, displacedRatio: 0 };
  }
  const structure = group.structure;
  let damagedSprings = 0;
  let brokenSprings = 0;
  let damagedNodes = 0;
  let displacedNodes = 0;
  const springs = structure.springs || [];
  const nodes = structure.nodes || [];

  for (const spring of springs) {
    if (spring.broken) brokenSprings++;
    if (spring.broken || (spring.damage || 0) > 0.025 ||
        (spring.seismicFatigue || 0) > 0.025 || (spring.strain || 0) > 0.18) {
      damagedSprings++;
    }
  }
  for (const node of nodes) {
    if (!node || node.removed) continue;
    const displacement = Math.hypot(node.x - node.restX, node.y - node.restY);
    if (node.debris || displacement > 0.9) displacedNodes++;
    if (node.debris || (node.char || 0) > 0.04 || displacement > 0.42) damagedNodes++;
  }

  const brokenRatio = springs.length ? brokenSprings / springs.length : 0;
  const displacedRatio = nodes.length ? displacedNodes / nodes.length : 0;
  const work = damagedSprings + Math.ceil(damagedNodes * 0.2);
  // Un derrumbe severo necesita reconstruir toda la malla: reparar solo piezas
  // sueltas no basta cuando se ha perdido gran parte de la estructura.
  const collapsed = work > 0 && (brokenRatio >= 0.48 || displacedRatio >= 0.55);
  return { work, collapsed, brokenRatio, displacedRatio };
}

function countBuildingRepairWork(group) {
  return getBuildingDamageState(group).work;
}

function assignAdultNPCJobs(dt) {
  if (activeWorld !== "city") return;
  npcJobAssignmentTimer = Math.max(0, npcJobAssignmentTimer - dt);
  if (npcJobAssignmentTimer > 0) return;
  npcJobAssignmentTimer = 2.5;

  const genericWorkplaces = buildingGroups.filter(group =>
    group && !group.isHome && !group.serviceType &&
    group.structure && !group.structure.removed && group.fireLevel <= 0.015 &&
    group.structure.visual && group.structure.visual.doorway
  );
  const jobs = ["Recepcionista", "Técnico de mantenimiento", "Seguridad",
    "Limpieza", "Operador de instalaciones", "Archivista", "Conserje"];
  const assignedAdults = entries.filter(person =>
    person.kind === "npc" && !person.dead && !person.removed &&
    !person.isChild && (person.ageYears || 0) >= 18 && person.job
  );
  const usedJobs = new Set(assignedAdults.map(person => person.job));
  const unemployed = entries.filter(person =>
    person.kind === "npc" && !person.dead && !person.removed &&
    !person.temporaryVisitor &&
    (!person.foreignResident || person.insideBuilding === person.home) &&
    !person.isChild && (person.ageYears || 0) >= 18 &&
    !person.drivingVehicle && !person.job && !person.workplace && !person.jobApplication
  );

  const policeStaff = policeStation
    ? (policeStation.employees || []).filter(worker => worker && !worker.dead && !worker.removed).length
    : 0;
  const pendingPoliceApplications = entries.filter(person =>
    person.jobApplication && person.jobApplication.job === "Policía"
  ).length;
  let pendingCount = pendingPoliceApplications;
  let jobIndex = 0;

  for (const person of unemployed) {
    // Un adulto puede postularse a la comisaría: debe acudir, esperar
    // la evaluación y solo entonces recibe el empleo de policía.
    if (policeStation && policeStation.structure && !policeStation.structure.removed &&
        policeStaff + pendingCount < 3 &&
        (person.personality === "prudente" || Math.random() < 0.34)) {
      person.jobApplication = {
        job: "Policía",
        workplace: policeStation,
        timer: 4 + Math.random() * 4,
        approved: Math.random() < 0.88
      };
      pendingCount++;
      person.targetBuilding = policeStation;
      person.currentPlan = { type: "apply-for-job", group: policeStation, partner: null };
      person.thought = "Prepara su solicitud para entrar en la policía";
      person.speech = "Voy a presentar mi solicitud en la comisaría.";
      person.speechTimer = 3.8;
      if (person.insideBuilding && person.insideBuilding !== policeStation) {
        person.exitDirection = person.body.getPosition().x >= person.insideBuilding.centerX ? 1 : -1;
        person.aiState = "leaving";
      } else if (person.insideBuilding === policeStation) {
        person.aiState = "applying";
      } else {
        person.aiState = "approach";
      }
      continue;
    }

    const firefighterStaff = fireStation
      ? (fireStation.employees || []).filter(worker => worker && !worker.dead && !worker.removed).length
      : 0;
    const pendingFirefighters = entries.filter(person =>
      person.jobApplication && person.jobApplication.job === "Bombero"
    ).length;
    if (fireStation && fireStation.structure && !fireStation.structure.removed &&
        firefighterStaff + pendingFirefighters < 3 &&
        (person.personality === "prudente" || Math.random() < 0.18)) {
      person.jobApplication = {
        job: "Bombero",
        workplace: fireStation,
        timer: 3.5 + Math.random() * 3,
        approved: Math.random() < 0.9
      };
      person.targetBuilding = fireStation;
      person.currentPlan = { type: "apply-for-job", group: fireStation, partner: null };
      person.thought = "Prepara su solicitud para entrar al cuerpo de bomberos";
      person.speech = "Voy a solicitar trabajo en la estación de bomberos.";
      person.speechTimer = 3.8;
      if (person.insideBuilding) {
        person.exitDirection = person.body.getPosition().x >= person.insideBuilding.centerX ? 1 : -1;
        person.aiState = "leaving";
      } else {
        person.aiState = "approach";
      }
      continue;
    }

    if (!genericWorkplaces.length) continue;
    let workplace = null, lowestLoad = Infinity;
    for (const candidate of genericWorkplaces) {
      const staff = (candidate.employees || []).filter(worker =>
        worker && !worker.dead && !worker.removed
      ).length;
      const distance = Math.abs(candidate.centerX - person.body.getPosition().x);
      const score = staff * 3 + distance * 0.025;
      if (score < lowestLoad) { lowestLoad = score; workplace = candidate; }
    }
    if (!workplace) continue;
    let job = null;
    for (let attempt = 0; attempt < jobs.length; attempt++) {
      const candidateJob = jobs[(jobIndex + attempt) % jobs.length];
      if (!usedJobs.has(candidateJob)) {
        job = candidateJob;
        jobIndex = (jobIndex + attempt + 1) % jobs.length;
        break;
      }
    }
    if (!job) { job = jobs[jobIndex % jobs.length]; jobIndex = (jobIndex + 1) % jobs.length; }
    usedJobs.add(job);
    person.job = job;
    person.workplace = workplace;
    person.workScanTimer = job === "Técnico de mantenimiento" ? 0 : 8;
    person.thinkTimer = 1;
    person.currentPlan = { type: "go-to-work", group: workplace, partner: null };
    person.label = "Persona · " + person.name + " · " + job;
    workplace.employees = workplace.employees || [];
    workplace.employees.push(person);
    if (person.insideBuilding && person.insideBuilding !== workplace) {
      person.aiState = "leaving";
      person.exitDirection = person.body.getPosition().x >= person.insideBuilding.centerX ? 1 : -1;
      person.thought = "Sale para comenzar su trabajo como " + job.toLowerCase();
    } else if (person.insideBuilding === workplace) {
      person.aiState = "working";
      person.thought = "Comienza su trabajo como " + job.toLowerCase();
    } else {
      person.targetBuilding = workplace;
      person.aiState = "approach";
      person.thought = "Busca su puesto como " + job.toLowerCase();
    }
  }
}

// Bomberos: atienden únicamente focos de fuego en los dos primeros pisos.
function findNPCFirefighterTarget(person) {
  if (activeWorld !== "city" || !person || !person.body) return null;
  const position = person.body.getPosition();
  let best = null;
  let bestDistance = Infinity;
  for (const group of buildingGroups) {
    if (!group || group === fireStation || !group.structure ||
        group.structure.removed) continue;
    const heightLimit = (group.floorHeight || 2.8) * 2 + 0.3;
    for (const node of group.structure.nodes || []) {
      if (!node || node.removed) continue;
      const intensity = Math.max(node.surfaceFireIntensity || 0, node.fireIntensity || 0);
      const relativeHeight = node.y - (group.baseY || 0);
      if (intensity <= 0.12 || relativeHeight < -0.25 ||
          relativeHeight > heightLimit) continue;
      const distance = Math.hypot(node.x - position.x, relativeHeight - 0.8);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = { group, node, intensity, distance };
      }
    }
  }
  return best;
}

function suppressFireAtNode(targetNode, dt) {
  if (!targetNode || targetNode.removed) return false;
  const targetStructure = targetNode.body;
  const group = targetStructure && buildingGroups.find(item => item.structure === targetStructure);
  const heightLimit = group ? (group.floorHeight || 2.8) * 2 + 0.3 : Infinity;
  const baseY = group ? (group.baseY || 0) : -Infinity;
  let affected = 0;
  // Efecto de agua abstracto del juego: enfría y reduce el fuego en una zona pequeña.
  for (const structure of targetStructure ? [targetStructure] : []) {
    if (!structure || structure.removed) continue;
    for (const node of structure.nodes || []) {
      if (!node || node.removed ||
          Math.hypot(node.x - targetNode.x, node.y - targetNode.y) > 1.35) continue;
      if (group && structure === group.structure &&
          (node.y - baseY > heightLimit || node.y - baseY < -0.25)) continue;
      const oldSurface = node.surfaceFireIntensity || 0;
      const oldFire = node.fireIntensity || 0;
      if (oldSurface <= 0.01 && oldFire <= 0.01) continue;
      node.surfaceFireIntensity = Math.max(0, oldSurface - dt * 0.24);
      node.fireIntensity = Math.max(0, oldFire - dt * 0.22);
      node.temp = Math.max(20, (node.temp || 20) - dt * 22);
      node.wetness = clamp((node.wetness || 0) + dt * 0.22, 0, 0.92);
      node.moisture = clamp((node.moisture || 0) + dt * 0.08, 0, 0.92);
      if (node.fireIntensity <= 0.025) {
        node.fireIntensity = 0;
        node.fireSpreadTimer = Math.max(node.fireSpreadTimer || 0, 0.8);
        if (!Number.isFinite((node.materialProps || structure.materialProps).ignition) ||
            node.wetness >= 0.8 || node.moisture >= 0.8) node.burning = false;
      }
      if (node.surfaceFireIntensity <= 0.025) node.surfaceFireIntensity = 0;
      affected++;
    }
  }
  return affected > 0;
}

function updateNPCs(dt) {
  updateNPCDailySchedule(dt);
  updateNPCCommunications(dt);
  updateNPCFamilies(dt);
  updateNPCRelationships(dt);
  updateNPCAffectionSessions(dt);
  updateNPCSchoolSchedule(dt);
  updateNPCArrivals(dt);
  assignAdultNPCJobs(dt);
  for (const entry of entries) {
    if (entry.kind !== "npc" || entry.removed || entry.dead) continue;
    if (entry.drivingVehicle && !entry.drivingVehicle.removed) continue;
    if (entry.drivingVehicle && entry.drivingVehicle.removed) {
      releaseNPCFromVehicle(entry);
      entry.aiState = "wandering";
    }
    entry.affectionCooldown = Math.max(0, (entry.affectionCooldown || 0) - dt);
    entry.fireEscapeTimer = Math.max(0, (entry.fireEscapeTimer || 0) - dt);
    const body = entry.body;
    let position = body.getPosition();
    let velocity = body.getLinearVelocity();
    // Si intenta moverse sin avanzar, abandona la ruta bloqueada y busca otra.
    if (["approach", "leaving", "evacuating", "stairs", "working", "inside",
      "wandering", "flee", "seeking-safety", "socializing"].includes(entry.aiState)) {
      entry.stuckSampleTimer = (entry.stuckSampleTimer || 0) + dt;
      if (entry.stuckSampleTimer >= 0.8) {
        const currentPosition = body.getPosition();
        const previousPosition = entry.stuckSamplePosition || currentPosition;
        const moved = Math.hypot(currentPosition.x - previousPosition.x,
          currentPosition.y - previousPosition.y);
        const currentVelocity = body.getLinearVelocity();
        if (moved < 0.075 && Math.abs(currentVelocity.x) < 0.16 &&
            Math.abs(currentVelocity.y) < 0.16) {
          entry.stuckTimer = (entry.stuckTimer || 0) + entry.stuckSampleTimer;
        } else entry.stuckTimer = 0;
        entry.stuckSamplePosition = { x: currentPosition.x, y: currentPosition.y };
        entry.stuckSampleTimer = 0;
        // Las rutas de trabajo y estudio pueden atravesar buena parte de la ciudad.
        // Se tolera más tiempo sin avance antes de descartar una ruta válida.
        const routeTimeout = entry.targetBuilding &&
          (entry.targetBuilding === entry.workplace || entry.targetBuilding === citySchool)
          ? 12 : 3.2;
        if ((entry.stuckTimer || 0) >= routeTimeout &&
            entry.aiState !== "resting" && entry.aiState !== "repairing") {
          entry.stuckTimer = 0;
          if (entry.insideBuilding && entry.insideBuilding.structure &&
              !entry.insideBuilding.structure.removed) {
            const blockedBuilding = entry.insideBuilding;
            entry.avoidBuilding = blockedBuilding;
            entry.targetBuilding = null;
            entry.currentPlan = null;
            entry.exitDirection = position.x >= blockedBuilding.centerX ? 1 : -1;
            entry.aiState = "leaving";
            entry.thought = "Busca otra salida porque el camino está bloqueado";
          } else if (entry.targetBuilding &&
              (entry.targetBuilding === entry.workplace || entry.targetBuilding === citySchool)) {
            // Conserva el destino laboral/escolar y vuelve a intentarlo;
            // la siguiente actualización de ruta no lo sustituye por paseo libre.
            entry.aiState = "approach";
            entry.thinkTimer = 0.5;
            entry.body.setLinearVelocity(V(0, entry.body.getLinearVelocity().y));
            entry.thought = entry.targetBuilding === citySchool
              ? "Busca una entrada accesible a la escuela"
              : "Busca una entrada accesible a su trabajo";
          } else {
            entry.targetBuilding = null;
            entry.currentPlan = null;
            entry.socialTarget = null;
            entry.walkDirection = Math.random() < 0.5 ? -1 : 1;
            entry.aiState = "wandering";
            entry.thinkTimer = 1.5;
            entry.thought = "Cambia de ruta para evitar quedarse atascado";
          }
        }
      }
    }


    // Los NPC detectan el movimiento local del suelo y se avisan entre vecinos.
    const currentQuake = earthquakeEvent;
    if (currentQuake) {
      const localMotion = sampleEarthquakeMotion(currentQuake, position.x);
      const shakeLevel = Math.hypot(localMotion.ax || 0, localMotion.ay || 0);
      if (shakeLevel > 0.38 && entry.quakeEventRef !== currentQuake) {
        giveEarthquakeAlert(entry, currentQuake, true);
      }
    }
    // Los avisos de terremoto se comparten mediante recuerdos en conversaciones,
    // no mediante una orden global que teletransporte el conocimiento a todos.

    // Seguimiento de caída continuo, también en interiores.
    if (velocity.y < -0.2 || entry.airborne) {
      if (!entry.airborne) {
        entry.airborne = true;
        entry.fallPeakY = position.y;
        entry.maxDownwardSpeed = 0;
      }
      entry.fallPeakY = Math.max(entry.fallPeakY, position.y);
      entry.maxDownwardSpeed = Math.max(entry.maxDownwardSpeed, -velocity.y);
    }

    // Si pierde el piso estructural, el personaje sigue sujeto a gravedad y cae.
    if (entry.insideBuilding && entry.floorLevel > 0 &&
        !buildingFloorIntact(entry.insideBuilding, entry.floorLevel)) {
      entry.insideBuilding = null;
      entry.aiState = "falling";
      entry.thought = "El piso cedió";
      entry.airborne = true;
      entry.fallPeakY = position.y;
      entry.maxDownwardSpeed = Math.max(0, -velocity.y);
    }

    // Reacción de miedo: una persona viva detecta cuerpos sin vida cercanos.
    // La distancia y la diferencia de altura evitan reacciones a través de todo el mapa.
    let nearestCorpse = null;
    let corpseDistance = 8.5;
    for (const other of entries) {
      if (other === entry || other.kind !== "npc" || !other.dead || other.removed || other.buried) continue;
      const corpsePosition = other.body.getPosition();
      const dx = corpsePosition.x - position.x;
      const dy = corpsePosition.y - position.y;
      const distance = Math.hypot(dx, dy);
      if (distance < corpseDistance && Math.abs(dy) < 3.8) {
        corpseDistance = distance;
        nearestCorpse = { x: corpsePosition.x, y: corpsePosition.y };
      }
    }
    if (nearestCorpse) {
      const escapeDirection = position.x <= nearestCorpse.x ? -1 : 1;
      entry.walkDirection = escapeDirection;
      entry.fearTimer = 5.5;
      entry.fearSource = nearestCorpse;
      if (entry.insideBuilding) {
        entry.aiState = "evacuating";
        entry.thought = "¡Pánico! Busca salir al ver a una persona muerta";
      } else {
        entry.aiState = "flee";
        entry.thinkTimer = 5.5;
        entry.thought = "¡Pánico! Huye al ver a una persona muerta";
      }
    } else if (entry.fearTimer > 0) {
      entry.fearTimer = Math.max(0, entry.fearTimer - dt);
    }

    const group = entry.insideBuilding;

    if (entry.job === "Bombero") {
      const target = findNPCFirefighterTarget(entry);
      if (target) {
        entry.fireResponseTarget = target.group;
        entry.fireResponseNode = target.node;
        entry.fireResponseTimer = 0;
        if (entry.aiState !== "riding-firetruck") {
          entry.aiState = "waiting-firetruck";
          entry.thought = "Espera el camión de bomberos";
        }
      } else if (entry.fireResponseTarget) {
        entry.fireResponseTarget = null;
        entry.fireResponseNode = null;
        if (!group && (entry.aiState === "responding-fire" || entry.aiState === "firefighting")) {
          entry.aiState = "wandering";
          entry.thinkTimer = 1;
          entry.thought = "El incendio de su zona ya está controlado";
        }
      }
    }

    // El equipo espera o viaja en el camión; el vehículo aplica agua al llegar.
    if (entry.job === "Bombero" && entry.fireResponseTarget &&
        entry.aiState !== "riding-firetruck") {
      entry.aiState = "waiting-firetruck";
      entry.thought = "Espera el camión para acudir al incendio";
      const waitingVelocity = body.getLinearVelocity();
      body.applyForceToCenter(V(-waitingVelocity.x * body.getMass() * 5,
        -waitingVelocity.y * body.getMass() * 3), true);
      balanceNPC(entry);
      continue;
    }
    if (entry.job === "Bombero" && entry.aiState === "riding-firetruck") {
      const ridingVelocity = body.getLinearVelocity();
      body.applyForceToCenter(V(-ridingVelocity.x * body.getMass() * 5,
        -ridingVelocity.y * body.getMass() * 3), true);
      balanceNPC(entry);
      continue;
    }

    // Los visitantes permanecen poco tiempo y después salen del mapa.
    if (entry.temporaryVisitor) {
      entry.visitorRemaining = Math.max(0, (entry.visitorRemaining || 0) - dt);
      if (entry.visitorRemaining <= 0) entry.visitorDepartureRequested = true;
      if (entry.visitorDepartureRequested) {
        if (group) {
          if (entry.aiState !== "leaving" && entry.aiState !== "evacuating") {
            entry.exitDirection = entry.visitorExitDirection || 1;
            entry.aiState = "leaving";
            entry.thought = "Termina su visita y sale de la ciudad";
          }
        } else {
          entry.aiState = "departing";
        }
        if (entry.aiState === "departing") {
          const exitDirection = entry.visitorExitDirection || 1;
          driveNPC(entry, exitDirection, 1.05);
          const outside = exitDirection < 0
            ? position.x < -78
            : position.x > 78;
          if (outside) retireTemporaryVisitor(entry);
          else balanceNPC(entry);
          continue;
        }
      }
    }

    // Solicitudes de servicios públicos: policía o bomberos acuden a su estación.
    if (entry.jobApplication) {
      const application = entry.jobApplication;
      const target = application.workplace;
      if (!target || !target.structure || target.structure.removed ||
          target.fireLevel > 0.015) {
        entry.jobApplication = null;
        entry.targetBuilding = null;
        entry.aiState = group ? "inside" : "wandering";
      } else if (group === target) {
        application.timer -= dt;
        entry.aiState = "applying";
        entry.thought = "Espera la respuesta de su solicitud para el servicio público";
        const applicationVelocity = body.getLinearVelocity();
        body.applyForceToCenter(V(-applicationVelocity.x * body.getMass() * 5,
          -applicationVelocity.y * body.getMass() * 2), true);
        if (application.timer <= 0) {
          if (application.approved) {
            entry.job = application.job;
            entry.workplace = target;
            target.employees = target.employees || [];
            if (!target.employees.includes(entry)) target.employees.push(entry);
            entry.label = "Persona · " + entry.name + " · " + application.job;
            entry.workScanTimer = 8;
            entry.thinkTimer = 4;
            entry.aiState = "working";
            entry.thought = "Fue aceptado/a como " + application.job.toLowerCase();
            toast(entry.name + " se unió al cuerpo de " + application.job.toLowerCase() + "s");
          } else {
            entry.aiState = "inside";
            entry.thought = "Su solicitud para " + application.job.toLowerCase() + " no fue aceptada esta vez";
            entry.thinkTimer = 4;
            toast(entry.name + " no fue aceptado/a como " + application.job.toLowerCase());
          }
          entry.jobApplication = null;
          entry.targetBuilding = null;
          entry.currentPlan = null;
        }
        balanceNPC(entry);
        continue;
      } else if (group) {
        if (entry.aiState !== "leaving" && entry.aiState !== "evacuating") {
          entry.exitDirection = position.x >= group.centerX ? 1 : -1;
          entry.aiState = "leaving";
          entry.thought = "Sale para acudir a su solicitud policial";
        }
      } else {
        entry.targetBuilding = target;
        entry.aiState = "approach";
      }
    }

    // Los alumnos de 6 a 17 años acuden a clase; fuera del horario vuelven a casa.
    if (entry.isChild && (entry.ageYears || 0) >= 6 &&
        (entry.ageYears || 0) < 18 && citySchool && citySchool.structure &&
        !citySchool.structure.removed && citySchool.fireLevel <= 0.015 &&
        entry.aiState !== "evacuating" && entry.aiState !== "flee" &&
        entry.aiState !== "covering") {
      if (schoolIsOpen && group !== citySchool) {
        if (group) {
          if (entry.aiState !== "leaving") {
            entry.exitDirection = position.x >= group.centerX ? 1 : -1;
            entry.aiState = "leaving";
            entry.thought = "Sale para ir a la escuela";
          }
        } else {
          entry.targetBuilding = citySchool;
          entry.aiState = "approach";
          entry.thought = "Va a la escuela";
        }
      } else if (!schoolIsOpen && group === citySchool) {
        entry.exitDirection = position.x >= citySchool.centerX ? 1 : -1;
        entry.aiState = "leaving";
        entry.thought = "Regresa a casa al terminar las clases";
      } else if (!schoolIsOpen && !group && entry.home &&
          entry.home.structure && !entry.home.structure.removed) {
        entry.targetBuilding = entry.home;
        entry.aiState = "approach";
        entry.thought = "Vuelve a casa después de la escuela";
      }
      if (group === citySchool && schoolIsOpen &&
          entry.aiState !== "evacuating" && entry.aiState !== "leaving") {
        entry.aiState = "studying";
        entry.thought = "Está en clase";
        const studentVelocity = body.getLinearVelocity();
        body.applyForceToCenter(V(-studentVelocity.x * body.getMass() * 5,
          -studentVelocity.y * body.getMass() * 2), true);
        balanceNPC(entry);
        continue;
      }
    }

    // Los policías patrullan el barrio entre turnos dentro de la comisaría.
    if (!group && entry.job === "Policía" && entry.aiState === "patrolling") {
      entry.policePatrolTimer = Math.max(0, (entry.policePatrolTimer || 0) - dt);
      entry.policeTurnTimer = Math.max(0, (entry.policeTurnTimer || 0) - dt);
      if (entry.policeTurnTimer <= 0) {
        entry.walkDirection *= -1;
        entry.policeTurnTimer = 3 + Math.random() * 4;
      }
      if (entry.policePatrolTimer <= 0 && entry.workplace &&
          entry.workplace.structure && !entry.workplace.structure.removed) {
        entry.targetBuilding = entry.workplace;
        entry.aiState = "approach";
        entry.thought = "Vuelve a la comisaría tras la patrulla";
      } else {
        entry.thought = "Patrulla las calles del barrio";
        driveNPC(entry, entry.walkDirection, 0.62);
        balanceNPC(entry);
        continue;
      }
    }

    // Las personas que acordaron un encuentro van juntas al lugar elegido.
    if (entry.affectionSession && entry.affectionSession.active) {
      const session = entry.affectionSession;
      if (group && group !== session.home &&
          entry.aiState !== "evacuating" && entry.aiState !== "flee") {
        entry.exitDirection = position.x >= group.centerX ? 1 : -1;
        entry.aiState = "leaving";
        entry.thought = "Sale para encontrarse con " +
          (entry === session.personA ? session.personB.name : session.personA.name);
      } else if (!group && session.home && session.home.structure &&
          !session.home.structure.removed) {
        entry.targetBuilding = session.home;
        entry.aiState = "approach";
        entry.thinkTimer = Math.max(entry.thinkTimer, 1.1);
        entry.thought = "Se dirige a un lugar privado para estar juntos";
      }
    }

    // Los adultos salen de edificios y caminan para encontrarse con la persona
    // que están conociendo. No se teletransportan para formar la pareja.
    if (entry.partnerCandidate) {
      const candidate = entry.partnerCandidate;
      entry.partnerMeetTimer = Math.max(0, (entry.partnerMeetTimer || 0) - dt);
      if (candidate.dead || candidate.removed || candidate.partner ||
          candidate.partnerCandidate !== entry || entry.partnerMeetTimer <= 0) {
        if (candidate.partnerCandidate === entry) {
          candidate.partnerCandidate = null;
          candidate.partnerMeetTimer = 0;
          candidate.aiState = candidate.insideBuilding ? "inside" : "wandering";
        }
        entry.partnerCandidate = null;
        entry.partnerMeetTimer = 0;
        entry.aiState = group ? "inside" : "wandering";
        entry.thought = "Continúa con su día";
      } else if (group && entry.aiState !== "evacuating" &&
          entry.aiState !== "flee" && entry.aiState !== "leaving") {
        entry.exitDirection = position.x >= group.centerX ? 1 : -1;
        entry.aiState = "leaving";
        entry.thought = "Sale para encontrarse con " + candidate.name;
      }
    }

    if (!group && entry.partnerCandidate &&
        entry.aiState !== "flee" && entry.aiState !== "evacuating") {
      const candidate = entry.partnerCandidate;
      const candidatePosition = candidate.body.getPosition();
      const dx = candidatePosition.x - position.x;
      const distance = Math.hypot(dx, candidatePosition.y - position.y);
      if (!candidate.insideBuilding && distance < 4.2) {
        if (formAdultNPCPartnership(entry, candidate)) {
          entry.partnerCandidate = null;
          candidate.partnerCandidate = null;
          continue;
        }
      }
      entry.aiState = "seeking-partner";
      entry.thought = "Camina para encontrarse con " + candidate.name;
      driveNPC(entry, Math.sign(dx) || entry.walkDirection, 0.88);
      balanceNPC(entry);
      continue;
    }

    // La inspección no depende de que el técnico esté dentro de su oficina.
    if (entry.job === "Técnico de mantenimiento" && !entry.repairTarget &&
        entry.aiState !== "evacuating" && entry.aiState !== "flee" &&
        entry.aiState !== "approach" && entry.aiState !== "leaving") {
      entry.workScanTimer = Math.max(0, (entry.workScanTimer || 0) - dt);
      if (entry.workScanTimer <= 0) {
        entry.workScanTimer = 1.25;
        const workerPosition = body.getPosition();
        let candidate = null;
        let bestScore = -Infinity;
        let candidateDamageState = null;
        for (const building of buildingGroups) {
          const damageState = getBuildingDamageState(building);
          const work = damageState.work;
          if (!work) continue;
          const distance = Math.abs(building.centerX - workerPosition.x);
          const score = work * 2 - distance * 0.08;
          if (score > bestScore) {
            candidate = building;
            candidateDamageState = damageState;
            bestScore = score;
          }
        }
        if (candidate) {
          entry.repairTarget = candidate;
          entry.repairMode = candidateDamageState && candidateDamageState.collapsed ? "rebuild" : "repair";
          entry.repairProgress = 0;
          entry.repairRequiredTime = entry.repairMode === "rebuild"
            ? Math.max(12, 10 + (candidate.floors || 5) * 0.55)
            : 5;
          entry.repairTravelTimer = 0;
          if (group && candidate !== group) {
            entry.aiState = "leaving";
            entry.thought = "Sale a reparar " + candidate.label.toLowerCase();
          } else if (!group) {
            entry.aiState = "approach";
            entry.thought = "Se dirige a reparar " + candidate.label.toLowerCase();
          }
        }
      }
    }

    const quakeStillActive = !!(entry.quakeEventRef && earthquakeEvent === entry.quakeEventRef);
    if (entry.quakeResponse === "cover" && !quakeStillActive) {
      entry.covering = false;
      entry.quakeResponse = "post";
      if (group && group.structure && !group.structure.removed) {
        entry.aiState = "evacuating";
        entry.thought = "Sale con cuidado después del temblor";
      }
    }
    if (entry.quakeResponse === "cover" && quakeStillActive) {
      entry.covering = true;
      const coverTargetX = Number.isFinite(entry.safeTargetX) ? entry.safeTargetX : position.x;
      const coverDx = coverTargetX - position.x;
      if (Math.abs(coverDx) > 0.48) {
        driveNPC(entry, Math.sign(coverDx), 0.55);
        entry.thought = "Se mueve a una zona interior protegida";
      } else {
        const v = body.getLinearVelocity();
        body.applyForceToCenter(V(-v.x * body.getMass() * 4, -v.y * body.getMass() * 2), true);
        entry.thought = "Se protege hasta que termine el temblor";
      }
      entry.aiState = "covering";
      balanceNPC(entry);
      continue;
    }
    if (entry.quakeResponse === "seek" && !group) {
      const targetX = Number.isFinite(entry.safeTargetX) ? entry.safeTargetX : position.x;
      const dx = targetX - position.x;
      if (Math.abs(dx) < 0.55) {
        entry.quakeResponse = "safe";
        entry.safeTimer = 7 + Math.random() * 4;
        entry.aiState = "safe";
        entry.covering = false;
        entry.thought = "Está en un espacio abierto";
        entry.speech = "Aquí estamos a salvo.";
        entry.speechTimer = 2.5;
      } else {
        entry.aiState = "seeking-safety";
        entry.thought = "Busca un espacio abierto";
        driveNPC(entry, Math.sign(dx), 1.15);
      }
      balanceNPC(entry);
      continue;
    }
    if (entry.quakeResponse === "safe") {
      entry.aiState = "safe";
      entry.thought = "Permanece en un espacio abierto";
      balanceNPC(entry);
      continue;
    }

    // La reconstrucción completa no depende de que queden escaleras o pisos
    // transitables. El equipo de mantenimiento restaura la malla desde fuera.
    if (entry.job === "Técnico de mantenimiento" &&
        entry.repairTarget && entry.repairMode === "rebuild") {
      const target = entry.repairTarget;
      if (!target.structure || target.structure.removed || target.fireLevel > 0.015) {
        entry.repairTarget = null;
        entry.repairMode = null;
        entry.repairProgress = 0;
        entry.repairTravelTimer = 0;
        entry.aiState = group ? "inside" : "wandering";
        entry.thought = "Reconstrucción suspendida: estructura no disponible";
      } else {
        entry.aiState = "repairing";
        entry.thought = "Coordina la reconstrucción completa (" +
          Math.floor((entry.repairProgress || 0) / Math.max(1, entry.repairRequiredTime || 12) * 100) +
          "%)";
        entry.repairProgress = (entry.repairProgress || 0) + dt;
        const repairVelocity = body.getLinearVelocity();
        body.applyForceToCenter(V(
          -repairVelocity.x * body.getMass() * 4,
          -repairVelocity.y * body.getMass() * 2
        ), true);

        if (entry.repairProgress >= (entry.repairRequiredTime || 12)) {
          softMatter.repairBody(target.structure);
          syncSoftStructures();
          syncBuildingPhysics(1 / 60);
          entry.repairTarget = null;
          entry.repairMode = null;
          entry.repairProgress = 0;
          entry.repairTravelTimer = 0;
          entry.targetBuilding = null;
          entry.aiState = group === entry.workplace ? "working" : (group ? "inside" : "wandering");
          entry.thinkTimer = 1;
          entry.workScanTimer = 3;
          entry.thought = "Reconstrucción completa; estructura restaurada";
          toast("Reconstrucción completa · " + target.label);
        }
      }
      balanceNPC(entry);
      continue;
    }

    if (!group && entry.home && entry.home.structure && !entry.home.structure.removed &&
        entry.home.fireLevel <= 0.015 && entry.needs.rest > 0.82 &&
        entry.aiState !== "flee" && entry.aiState !== "evacuating" &&
        (entry.aiState !== "approach" || entry.targetBuilding !== entry.home)) {
      entry.targetBuilding = entry.home;
      entry.aiState = "approach";
      entry.currentPlan = { type: "go-home", group: entry.home, partner: null };
      entry.thought = "Vuelve a casa para descansar";
      entry.thinkTimer = 9;
    }

    if (group && group.structure && !group.structure.removed) {
      const door = group.structure.visual.doorway;
      entry.thinkTimer -= dt;
      if (group.fireLevel > 0.015) {
        entry.aiState = "evacuating";
        entry.thought = "Busca una salida por el humo";
        entry.health = Math.max(0, entry.health - dt * (2.5 + group.fireLevel * 18));
      }
      if (entry.health <= 0) {
        killNPC(entry, "exposición al humo");
        continue;
      }

      // Al cruzar la entrada, avanza un poco hacia el interior antes de descansar
      // o iniciar otra tarea. Así no se queda ocupando el hueco de la puerta.
      if ((entry.doorwayClearanceTimer || 0) > 0 &&
          entry.aiState !== "evacuating" && entry.aiState !== "leaving") {
        const clearanceX = entry.doorwayClearanceX;
        const dxToInterior = clearanceX - position.x;
        entry.doorwayClearanceTimer = Math.max(0, entry.doorwayClearanceTimer - dt);
        if (Number.isFinite(clearanceX) && Math.abs(dxToInterior) > 0.22 &&
            entry.doorwayClearanceTimer > 0) {
          driveNPC(entry, Math.sign(dxToInterior), 0.82);
          balanceNPC(entry);
          continue;
        }
        entry.doorwayClearanceTimer = 0;
      }

      if (entry.affectionSession && entry.affectionSession.active &&
          entry.affectionSession.home === group && group.fireLevel <= 0.015 &&
          entry.aiState !== "evacuating" && entry.aiState !== "leaving") {
        const session = entry.affectionSession;
        const side = entry === session.personA ? -1 : 1;
        const targetX = clamp(group.centerX + side * 0.43,
          group.x + 0.58, group.x + group.width - 0.58);
        const dx = targetX - position.x;
        if (Math.abs(dx) > 0.16) {
          driveNPC(entry, Math.sign(dx), 0.48);
        } else {
          const currentVelocity = body.getLinearVelocity();
          const mass = Math.max(0.1, body.getMass());
          body.applyForceToCenter(V(
            -currentVelocity.x * mass * 7,
            -currentVelocity.y * mass * 2.4
          ), true);
        }
        entry.aiState = "bonding";
        entry.thought = session.kind === "affair"
          ? "Pasa un momento a solas con " +
            (entry === session.personA ? session.personB.name : session.personA.name)
          : "Pasa un momento tranquilo con su pareja";
        balanceNPC(entry);
        continue;
      }

      if (entry.job === "Maestro/a" && group === entry.workplace &&
          entry.aiState !== "evacuating" && entry.aiState !== "leaving") {
        entry.aiState = "teaching";
        entry.thought = schoolIsOpen ? "Imparte clases a sus alumnos" : "Prepara las clases";
        const teacherVelocity = body.getLinearVelocity();
        body.applyForceToCenter(V(-teacherVelocity.x * body.getMass() * 5,
          -teacherVelocity.y * body.getMass() * 2), true);
        balanceNPC(entry);
        continue;
      }

      if (entry.home === group && group.fireLevel <= 0.015 &&
          entry.needs.rest > 0.15 && entry.aiState !== "evacuating" &&
          entry.aiState !== "leaving") {
        entry.aiState = "resting";
        entry.thought = "Descansa en su casa";
        const restVelocity = body.getLinearVelocity();
        body.applyForceToCenter(V(-restVelocity.x * body.getMass() * 3.2,
          -restVelocity.y * body.getMass() * 2.4), true);
        balanceNPC(entry);
        continue;
      }
      if (entry.aiState === "resting") {
        entry.aiState = "inside";
        entry.thought = "Ya descansó y vuelve a su rutina";
        entry.thinkTimer = 2;
      }

      // Los hijos permanecen con su familia; las evacuaciones y alertas sí los afectan.
      if (entry.isChild && group === entry.home && group.fireLevel <= 0.015 &&
          entry.aiState !== "evacuating" && entry.aiState !== "leaving") {
        entry.aiState = "inside";
        entry.thought = "Crece con su familia · " + Math.floor(entry.ageYears || 0) + " años";
        const childVelocity = body.getLinearVelocity();
        body.applyForceToCenter(V(-childVelocity.x * body.getMass() * 3,
          -childVelocity.y * body.getMass() * 2), true);
        balanceNPC(entry);
        continue;
      }

      // El técnico busca edificios dañados, sale a repararlos y después vuelve a su puesto.
      if (entry.job === "Técnico de mantenimiento" && group === entry.repairTarget &&
          group.fireLevel <= 0.015 && entry.aiState !== "evacuating") {
        const remainingWork = countBuildingRepairWork(group);
        if (remainingWork <= 0) {
          entry.repairTarget = null;
          entry.repairProgress = 0;
          if (group === entry.workplace) {
            entry.aiState = "working";
            entry.workScanTimer = 12;
          } else {
            entry.aiState = "leaving";
          }
          entry.thought = "Inspección terminada";
        } else {
          entry.aiState = "repairing";
          entry.repairProgress = (entry.repairProgress || 0) + dt;
          entry.thought = "Repara daños del edificio (" + remainingWork + " elementos)";
          if (entry.repairProgress >= (entry.repairRequiredTime || 12)) {
            softMatter.repairBody(group.structure);
            syncSoftStructures();
            syncBuildingPhysics(1 / 60);
            entry.repairTarget = null;
            entry.repairProgress = 0;
            if (group === entry.workplace) {
              entry.aiState = "working";
              entry.workScanTimer = 12;
            } else {
              entry.aiState = "leaving";
            }
            entry.thought = "Edificio reparado; vuelve a su puesto";
            entry.thinkTimer = 1.5;
            toast("Mantenimiento completado · " + group.label);
          } else {
            driveNPC(entry, entry.walkDirection, 0.32);
            balanceNPC(entry);
            continue;
          }
        }
      }

      // Los policías alternan vigilancia en la comisaría y patrullas exteriores.
      if (entry.job === "Policía" && group === entry.workplace &&
          entry.aiState !== "evacuating" && entry.aiState !== "leaving" &&
          entry.aiState !== "stairs") {
        if (entry.thinkTimer <= 0) {
          entry.exitDirection = position.x >= group.centerX ? 1 : -1;
          entry.aiState = "leaving";
          entry.thought = "Sale a patrullar el barrio";
        } else {
          entry.aiState = "working";
          driveNPC(entry, entry.walkDirection || 1, 0.28);
          balanceNPC(entry);
          continue;
        }
      }

      // Los demás empleados recorren su edificio durante la jornada.
      if (entry.job && group === entry.workplace && entry.job !== "Policía" &&
          entry.aiState !== "evacuating" && entry.aiState !== "leaving" &&
          entry.aiState !== "stairs") {
        if (entry.aiState !== "working") entry.aiState = "working";
        const jobPositionX = body.getPosition().x;
        if (jobPositionX < group.x + 0.38) entry.walkDirection = 1;
        if (jobPositionX > group.x + group.width - 0.38) entry.walkDirection = -1;
        if (entry.thinkTimer <= 0) {
          const highestWorkFloor = Math.min(group.floors - 1, 5);
          if (entry.floorLevel < highestWorkFloor && Math.random() < 0.28) {
            entry.targetFloor = entry.floorLevel + 1;
            entry.aiState = "stairs";
            entry.thought = "Se desplaza a otra planta para trabajar";
          } else {
            entry.walkDirection *= -1;
            entry.thinkTimer = 3 + Math.random() * 5;
            const activities = entry.job === "Recepcionista"
              ? ["Atiende la recepción", "Organiza las visitas", "Revisa las entradas"]
              : ["Revisa las instalaciones", "Hace mantenimiento", "Comprueba los equipos"];
            entry.thought = activities[Math.floor(Math.random() * activities.length)];
          }
        }
        if (entry.aiState === "working") {
          driveNPC(entry, entry.walkDirection, 0.58);
          balanceNPC(entry);
          continue;
        }
      }

      position = body.getPosition();
      if (entry.aiState === "evacuating" || entry.aiState === "leaving") {
        if (entry.floorLevel > 0) {
          const ramp = group.physicsRamps && group.physicsRamps[entry.floorLevel - 1];
          if (ramp) {
            const dxToUpper = ramp.upperX - position.x;
            // Primero alcanza la parte alta de la rampa y luego baja por su superficie.
            const targetX = Math.abs(dxToUpper) > 0.5 ? ramp.upperX : ramp.lowerX;
            driveNPC(entry, Math.sign(targetX - position.x), 1.05);
            if (position.y < ramp.lowerY + 0.7 &&
                Math.abs(position.x - ramp.lowerX) < 1.0) {
              entry.floorLevel--;
            }
          } else {
            driveNPC(entry, Math.sign(group.centerX - position.x), 0.8);
          }
        } else {
          const dx = door.x - position.x;
          driveNPC(entry, Math.sign(dx), 0.95);          if (Math.abs(dx) < 0.32) {
            entry.exitDirection = position.x >= group.centerX ? 1 : -1;
            leaveBuilding(entry, group, entry.aiState === "evacuating");
          }
        }
      } else if (entry.aiState === "stairs") {
        const ramp = group.physicsRamps && group.physicsRamps[entry.floorLevel];
        if (ramp) {
          const dxToLower = ramp.lowerX - position.x;
          const targetX = Math.abs(dxToLower) > 0.5 ? ramp.lowerX : ramp.upperX;
          driveNPC(entry, Math.sign(targetX - position.x), 1.0);
          if (position.y >= ramp.upperY - 0.55 &&
              Math.abs(position.x - ramp.upperX) < 1.05) {
            entry.floorLevel = entry.targetFloor;
            entry.aiState = entry.job && group === entry.workplace ? "working" : "inside";
            entry.thought = entry.job && group === entry.workplace
              ? "Continúa su jornada de trabajo"
              : "Llegó a la siguiente planta";
            entry.thinkTimer = 4 + Math.random() * 8;
          }
        } else {
          entry.aiState = entry.job && group === entry.workplace ? "working" : "inside";
          entry.thinkTimer = 1;
        }
      } else {
        const left = group.x + 0.32;
        const right = group.x + group.width - 0.32;
        if (position.x < left) entry.walkDirection = 1;
        if (position.x > right) entry.walkDirection = -1;
        if (entry.thinkTimer <= 0) {
          if (entry.floorLevel < Math.min(group.floors - 1, 6) &&
              Math.random() < 0.24) {
            entry.targetFloor = entry.floorLevel + 1;
            entry.aiState = "stairs";
            entry.thought = "Busca las escaleras";
          } else if (Math.random() < 0.16) {
            entry.aiState = "leaving";
            entry.thought = "Decidió salir";
          } else {
            entry.walkDirection *= -1;
            entry.thinkTimer = 4 + Math.random() * 8;
            entry.thought = "Recorriendo el interior";
          }
        }
        driveNPC(entry, entry.walkDirection, 0.72);
      }
      balanceNPC(entry);
      continue;
    }

    entry.thinkTimer -= dt;
    position = body.getPosition();
    velocity = body.getLinearVelocity();

    // Reparación exterior dedicada: evita depender de que el NPC cruce
    // correctamente una puerta o se registre dentro del edificio objetivo.
    if (entry.job === "Técnico de mantenimiento" && entry.repairTarget &&
        !group && entry.aiState !== "flee" && entry.aiState !== "evacuating") {
      const target = entry.repairTarget;
      if (!target.structure || target.structure.removed || target.fireLevel > 0.015) {
        entry.repairTarget = null;
        entry.repairProgress = 0;
        entry.aiState = "wandering";
        entry.thought = "Cancela el trabajo: el edificio no está disponible";
        entry.thinkTimer = 0.2;
      } else {
        const leftServiceX = target.x - 1.15;
        const rightServiceX = target.x + target.width + 1.15;
        const serviceX = Math.abs(position.x - leftServiceX) <= Math.abs(position.x - rightServiceX)
          ? leftServiceX
          : rightServiceX;
        const dx = serviceX - position.x;
        entry.repairTravelTimer = (entry.repairTravelTimer || 0) + dt;
        const arrivedAtServicePoint = Math.abs(dx) <= 1.0;
        const travelFallback = entry.repairTravelTimer >= 24;
        if (!arrivedAtServicePoint && !travelFallback) {
          entry.aiState = "approach";
          entry.thought = "Se dirige a reparar " + target.label.toLowerCase();
          driveNPC(entry, Math.sign(dx), 1.0);
        } else {
          entry.aiState = "repairing";
          entry.thought = arrivedAtServicePoint
            ? "Repara daños del edificio"
            : "Instala un equipo de reparación portátil";
          entry.repairProgress = (entry.repairProgress || 0) + dt;
          const repairVelocity = body.getLinearVelocity();
          body.applyForceToCenter(V(
            -repairVelocity.x * body.getMass() * 4,
            -repairVelocity.y * body.getMass() * 2
          ), true);
          if (entry.repairProgress >= (entry.repairRequiredTime || 6)) {
            softMatter.repairBody(target.structure);
            syncSoftStructures();
            syncBuildingPhysics(1 / 60);
            entry.repairTarget = null;
            entry.repairProgress = 0;
            entry.repairTravelTimer = 0;
            entry.targetBuilding = null;
            entry.aiState = "wandering";
            entry.thinkTimer = 0.2;
            entry.workScanTimer = 2;
            entry.thought = "Edificio reparado; vuelve a su puesto";
            toast("Mantenimiento completado · " + target.label);
          }
        }
        balanceNPC(entry);
        continue;
      }
    }

    if (entry.job && !entry.repairTarget && entry.aiState !== "approach" &&
        entry.aiState !== "flee" && entry.aiState !== "evacuating") {
      const destination = entry.workplace;
      if (destination && destination.structure && !destination.structure.removed &&
          destination.fireLevel <= 0.015) {
        entry.targetBuilding = destination;
        entry.aiState = "approach";
        entry.thought = "Regresa a su puesto de trabajo";
        entry.thinkTimer = 12;
      }
    }

    if (entry.aiState === "socializing" && !group) {
      const targetPerson = entry.socialTarget;
      if (!targetPerson || targetPerson.dead || targetPerson.removed || targetPerson.insideBuilding) {
        entry.socialTarget = null;
        entry.aiState = "wandering";
        entry.thinkTimer = 0.8;
      } else {
        const targetPosition = targetPerson.body.getPosition();
        const dx = targetPosition.x - position.x;
        const distance = Math.hypot(dx, targetPosition.y - position.y);
        if (distance <= 3.7) {
          if ((entry.conversationCooldown || 0) <= 0 &&
              (targetPerson.conversationCooldown || 0) <= 0) {
            beginNPCConversation(entry, targetPerson, chooseNPCSharedFact(entry, targetPerson));
          }
          entry.socialTarget = null;
          entry.aiState = "wandering";
          entry.thinkTimer = 2.5;
          entry.thought = "Terminó de conversar y decide qué hacer";
        } else {
          driveNPC(entry, Math.sign(dx), 0.9);
          entry.thought = "Se acerca a conversar con " + targetPerson.name;
          balanceNPC(entry);
          continue;
        }
      }
    }

    if (entry.aiState === "approach") {
      const target = entry.targetBuilding;
      if (!target || !target.structure || target.structure.removed || target.fireLevel > 0.015) {
        if (entry.repairTarget === target) entry.repairTarget = null;
        entry.aiState = "wandering";
        entry.targetBuilding = null;
        entry.thinkTimer = 1;
      } else {
        const door = target.structure.visual.doorway;
        const direction = Math.sign(door.x - position.x) || entry.walkDirection;
        driveNPC(entry, direction, 0.95);
        if (Math.abs(door.x - position.x) < 0.38 &&
            Math.abs(position.y - (door.baseY + entry.height * 0.5)) < 0.55) {
          entry.insideBuilding = target;
          entry.floorLevel = 0;
          entry.aiState = "inside";
          const inward = Math.sign(target.centerX - door.x) || direction;
          entry.doorwayClearanceX = door.x + inward * 0.82;
          entry.doorwayClearanceTimer = 1.6;
          entry.needs.curiosity = Math.max(0, (entry.needs.curiosity || 0) - 0.32);
          entry.thought = "Entró a explorar el interior";
          entry.thinkTimer = 4 + Math.random() * 8;
          // Conserva gravedad, velocidad y colisiones al cruzar el umbral.
        }
        balanceNPC(entry);
        continue;
      }
    }

    if (entry.aiState === "flee") {
      if (entry.thinkTimer <= 0) {
        entry.aiState = "wandering";
        entry.thought = "Explorando";
      } else {
        driveNPC(entry, entry.walkDirection, 1.1);
        balanceNPC(entry);
        continue;
      }
    }

    if (entry.affectionSession && entry.affectionSession.active && !group) {
      entry.targetBuilding = entry.affectionSession.home;
      entry.aiState = "approach";
      entry.thinkTimer = Math.max(entry.thinkTimer, 1.1);
    }

    if (entry.thinkTimer <= 0) {
      entry.thinkTimer = 2.2 + Math.random() * 2.1;
      entry.decisionTimer = (entry.decisionTimer || 0) + 1;
      const socialNeed = entry.needs.social || 0;
      const curiosityNeed = entry.needs.curiosity || 0;
      const socialUtility = socialNeed * (entry.personality === "sociable" ? 1.28 : 0.92);
      let socialTarget = null, socialDistance = Infinity;
      for (const candidate of entries) {
        if (candidate === entry || candidate.kind !== "npc" || candidate.dead ||
            candidate.removed || candidate.buried || candidate.insideBuilding ||
            candidate.aiState === "flee" || candidate.aiState === "evacuating") continue;
        const p = candidate.body.getPosition();
        const distance = Math.hypot(p.x - position.x, p.y - position.y);
        if (distance < socialDistance && distance < 10.5) {
          socialDistance = distance;
          socialTarget = candidate;
        }
      }
      const usefulSocialTarget = socialTarget &&
        socialUtility > 0.42 + socialDistance * 0.018;

      let exploreTarget = null, bestExploreUtility = -Infinity;
      for (const candidate of buildingGroups) {
        if (!candidate.structure || candidate.structure.removed ||
            candidate.fireLevel > 0.015 || candidate === entry.avoidBuilding ||
            !candidate.structure.visual || !candidate.structure.visual.doorway) continue;
        const door = candidate.structure.visual.doorway;
        const distance = Math.hypot(door.x - position.x,
          door.baseY - (position.y - entry.height * 0.5));
        if (distance > 10) continue;
        const recentlyVisited = (entry.goalHistory || []).includes(candidate);
        const curiosityBoost = entry.personality === "curioso" ? 0.2 : 0;
        const novelty = recentlyVisited ? -0.24 : 0.16;
        const utility = curiosityNeed * 0.82 + curiosityBoost + novelty -
          distance * 0.043;
        if (utility > bestExploreUtility) {
          bestExploreUtility = utility;
          exploreTarget = candidate;
        }
      }

      // Planifica según necesidades y recuerdos: socializar o explorar un lugar
      // poco conocido. No elige el primer edificio ni una dirección a ciegas.
      if (usefulSocialTarget && socialUtility >= bestExploreUtility) {
        entry.socialTarget = socialTarget;
        entry.lastGoal = "socializar";
        entry.aiState = "socializing";
        entry.thought = "Busca conversar con " + socialTarget.name;
        continue;
      }
      if (exploreTarget && bestExploreUtility > 0.34 &&
          bestExploreUtility > socialUtility * 0.72) {
        entry.targetBuilding = exploreTarget;
        entry.aiState = "approach";
        entry.lastGoal = "explorar";
        entry.currentPlan = { type: "explore", group: exploreTarget, partner: null };
        entry.goalHistory = (entry.goalHistory || []).filter(group => group !== exploreTarget);
        entry.goalHistory.push(exploreTarget);
        if (entry.goalHistory.length > 5) entry.goalHistory.shift();
        entry.thought = "Elige explorar " + exploreTarget.label.toLowerCase() +
          " porque le interesa y aún lo conoce poco";
        continue;
      }

      // Si no hay un objetivo prioritario, compara qué lado ofrece más espacio
      // y se aleja de incendios o edificios que ya detectó como problemáticos.
      const directionScore = direction => {
        let score = Math.random() * 0.08;
        for (const candidate of buildingGroups) {
          if (!candidate.structure || candidate.structure.removed) continue;
          const dx = candidate.centerX - position.x;
          if (Math.sign(dx) !== direction) continue;
          const distance = Math.abs(dx);
          if (candidate.fireLevel > 0.015 && distance < 8) score -= (8 - distance) * 0.11;
          if (candidate === entry.avoidBuilding && distance < 5) score -= (5 - distance) * 0.08;
        }
        return score;
      };
      entry.walkDirection = directionScore(-1) > directionScore(1) ? -1 : 1;
      entry.lastGoal = "recorrer el barrio";
      entry.thought = "Compara rutas y elige una zona más despejada";
    }

    if (activeWorld === "city") {
      for (const candidate of buildingGroups) {
        if (candidate.fireLevel <= 0.015) continue;
        const near = Math.abs(position.x - candidate.centerX) < candidate.width * 0.5 + 1.1 &&
          position.y < candidate.baseY + 2.8;
        if (near) {
          sendNPCAwayFromFire(entry, position);
          break;
        }
      }
    }
    driveNPC(entry, entry.walkDirection, 0.82);
    balanceNPC(entry);
  }
  syncNPCBuildingCollisionFilters();
}

function syncNPCBuildingCollisionFilters() {
  for (const entry of entries) {
    if (entry.kind !== "npc" || entry.removed || !entry.body) continue;
    const inside = !!(entry.insideBuilding && entry.insideBuilding.structure &&
      !entry.insideBuilding.structure.removed);
    const mode = inside ? "inside" : "outside";
    if (entry.buildingCollisionMode === mode) continue;

    const maskBits = inside ? NPC_INSIDE_MASK : NPC_OUTSIDE_MASK;
    for (const fixture of entry.characterFixtures || []) {
      if (!fixture || typeof fixture.setFilterData !== "function") continue;
      fixture.setFilterData({
        categoryBits: NPC_COLLISION_CATEGORY,
        maskBits,
        groupIndex: 0
      });
    }
    entry.buildingCollisionMode = mode;
  }
}

function processNPCBuildingCollapseImpacts() {
  if (activeWorld !== "city") return;
  const people = entries.filter(entry => entry.kind === "npc" && !entry.dead && !entry.removed);
  // Determina qué edificios alcanzaron el umbral de colapso. Esta comprobación
  // no depende de que la persona esté dentro: los escombros también pueden
  // alcanzar a NPC que estén fuera y atraviesen la estructura intacta.
  const collapsedGroups = new Set();
  for (const group of buildingGroups) {
    const structure = group && group.structure;
    if (!structure || structure.removed) continue;
    const springs = structure.springs || [];
    const nodes = structure.nodes || [];
    const brokenRatio = springs.length
      ? springs.filter(spring => spring.broken).length / springs.length
      : 0;
    const displacedRatio = nodes.length
      ? nodes.filter(node => node && !node.removed &&
          (node.debris || Math.hypot(node.x - node.restX, node.y - node.restY) > 0.9)
        ).length / nodes.length
      : 0;
    if (brokenRatio >= 0.48 || displacedRatio >= 0.55) collapsedGroups.add(group);
  }

  for (const person of people) {
    if (person.insideBuilding && collapsedGroups.has(person.insideBuilding)) {
      killNPC(person, "derrumbe");
      continue;
    }
    const p = person.body.getPosition();
    const footY = p.y - 0.72;
    const headY = p.y + 0.82;
    let hitByFallingStructure = false;

    for (const group of buildingGroups) {
      const structure = group && group.structure;
      if (!structure || structure.removed) continue;
      let fallingNodes = 0;
      let fastestDownward = 0;
      for (const node of structure.nodes) {
        if (!node || node.removed || !node.debris || node.vy > -1.45) continue;
        if (Math.abs(node.x - p.x) > 0.9 || node.y < footY - 0.2 || node.y > headY + 0.25) continue;
        fallingNodes++;
        fastestDownward = Math.max(fastestDownward, -node.vy);
      }
      if (fallingNodes >= 2 && fastestDownward >= 1.8) {
        hitByFallingStructure = true;
        break;
      }
    }
    if (hitByFallingStructure) killNPC(person, "derrumbe");
  }
}

function updateFireEffects(dt) {
  const groupByStructure = new Map();
  for (const group of buildingGroups) {
    if (group.structure) groupByStructure.set(group.structure, group);
  }

  // Incendios ambientales: procesa todas las mallas, incluidos barcos de madera,
  // no solo los edificios. La propagación de materiales se calcula en soft-matter.js.
  const structures = softMatter ? softMatter.bodies : [];
  // Fuentes de llama usadas solo para calcular la columna visual de aire caliente.
  // No generan calor adicional ni nuevas igniciones.
  const fireSources = [];
  for (const structure of structures) {
    if (!structure || structure.removed) continue;
    let active = 0;

    for (const node of structure.nodes) {
      if (node.removed) continue;
      let surfaceIntensity = node.surfaceFireIntensity || 0;

      // La capa superficial de la fachada es un efecto visual de edificios;
      // los incendios materiales de barcos y otras mallas usan fireIntensity.
      if (structure.visual && structure.visual.type === "building" && surfaceIntensity > 0) {
        if (!Number.isFinite(node.surfaceFuel)) node.surfaceFuel = 1;
        if (node.surfaceFuel > 0) {
          // El revestimiento superficial tiene una reserva finita: al agotarse,
          // el fuego se apaga y esa zona ya no puede reavivarse hasta repararla.
          node.surfaceFuel = Math.max(0, node.surfaceFuel - dt * (0.006 + surfaceIntensity * 0.005));
          surfaceIntensity = Math.max(0, surfaceIntensity - dt * 0.004);
          if (node.surfaceFuel <= 0) surfaceIntensity = 0;
        } else {
          surfaceIntensity = 0;
        }
        node.surfaceFireIntensity = surfaceIntensity;
        if (surfaceIntensity > 0.12 && node.surfaceFuel > 0) {
          node.surfaceFireSpreadTimer = (node.surfaceFireSpreadTimer || 0) - dt;
          if (node.surfaceFireSpreadTimer <= 0) {
            node.surfaceFireSpreadTimer = 0.42 + Math.random() * 0.48;
            if (Math.random() < 0.24) {
              const candidates = node.neighbors.filter(neighbor =>
                neighbor && !neighbor.removed && (neighbor.surfaceFireIntensity || 0) < 0.12 &&
                (!Number.isFinite(neighbor.surfaceFuel) || neighbor.surfaceFuel > 0) &&
                (neighbor.wetness || 0) < 0.8 && (neighbor.moisture || 0) < 0.8
              );
              if (candidates.length) {
                const next = candidates[Math.floor(Math.random() * candidates.length)];
                next.surfaceFireIntensity = 0.3 + Math.random() * 0.28;
                next.surfaceFireSpreadTimer = 0.45;
              }
            }
          }
        }
      }

      const intensity = Math.max(node.fireIntensity || 0, surfaceIntensity);
      if (intensity <= 0.03) continue;
      active++;
      if (fireSources.length < 720) {
        fireSources.push({ x: node.x, y: node.y, intensity });
      }
      node.fireSmokeTimer -= dt;
      if (node.fireSmokeTimer <= 0 && fireSmokeParticles.length < 480) {
        const air = atmosphere ? atmosphere.windAt(node.x, node.y) : { x: 0, y: 0 };
        fireSmokeParticles.push({
          x: node.x + (Math.random() - 0.5) * 0.16,
          y: node.y + 0.12,
          vx: air.x * 0.035 + (Math.random() - 0.5) * 0.12,
          vy: 0.28 + intensity * 0.38 + Math.random() * 0.18,
          radius: 0.14 + Math.random() * 0.16,
          age: 0, life: 4.5 + Math.random() * 2.6
        });
        node.fireSmokeTimer = 0.22 + Math.random() * 0.35;
      }

      // Brasas visuales de corta duración; no tienen cuerpo físico ni dañan objetos.
      if (intensity > 0.42 && fireEmberParticles.length < 360) {
        if (!Number.isFinite(node.fireEmberTimer)) node.fireEmberTimer = Math.random() * 0.35;
        node.fireEmberTimer -= dt;
        if (node.fireEmberTimer <= 0) {
          const air = atmosphere ? atmosphere.windAt(node.x, node.y) : { x: 0, y: 0 };
          fireEmberParticles.push({
            x: node.x + (Math.random() - 0.5) * 0.12,
            y: node.y + 0.08,
            vx: air.x * 0.035 + (Math.random() - 0.5) * 0.48,
            vy: 0.65 + Math.random() * 1.05,
            age: 0,
            life: 0.55 + Math.random() * 0.85,
            size: 1 + Math.random() * 1.5
          });
          node.fireEmberTimer = 0.18 + Math.random() * 0.42;
        }
      }
    }

    const group = groupByStructure.get(structure);
    if (group) group.fireLevel = clamp(active / 7, 0, 1);
  }

  for (const group of buildingGroups) {
    if (!group.structure || group.structure.removed) group.fireLevel = 0;
  }

  // Aproximación de convección: los gases calientes ascienden y arrastran el
  // humo; la columna se ensancha al alejarse de las llamas.
  const sampleFireUpdraft = (x, y) => {
    let lift = 0;
    for (const source of fireSources) {
      const dy = y - source.y;
      if (dy < -0.35 || dy > 8) continue;
      const spread = 0.58 + Math.max(0, dy) * 0.16;
      const dx = x - source.x;
      const horizontal = Math.exp(-(dx * dx) / (2 * spread * spread));
      const vertical = Math.exp(-Math.max(0, dy) * 0.15);
      lift += source.intensity * horizontal * vertical;
      if (lift >= 2.2) return 2.2;
    }
    return clamp(lift, 0, 2.2);
  };

  for (const smoke of fireSmokeParticles) {
    smoke.age += dt;
    const air = atmosphere ? atmosphere.windAt(smoke.x, smoke.y) : { x: 0, y: 0 };
    const updraft = sampleFireUpdraft(smoke.x, smoke.y);
    // Arrastre del aire + pequeñas oscilaciones turbulentas, sin trayectorias rígidas.
    const turbulence = Math.sin(smoke.age * 2.7 + smoke.x * 1.9) *
      (0.035 + updraft * 0.035);
    smoke.vx += (air.x * 0.045 - smoke.vx * 0.32 + turbulence) * dt;
    smoke.vx = clamp(smoke.vx, -3.4, 3.4);
    // La flotabilidad mantiene el humo ascendiendo; el arrastre limita su velocidad.
    smoke.vy += (0.15 + updraft * 0.58 - smoke.vy * 0.34) * dt;
    smoke.vy = clamp(smoke.vy, 0.1, 2.2);
    smoke.x += smoke.vx * dt;
    smoke.y += smoke.vy * dt;
    smoke.radius += dt * (0.06 + Math.min(0.08, updraft * 0.035));
  }
  fireSmokeParticles = fireSmokeParticles.filter(smoke => smoke.age < smoke.life);

  for (const ember of fireEmberParticles) {
    ember.age += dt;
    const air = atmosphere ? atmosphere.windAt(ember.x, ember.y) : { x: 0, y: 0 };
    const updraft = sampleFireUpdraft(ember.x, ember.y);
    ember.vx += (air.x * 0.035 - ember.vx * 0.16) * dt;
    // La gravedad sigue actuando; la corriente caliente solo modera la caída.
    ember.vy += (updraft * 0.12 - 0.22) * dt;
    ember.x += ember.vx * dt;
    ember.y += ember.vy * dt;
  }
  fireEmberParticles = fireEmberParticles.filter(ember => ember.age < ember.life);
}
function chooseNPCFireEscapeDirection(person, position = null) {
  if (!person || !person.body) return 1;
  if ((person.fireEscapeTimer || 0) > 0 &&
      (person.fireEscapeDirection === -1 || person.fireEscapeDirection === 1)) {
    return person.fireEscapeDirection;
  }

  const p = position || person.body.getPosition();
  const sources = [];
  const burningGroups = [];
  for (const group of buildingGroups) {
    if (!group.structure || group.structure.removed || group.fireLevel <= 0.015) continue;
    burningGroups.push(group);
    for (const node of group.structure.nodes || []) {
      if (!node || node.removed) continue;
      const intensity = Math.max(node.fireIntensity || 0, node.surfaceFireIntensity || 0);
      if (intensity <= 0.12 || Math.abs(node.x - p.x) > 12 ||
          Math.abs(node.y - p.y) > 9) continue;
      const verticalGap = node.y < p.y - 0.72 ? p.y - 0.72 - node.y :
        node.y > p.y + 0.72 ? node.y - (p.y + 0.72) : 0;
      sources.push({ x: node.x, y: node.y, intensity, verticalGap });
    }
  }

  const pathRisk = direction => {
    const endX = p.x + direction * 7.5;
    const minX = Math.min(p.x, endX);
    const maxX = Math.max(p.x, endX);
    let risk = 0;
    for (const source of sources) {
      const closestX = clamp(source.x, minX, maxX);
      const dx = Math.abs(source.x - closestX);
      const distance = Math.hypot(dx, source.verticalGap);
      const pathFactor = source.x >= minX && source.x <= maxX ? 1.35 : 0.72;
      risk += source.intensity * pathFactor / Math.pow(0.5 + distance, 2);
    }
    // If both directions are similarly exposed, prefer the nearer exit from
    // a burning building instead of crossing its footprint.
    for (const group of burningGroups) {
      const insideFootprint = p.x >= group.x - 0.3 && p.x <= group.x + group.width + 0.3;
      if (!insideFootprint) continue;
      const exitDistance = direction < 0
        ? p.x - group.x + 0.8
        : group.x + group.width + 0.8 - p.x;
      risk += Math.max(0, exitDistance) * 0.018;
    }
    return risk;
  };

  const leftRisk = pathRisk(-1);
  const rightRisk = pathRisk(1);
  let direction;
  if (Math.abs(leftRisk - rightRisk) < 0.0001) {
    // Desempate estable para evitar que cambie de dirección cada fotograma.
    direction = person.walkDirection === -1 ? -1 : 1;
  } else {
    direction = leftRisk < rightRisk ? -1 : 1;
  }
  person.fireEscapeDirection = direction;
  person.fireEscapeTimer = 1.15;
  return direction;
}

function sendNPCAwayFromFire(person, position = null) {
  if (!person || person.dead || person.removed) return;
  const p = position || person.body.getPosition();
  person.walkDirection = chooseNPCFireEscapeDirection(person, p);
  person.aiState = "flee";
  person.thinkTimer = Math.max(person.thinkTimer || 0, 3.2);
  person.mood = "asustado";
  person.stress = Math.max(person.stress || 0, 0.9);
  person.thought = "Busca una ruta que se aleje de las llamas";
}

function updateNPCFireExposure(dt) {
  if (activeWorld !== "city") return;
  const people = entries.filter(entry => entry.kind === "npc" && !entry.dead && !entry.removed);
  for (const person of people) {
    if (person.insideBuilding) continue; // El daño interior por humo ya se procesa en updateNPCs.
    const p = person.body.getPosition();
    let nearestFlame = Infinity;
    let flameIntensity = 0;
    for (const group of buildingGroups) {
      if (!group.structure || group.structure.removed || group.fireLevel <= 0.015) continue;
      for (const node of group.structure.nodes) {
        const intensity = Math.max(node.fireIntensity || 0, node.surfaceFireIntensity || 0);
        if (intensity <= 0.16) continue;
        const dx = node.x - p.x;
        const bodyBottom = p.y - 0.72;
        const bodyTop = p.y + 0.72;
        const verticalGap = node.y < bodyBottom ? bodyBottom - node.y :
          node.y > bodyTop ? node.y - bodyTop : 0;
        const distance = Math.hypot(dx, verticalGap);
        if (distance < nearestFlame) {
          nearestFlame = distance;
          flameIntensity = intensity;
        }
      }
    }

    if (nearestFlame < 0.46) {
      person.health = Math.max(0, person.health - dt * (15 + flameIntensity * 26));
      person.fireExposure = (person.fireExposure || 0) + dt;
      person.mood = "asustado";
      person.stress = Math.max(person.stress || 0, 0.9);
      sendNPCAwayFromFire(person, p);
      if (person.health <= 0) killNPC(person, "quemaduras");
    } else if (nearestFlame < 2.6) {
      person.smokeExposure = (person.smokeExposure || 0) + dt;
      sendNPCAwayFromFire(person, p);
      person.health = Math.max(0, person.health - dt * 0.65);
      if (person.health <= 0) killNPC(person, "exposición al humo");
    } else {
      person.fireExposure = Math.max(0, (person.fireExposure || 0) - dt * 0.35);
    }
  }
}

function drawFirefighterStreams() {
  if (activeWorld !== "city") return;
  const truck = entries.find(entry =>
    entry && entry.kind === "vehicle" && entry.vehicleType === "firetruck" &&
    entry.state === "fighting" && entry.targetNode && !entry.targetNode.removed
  );
  if (truck) {
    const a = worldToScreen(
      truck.x + truck.direction * truck.width * 0.43,
      truck.laneY + 0.42
    );
    const b = worldToScreen(truck.targetNode.x, truck.targetNode.y);
    ctx.save();
    ctx.strokeStyle = "rgba(112, 205, 255, 0.86)";
    ctx.lineWidth = Math.max(2.5, view.scale * 0.065);
    ctx.lineCap = "round";
    ctx.shadowColor = "rgba(72, 174, 255, 0.58)";
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo((a.x + b.x) * 0.5, (a.y + b.y) * 0.5 - 9, b.x, b.y);
    ctx.stroke();
    ctx.restore();
  }
  for (const person of entries) {
    if (!person || person.kind !== "npc" || person.dead || person.removed ||
        person.job !== "Bombero" || person.aiState !== "firefighting" ||
        !person.fireResponseNode || person.fireResponseNode.removed) continue;
    const from = person.body.getPosition();
    const to = person.fireResponseNode;
    const a = worldToScreen(from.x, from.y + 0.48);
    const b = worldToScreen(to.x, to.y);
    const midX = (a.x + b.x) * 0.5;
    const midY = (a.y + b.y) * 0.5 - Math.min(24, Math.abs(a.y - b.y) * 0.12);
    ctx.save();
    ctx.strokeStyle = "rgba(112, 205, 255, 0.82)";
    ctx.lineWidth = Math.max(2, view.scale * 0.055);
    ctx.lineCap = "round";
    ctx.shadowColor = "rgba(72, 174, 255, 0.55)";
    ctx.shadowBlur = 7;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo(midX, midY, b.x, b.y);
    ctx.stroke();
    ctx.restore();
  }
}

function drawFireEffects(time) {
  // Humo volumétrico suave con bordes transparentes y pequeñas variaciones de forma.
  for (const smoke of fireSmokeParticles) {
    const progress = clamp(smoke.age / smoke.life, 0, 1);
    const fade = Math.pow(1 - progress, 1.35);
    const p = worldToScreen(smoke.x, smoke.y);
    const radius = Math.max(3, smoke.radius * view.scale);
    const gradient = ctx.createRadialGradient(
      p.x - radius * 0.12, p.y - radius * 0.12, radius * 0.04,
      p.x, p.y, radius
    );
    gradient.addColorStop(0, "rgba(38, 43, 47, " + (fade * 0.30) + ")");
    gradient.addColorStop(0.48, "rgba(67, 73, 77, " + (fade * 0.22) + ")");
    gradient.addColorStop(0.82, "rgba(91, 97, 100, " + (fade * 0.10) + ")");
    gradient.addColorStop(1, "rgba(100, 105, 108, 0)");
    ctx.save();
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = fade * 0.09;
    ctx.fillStyle = "#81888b";
    ctx.beginPath();
    ctx.ellipse(p.x - radius * 0.28, p.y + radius * 0.08, radius * 0.58, radius * 0.42, -0.25, 0, Math.PI * 2);
    ctx.ellipse(p.x + radius * 0.25, p.y - radius * 0.12, radius * 0.50, radius * 0.38, 0.22, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const structures = softMatter ? softMatter.bodies : [];
  // Solo representa los incendios ambientales de las mallas. Las llamas son gráficas:
  // no crean fuerzas, calor, colisiones ni nuevas fuentes de ignición.
  for (const structure of structures) {
    if (!structure || structure.removed) continue;
    for (const node of structure.nodes) {
      const intensity = Math.max(node.fireIntensity || 0, node.surfaceFireIntensity || 0);
      if (intensity <= 0.12) continue;
      const p = worldToScreen(node.x, node.y);
      if (p.x < -90 || p.x > viewWidth + 90 || p.y < -100 || p.y > viewHeight + 90) continue;

      const alpha = clamp(intensity, 0, 1);
      const phase = time * 0.012 + (node.row || 0) * 1.71 + (node.col || 0) * 2.37;
      const air = atmosphere ? atmosphere.windAt(node.x, node.y) : { x: 0, y: 0 };
      const windLean = clamp(air.x / 18, -0.9, 0.9);
      const flicker = 0.78 + Math.sin(phase) * 0.13 + Math.sin(phase * 1.83 + 0.7) * 0.09;
      const height = Math.max(18, view.scale * (1.65 + intensity * 2.75) * flicker);
      const width = Math.max(12, height * (0.46 + 0.10 * Math.sin(phase * 1.2)));

      ctx.save();
      ctx.globalAlpha = alpha;

      // Resplandor cálido alrededor de la base.
      const glowRadius = height * 1.55;
      const glow = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, glowRadius);
      glow.addColorStop(0, "rgba(255, 157, 55, 0.34)");
      glow.addColorStop(0.42, "rgba(244, 91, 28, 0.16)");
      glow.addColorStop(1, "rgba(232, 74, 20, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(p.x, p.y, glowRadius, 0, Math.PI * 2);
      ctx.fill();

      ctx.translate(p.x, p.y);
      const outer = ctx.createLinearGradient(0, height * 0.25, 0, -height);
      outer.addColorStop(0, "#ffd36a");
      outer.addColorStop(0.28, "#ff9b38");
      outer.addColorStop(0.72, "#f05a24");
      outer.addColorStop(1, "rgba(186, 48, 20, 0.08)");

      // Silueta exterior irregular, con punta que cambia de posición en cada fotograma.
      // La llama se inclina con el viento, pero su base permanece en el combustible.
      const lean = Math.sin(phase * 0.76) * width * 0.20 +
        windLean * width * 0.62;
      ctx.fillStyle = outer;
      ctx.beginPath();
      ctx.moveTo(-width * 0.48, height * 0.20);
      ctx.quadraticCurveTo(-width * 0.72, -height * 0.22, -width * 0.14 + lean * 0.25, -height * 0.72);
      ctx.quadraticCurveTo(width * 0.04 + lean, -height * 1.18, width * 0.22 + lean, -height * 0.70);
      ctx.quadraticCurveTo(width * 0.76, -height * 0.20, width * 0.46, height * 0.20);
      ctx.quadraticCurveTo(0, height * 0.38, -width * 0.48, height * 0.20);
      ctx.closePath();
      ctx.fill();

      // Lengua interior más luminosa.
      const inner = ctx.createLinearGradient(0, height * 0.16, 0, -height * 0.72);
      inner.addColorStop(0, "#fff1a0");
      inner.addColorStop(0.38, "#ffc04e");
      inner.addColorStop(1, "rgba(255, 111, 33, 0.04)");
      ctx.fillStyle = inner;
      ctx.beginPath();
      ctx.moveTo(-width * 0.25, height * 0.16);
      ctx.quadraticCurveTo(-width * 0.34, -height * 0.24, -width * 0.02, -height * 0.60);
      ctx.quadraticCurveTo(width * 0.18 + lean * 0.25, -height * 0.82, width * 0.24, -height * 0.28);
      ctx.quadraticCurveTo(width * 0.30, height * 0.02, -width * 0.25, height * 0.16);
      ctx.closePath();
      ctx.fill();

      // Dos lenguas laterales amplían la silueta y rompen el aspecto de pequeñas velas.
      for (let tongue = 0; tongue < 2; tongue++) {
        const side = tongue === 0 ? -1 : 1;
        const tongueX = side * width * (0.42 + 0.05 * Math.sin(phase + tongue)) +
          windLean * width * 0.24;
        const tongueHeight = height * (0.58 + 0.12 * Math.sin(phase * 1.4 + tongue * 2));
        const tongueWidth = width * (0.48 + 0.08 * Math.cos(phase + tongue));
        const tongueGradient = ctx.createLinearGradient(tongueX, height * 0.12, tongueX, -tongueHeight);
        tongueGradient.addColorStop(0, "#ffb347");
        tongueGradient.addColorStop(0.45, "#ff7130");
        tongueGradient.addColorStop(1, "rgba(207, 53, 21, 0.02)");
        ctx.globalAlpha = alpha * 0.86;
        ctx.fillStyle = tongueGradient;
        ctx.beginPath();
        ctx.moveTo(tongueX - tongueWidth * 0.43, height * 0.12);
        ctx.quadraticCurveTo(tongueX - tongueWidth * 0.62, -tongueHeight * 0.22,
          tongueX - tongueWidth * 0.08, -tongueHeight * 0.68);
        ctx.quadraticCurveTo(tongueX + tongueWidth * 0.28, -tongueHeight * 1.12,
          tongueX + tongueWidth * 0.42, -tongueHeight * 0.44);
        ctx.quadraticCurveTo(tongueX + tongueWidth * 0.68, height * 0.02,
          tongueX - tongueX * 0.02, height * 0.16);
        ctx.closePath();
        ctx.fill();
      }

      // Núcleo pequeño amarillo-blanco que da sensación de temperatura intensa.
      ctx.globalAlpha = alpha * 0.72;
      ctx.fillStyle = "#fff4c2";
      ctx.beginPath();
      ctx.ellipse(-width * 0.025, height * 0.025, width * 0.12, height * 0.19, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // Chispas ligeras: partículas decorativas independientes de la simulación física.
  for (const ember of fireEmberParticles) {
    const fade = Math.max(0, 1 - ember.age / ember.life);
    const p = worldToScreen(ember.x, ember.y);
    const pulse = 0.72 + Math.sin(time * 0.04 + ember.x * 3) * 0.28;
    ctx.save();
    ctx.globalAlpha = fade * pulse * 0.9;
    ctx.fillStyle = "#ffcf68";
    ctx.shadowColor = "#ff762c";
    ctx.shadowBlur = 5;
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(1, ember.size * fade), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}
function applyBuoyancy() {
  if (activeWorld === "ocean" && ocean) ocean.step(entries, 1 / 60);
}

function frame(time) {
  requestAnimationFrame(frame);
  const dt = Math.min((time - (lastFrame || time)) / 1000, 0.04);
  lastFrame = time;

  // Desplazamiento de cámara proporcional al tamaño visible, independiente
  // de la velocidad de simulación o de si el mundo está pausado.
  let cameraDX = 0, cameraDY = 0;
  if (cameraKeys.has("ArrowLeft")) cameraDX--;
  if (cameraKeys.has("ArrowRight")) cameraDX++;
  if (cameraKeys.has("ArrowUp")) cameraDY++;
  if (cameraKeys.has("ArrowDown")) cameraDY--;
  if (cameraDX || cameraDY) {
    const length = Math.hypot(cameraDX, cameraDY);
    const worldUnitsPerSecond = 430 / Math.max(14, view.scale);
    view.x += cameraDX / length * worldUnitsPerSecond * dt;
    view.y += cameraDY / length * worldUnitsPerSecond * dt;
  }

  if (world && !paused && speed > 0) {
    simulationVisualTime += dt * speed * 1000;
    worldClock = (worldClock + dt * speed) % WORLD_DAY_SECONDS;
    accumulator += dt * speed;
    while (accumulator >= 1 / 60) {
      updateNPCs(1 / 60);
      updateCityVehicles(1 / 60);
      updateBlueImpactEffects(1 / 60);
      updateGravityWells(1 / 60);
      currentGroundMotion = advanceEarthquake(1 / 60);
      if (atmosphere) atmosphere.step(entries, 1 / 60);
      applyBuoyancy();
      world.step(1 / 60);
      if (softMatter) {
        if (activeWorld === "ocean") {
          for (const entry of entries) {
            if (entry.kind !== "ship" || !entry.softBody) continue;
            const center = entry.body.getPosition().x;
            for (const node of entry.softBody.nodes) {
              if (node.row > 2) continue;
              const compartment = (entry.compartments || []).reduce((best, item) =>
                Math.abs(item.x - (node.x - center)) < Math.abs(best.x - (node.x - center)) ? item : best,
                entry.compartments[0]);
              if (compartment) node.moisture = clamp(compartment.water * 0.85, 0, 1);
            }
          }
        }
        softMatter.step(1 / 60, {
          groundY: activeWorld === "ocean" ? -8 : 0,
          windX: atmosphere ? atmosphere.windAt(0, 0).x : 0,
          windY: atmosphere ? atmosphere.windAt(0, 0).y : 0,
          airVelocityAt: atmosphere ? (x, y) => atmosphere.windAt(x, y) : null,
          airDensity: atmosphere ? atmosphere.density : 1.225,
          airDensityAt: atmosphere ? y => atmosphere.airDensityAt(y) : null,
          groundMotion: currentGroundMotion,
          groundMotionAt: currentGroundMotion && currentGroundMotion.at ? x => currentGroundMotion.at(x) : null,
          seismicAcceleration: currentGroundMotion ? { x: currentGroundMotion.ax, y: currentGroundMotion.ay } : null,
          seismicAccelerationAt: currentGroundMotion && currentGroundMotion.at ? (x, y) => currentGroundMotion.at(x) : null,
          waterSurfaceAt: activeWorld === "ocean" && ocean ? x => ocean.surfaceAt(x) : null,
          waterCurrentAt: activeWorld === "ocean" && ocean ? (x, y) => ocean.currentAt(x, y) : null,
          waterDensity: 1,
          // Los NPC son personajes móviles, no cuerpos de prueba para empujar la malla.
          // Excluirlos evita que sus pasos transfieran fuerzas artificiales a la estructura.
          // Ni personas ni vehículos ejercen presión sobre la malla estructural.
          colliders: entries.filter(entry =>
            entry.kind !== "npc" && entry.kind !== "vehicle"
          )
        });
        syncSoftStructures();
        syncBuildingPhysics(1 / 60);
      }
      processNPCBuildingCollapseImpacts();
      updateFireEffects(1 / 60);
      updateNPCFireExposure(1 / 60);
      if (particleWorld) particleWorld.step(1 / 60, entries.concat(softMatter ? softMatter.getCollisionProxies() : []), {
        groundY: activeWorld === "ocean" ? -8 : 0,
        seabedY: activeWorld === "ocean" ? -8 : 0,
        surfaceAt: activeWorld === "ocean" && ocean ? x => ocean.surfaceAt(x) : null,
        wind: atmosphere ? atmosphere.windSpeed : 0,
        windDirection: atmosphere ? atmosphere.windDirection : 1,
        windY: 0,
        airVelocityAt: atmosphere ? (x, y) => atmosphere.windAt(x, y) : null,
        airDensity: atmosphere ? atmosphere.density : 1.225,
        airDensityAt: atmosphere ? y => atmosphere.airDensityAt(y) : null,
        liquidPressure: activeWorld === "ocean",
        waterCurrentAt: activeWorld === "ocean" && ocean ? (x, y) => ocean.currentAt(x, y) : null,
        seismicAcceleration: currentGroundMotion ? { ax: currentGroundMotion.ax, ay: currentGroundMotion.ay } : null,
        seismicAccelerationAt: currentGroundMotion && currentGroundMotion.at ? (x, y) => currentGroundMotion.at(x) : null,
        time: ocean ? ocean.time : 0
      });
      processImpacts();
      processNPCImpacts();
      processPlaneCrashes();
      updatePlaneCrashEffects(1 / 60);
      accumulator -= 1 / 60;
    }
  }
  if (selected) updateInspector();
  if (particleWorld) {
    const count = document.querySelector("#particle-count");
    if (count) count.textContent = particleWorld.particles.length;
  }
  if (softMatter) {
    const count = document.querySelector("#matter-count");
    if (count) count.textContent = softMatter.bodies.reduce((sum, body) => sum + body.nodes.length, 0) + " / " + softMatter.bodies.reduce((sum, body) => sum + body.springs.length, 0);
  }
  updateCameraEventTracking(dt);
  draw(simulationVisualTime);
}

function useSeaTool(point, hit) {
  if (!ocean) return;
  if (activeSeaTool === "wave") {
    ocean.addWave(point.x, Math.max(0.35, ocean.waveHeight * 1.5));
    toast("Ola interactiva generada");
    return;
  }
  if (activeSeaTool === "vortex") {
    ocean.addVortex(point.x, point.y, 14);
    toast("Vórtice marino generado");
    return;
  }
  if (!hit || hit.kind !== "ship") {
    toast("Selecciona un barco para usar esta herramienta");
    return;
  }
  selected = hit;
  showSelection(hit);
  if (activeSeaTool === "leak") {
    ocean.openLeak(hit, point);
    toast("Vía de agua abierta · entra agua según la profundidad");
  } else if (activeSeaTool === "pump") {
    const removed = ocean.pump(hit, 0.34);
    toast(removed > 0 ? "Bombeo completado · agua retirada" : "Los compartimentos ya están secos");
  } else if (activeSeaTool === "patch") {
    ocean.repair(hit);
    toast("Casco sellado · el agua acumulada permanece a bordo");
  }
  updateInspector();
}

canvas.addEventListener("pointerdown", event => {
  if (event.pointerType === "touch") {
    touchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (touchPoints.size === 2) {
      const points = [...touchPoints.values()];
      const midpoint = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
      pointerState = { type: "pinch", distance: Math.max(1, Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y)), anchor: screenToWorld(midpoint.x, midpoint.y) };
      canvas.setPointerCapture(event.pointerId);
      return;
    }
    if (touchPoints.size > 2) return;
  }
  if (event.button !== 0) return;
  const point = screenToWorld(event.clientX, event.clientY);
  const hit = pickEntry(point);
  if (activeGravityWellTool) {
    gravityWells.push({ x: point.x, y: point.y, age: 0, life: 9, radius: 5.2 });
    toast("Anomalía de antimateria activada · atrae partículas sueltas");
    pointerState = null;
    canvas.setPointerCapture(event.pointerId);
    return;
  }
  if (activeMatterTool && softMatter) {
    const nodeHit = softMatter.pickNode(point.x, point.y, 0.72);
    if (activeMatterTool === "heat") {
      const temp = Number(document.querySelector("#heat-temperature").value);
      const count = softMatter.applyHeatAt(point.x, point.y, 1.65, temp);
      toast(count ? "Calor aplicado a " + count + " partículas" : "Acerca la herramienta a una malla de partículas");
    } else if (activeMatterTool === "fire") {
      const count = softMatter.igniteAt(point.x, point.y, 1.15);
      toast(count ? "Incendio iniciado · afecta materiales inflamables cercanos" : "Acerca la herramienta a un material inflamable");
    } else if (activeMatterTool === "cut") {
      const broken = softMatter.damageAt(point.x, point.y, 0.85, 1);
      toast(broken ? broken + " resortes desconectados" : "No hay resortes en ese punto");
    } else if (activeMatterTool === "smash") {
      const broken = softMatter.damageAt(point.x, point.y, 1.05, 1.15);
      toast(broken ? "SMASH · sección separada (" + broken + " conexiones)" : "Haz clic sobre una estructura");
    } else if (activeMatterTool === "pin" && nodeHit) {
      softMatter.pinNode(nodeHit.node, !nodeHit.node.fixed);
      toast(nodeHit.node.fixed ? "Partícula fijada" : "Partícula liberada");
    } else if (activeMatterTool === "pin") toast("Selecciona un nodo de la malla");
    updateCount();
    pointerState = null;
    canvas.setPointerCapture(event.pointerId);
    return;
  }
  if (activeParticleTool && particleWorld) {
    particleWorld.emitAt(activeParticleTool, point.x, point.y, activeParticleTool === "water" ? 10 : 8,
      activeParticleTool === "water" ? { x: 0, y: -0.3 } : { x: 0, y: -0.8 });
    pointerState = { type: "particleEmitter", lastTime: event.timeStamp };
    updateCount();
    canvas.setPointerCapture(event.pointerId);
    return;
  }
  if (activeWorld === "ocean" && activeSeaTool !== "select") {
    useSeaTool(point, hit);
    pointerState = null;
    canvas.setPointerCapture(event.pointerId);
    return;
  }
  const nodeHit = softMatter ? softMatter.pickNode(point.x, point.y, 0.34) : null;
  if (hit && hit.softBody) {
    selected = hit;
    showSelection(hit);
    pointerState = { type: "softStructure", entry: hit, start: point, last: point, lastTime: event.timeStamp };
  } else if (!hit && nodeHit) {
    pointerState = { type: "softNode", node: nodeHit.node, lastTime: event.timeStamp };
  } else if (hit) {
    selected = hit;
    showSelection(hit);    if (hit.body.isDynamic()) {
      pointerState = {
        type: "object",
        entry: hit,
        start: point,
        offsetX: hit.body.getPosition().x - point.x,
        offsetY: hit.body.getPosition().y - point.y,
        last: point
      };
    } else {
      pointerState = { type: "select", start: point, last: point };
    }
  } else {
    selected = null;
    showSelection(null);
    pointerState = { type: "pan", startX: event.clientX, startY: event.clientY, lastX: event.clientX, lastY: event.clientY };
  }
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener("pointermove", event => {
  if (event.pointerType === "touch" && touchPoints.has(event.pointerId)) {
    touchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointerState && pointerState.type === "pinch" && touchPoints.size >= 2) {
      const points = [...touchPoints.values()].slice(0, 2);
      const distance = Math.max(1, Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y));
      const midpoint = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
      const before = screenToWorld(midpoint.x, midpoint.y);
      view.scale = clamp(view.scale * distance / pointerState.distance, 14, 85);
      const after = screenToWorld(midpoint.x, midpoint.y);
      view.x += pointerState.anchor.x - after.x;
      view.y += pointerState.anchor.y - after.y;
      pointerState.distance = distance;
      pointerState.anchor = screenToWorld(midpoint.x, midpoint.y);
      return;
    }
  }
  if (!pointerState) return;
  if (pointerState.type === "pan") {
    const dx = event.clientX - pointerState.lastX;
    const dy = event.clientY - pointerState.lastY;
    view.x -= dx / view.scale;
    view.y += dy / view.scale;
    pointerState.lastX = event.clientX;
    pointerState.lastY = event.clientY;
  } else if (pointerState.type === "softNode") {
    const point = screenToWorld(event.clientX, event.clientY);
    const elapsed = Math.max(0.008, Math.min(0.08, (event.timeStamp - pointerState.lastTime) / 1000));
    softMatter.dragNode(pointerState.node, point.x, point.y, elapsed);
    pointerState.lastTime = event.timeStamp;
  } else if (pointerState.type === "softStructure") {
    const point = screenToWorld(event.clientX, event.clientY);
    const elapsed = Math.max(0.008, Math.min(0.08, (event.timeStamp - pointerState.lastTime) / 1000));
    softMatter.translateBody(pointerState.entry.softBody, point.x - pointerState.last.x, point.y - pointerState.last.y, elapsed);
    pointerState.last = point;
    pointerState.lastTime = event.timeStamp;
    syncSoftStructures();
  } else if (pointerState.type === "particleEmitter") {
    const point = screenToWorld(event.clientX, event.clientY);
    const elapsed = Math.max(0.008, Math.min(0.08, (event.timeStamp - pointerState.lastTime) / 1000));
    particleWorld.emitWhileDragging(point.x, point.y, elapsed);
    pointerState.lastTime = event.timeStamp;
    updateCount();
  } else if (pointerState.type === "object") {
    const point = screenToWorld(event.clientX, event.clientY);
    const entry = pointerState.entry;
    if (entry && !entry.removed) {
      entry.body.setTransform(V(point.x + pointerState.offsetX, point.y + pointerState.offsetY), entry.body.getAngle());
      entry.body.setLinearVelocity(V(0, 0));
      entry.body.setAngularVelocity(0);
      pointerState.last = point;
    }
  }
});

function finishPointer(event) {
  if (event.pointerType === "touch") {
    touchPoints.delete(event.pointerId);
    if (pointerState && pointerState.type === "pinch") {
      pointerState = null;
      return;
    }
  }
  if (!pointerState) return;
  if (pointerState.type === "object") {
    const end = screenToWorld(event.clientX, event.clientY);
    const dx = end.x - pointerState.start.x;
    const dy = end.y - pointerState.start.y;
    if (Math.hypot(dx, dy) > 0.25 && pointerState.entry && !pointerState.entry.removed) {
      pointerState.entry.body.setLinearVelocity(V(clamp(dx * 2.2, -18, 18), clamp(dy * 2.2, -14, 14)));
      pointerState.entry.body.setAwake(true);
    }
  }
  pointerState = null;
}
canvas.addEventListener("pointerup", finishPointer);
canvas.addEventListener("pointercancel", event => { if (event.pointerType === "touch") touchPoints.delete(event.pointerId); pointerState = null; });
function zoomCamera(factor) {
  view.scale = clamp(view.scale * factor, 14, 85);
}

function isCameraKeyBlocked(target) {
  if (!target) return false;
  const tag = String(target.tagName || "").toLowerCase();
  return target.isContentEditable ||
    ["input", "textarea", "select", "button"].includes(tag);
}

function findActiveAdultCameraMeeting() {
  const sessions = new Set();
  for (const person of entries) {
    const session = person && person.kind === "npc" ? person.affectionSession : null;
    if (!session || !session.active || sessions.has(session)) continue;
    sessions.add(session);
  }
  const validSessions = [...sessions].filter(session =>
    session.home && session.home.structure && !session.home.structure.removed &&
    session.personA && session.personB &&
    session.personA.insideBuilding === session.home &&
    session.personB.insideBuilding === session.home &&
    !session.personA.dead && !session.personB.dead &&
    !session.personA.removed && !session.personB.removed &&
    !session.personA.isChild && !session.personB.isChild &&
    (session.personA.ageYears || 0) >= 18 &&
    (session.personB.ageYears || 0) >= 18
  );
  // Las aventuras tienen prioridad; después se buscan encuentros de pareja.
  return validSessions.find(session => session.kind === "affair") ||
    validSessions.find(session => session.kind === "family") || null;
}

function setCameraEventTracking(enabled) {
  cameraEventTracking = !!enabled;
  trackedCameraSession = null;
  if (cameraEventTracking) {
    const session = activeWorld === "city" ? findActiveAdultCameraMeeting() : null;
    if (session) {
      trackedCameraSession = session;
      toast(session.kind === "affair"
        ? "CRAzy · siguiendo una aventura adulta"
        : "Crazy · siguiendo un encuentro privado de pareja");
    } else {
      toast(activeWorld === "city"
        ? "Crazy activado · esperando una aventura o encuentro privado adulto"
        : "Crazy activado · cambia a la ciudad para seguir encuentros adultos");
    }
  } else {
    toast("Seguimiento automático de cámara desactivado");
  }
}

function updateCameraEventTracking(dt) {
  if (!cameraEventTracking || activeWorld !== "city") return;
  const session = findActiveAdultCameraMeeting();
  if (!session) {
    trackedCameraSession = null;
    return;
  }
  trackedCameraSession = session;
  const home = session.home;
  const targetX = home.centerX;
  const targetY = (home.baseY || 0) + Math.min(home.height * 0.48, 2.5);
  const targetScale = clamp(Math.min(
    viewWidth / Math.max(8, home.width + 5),
    viewHeight / Math.max(7, home.height + 5)
  ), 18, 42);
  const blend = 1 - Math.exp(-Math.max(0, dt) * 7.5);
  view.x += (targetX - view.x) * blend;
  view.y += (targetY - view.y) * blend;
  view.scale += (targetScale - view.scale) * blend;
}

window.addEventListener("keydown", event => {
  if (isCameraKeyBlocked(event.target)) return;

  const key = event.key;
  const code = event.code;
  if (!event.repeat && /^[a-z]$/i.test(key)) {
    typedCodeBuffer = (typedCodeBuffer + key.toLowerCase()).slice(-6);
    if (typedCodeBuffer === "crazy") {
      setCameraEventTracking(true);
      typedCodeBuffer = "";
    } else if (typedCodeBuffer === "clear") {
      setCameraEventTracking(false);
      typedCodeBuffer = "";
    } else if (typedCodeBuffer === "night") {
      worldClock = 21 * WORLD_HOUR_SECONDS;
      toast("Noche activada · 21:00");
      typedCodeBuffer = "";
    } else if (typedCodeBuffer.endsWith("day")) {
      worldClock = 12 * WORLD_HOUR_SECONDS;
      toast("Día activado · 12:00");
      typedCodeBuffer = "";
    } else if (typedCodeBuffer === "serius") {
      triggerRandomNPCAdventure();
      typedCodeBuffer = "";
    }
  } else if (!/^[a-z]$/i.test(key)) {
    typedCodeBuffer = "";
  }
  if (key === "ArrowLeft" || key === "ArrowRight" ||
      key === "ArrowUp" || key === "ArrowDown") {
    cameraKeys.add(key);
    event.preventDefault();
    return;
  }

  // + puede llegar como "+" o "=" según el teclado; también admite el teclado numérico.
  if (key === "+" || key === "=" || code === "NumpadAdd") {
    if (!event.repeat) zoomCamera(1.12);
    event.preventDefault();
  } else if (key === "-" || key === "_" || code === "NumpadSubtract") {
    if (!event.repeat) zoomCamera(1 / 1.12);
    event.preventDefault();
  }
});

window.addEventListener("keyup", event => {
  cameraKeys.delete(event.key);
});
window.addEventListener("blur", () => cameraKeys.clear());

canvas.addEventListener("wheel", event => {
  event.preventDefault();
  const before = screenToWorld(event.clientX, event.clientY);
  zoomCamera(event.deltaY < 0 ? 1.1 : 0.9);
  const after = screenToWorld(event.clientX, event.clientY);
  view.x += before.x - after.x;
  view.y += before.y - after.y;
}, { passive: false });

document.querySelectorAll("[data-world]").forEach(button => button.addEventListener("click", () => switchWorld(button.dataset.world)));
const cemeteryViewButton = document.querySelector("#cemetery-view");
if (cemeteryViewButton) cemeteryViewButton.addEventListener("click", () => {
  if (activeWorld !== "city") switchWorld("city");
  if (!cemeterySite) createCemeterySite();
  const right = Math.max(cemeterySite.left + cemeterySite.initialWidth,
    cemeteryGraves.length ? cemeteryGraves[cemeteryGraves.length - 1].x + 1.2 : cemeterySite.left + cemeterySite.initialWidth);
  view.x = (cemeterySite.left + right) * 0.5;
  view.y = 3.8;
  view.scale = clamp(viewWidth / Math.max(10, right - cemeterySite.left + 2), 14, 34);
  toast("Cementerio · " + cemeteryGraves.length + " sepultura(s)");
});
const landMapSelect = document.querySelector("#land-map");
if (landMapSelect) landMapSelect.addEventListener("change", event => {
  landMapStyle = event.target.value; cityRandomSeed++;
  if (activeWorld === "city") switchWorld("city");
  toast("Mapa terrestre: " + event.target.options[event.target.selectedIndex].text);
});
const randomCityButton = document.querySelector("#random-city");
if (randomCityButton) randomCityButton.addEventListener("click", () => {
  landMapStyle = "city";
  if (landMapSelect) landMapSelect.value = "city";
  cityRandomSeed = (cityRandomSeed + 1) >>> 0;
  cityRandomBuildingCount = 5 + Math.floor(Math.random() * 7);
  switchWorld("city");
  updateCount();
  toast(generatedRandomBuildingCount
    ? generatedRandomBuildingCount + " edificios aleatorios generados"
    : "No hay capacidad disponible para más edificios");
});
const earthquakeDepthInput = document.querySelector("#earthquake-depth");
const earthquakeDepthType = document.querySelector("#earthquake-depth-type");
function updateEarthquakeDepthLabel() {
  if (!earthquakeDepthInput) return;
  const depth = Number(earthquakeDepthInput.value);
  const category = earthquakeDepthClass(depth);
  const output = document.querySelector("#earthquake-depth-value");
  if (output) output.textContent = depth + " km · " + category;
  if (earthquakeDepthType) earthquakeDepthType.value = category;
}
if (earthquakeDepthInput) earthquakeDepthInput.addEventListener("input", updateEarthquakeDepthLabel);
if (earthquakeDepthType) earthquakeDepthType.addEventListener("change", () => {
  if (!earthquakeDepthInput) return;
  earthquakeDepthInput.value = earthquakeDepthType.value === "superficial" ? 35 : earthquakeDepthType.value === "intermedio" ? 150 : 500;
  updateEarthquakeDepthLabel();
});
updateEarthquakeDepthLabel();
document.querySelector("#earthquake-btn").addEventListener("click", triggerEarthquake);
document.querySelector("#tsunami-btn").addEventListener("click", triggerTsunami);
document.querySelector("#disaster-intensity").addEventListener("input", event => {
  document.querySelector("#disaster-value").textContent = event.target.value + "%";
});
document.querySelector("#gravity").addEventListener("input", event => {
  gravityScale = Number(event.target.value);
  applyGravityScale();
});
const airflowToggle = document.querySelector("#airflow-toggle");
if (airflowToggle && atmosphere) airflowToggle.addEventListener("click", () => {
  atmosphere.showFlow = !atmosphere.showFlow;
  airflowToggle.classList.toggle("active", atmosphere.showFlow);
  airflowToggle.textContent = atmosphere.showFlow ? "⇢ Ocultar corrientes de aire" : "⇢ Mostrar corrientes de aire";
});
const structureDebugButton = document.querySelector("#structure-debug");
if (structureDebugButton) structureDebugButton.addEventListener("click", () => {
  showStructureDebug = !showStructureDebug;
  structureDebugButton.classList.toggle("active", showStructureDebug);
  structureDebugButton.textContent = showStructureDebug ? "◉ Ocultar nodos y resortes" : "◎ Mostrar nodos y resortes";
  toast(showStructureDebug ? "Vista interna activada" : "Vista interna oculta");
});

document.querySelectorAll("[data-matter-tool]").forEach(button => button.addEventListener("click", () => {
  const tool = button.dataset.matterTool;
  activeGravityWellTool = false;
  document.querySelector("#antimatter-well-tool")?.classList.remove("active");
  activeMatterTool = activeMatterTool === tool ? null : tool;
  if (activeMatterTool) {
    showStructureDebug = true;
    const debugButton = document.querySelector("#structure-debug");
    if (debugButton) {
      debugButton.classList.add("active");
      debugButton.textContent = "◉ Ocultar estructura interna";
    }
  }
  activeParticleTool = null;
  particleWorld?.setEmitter(null);
  document.querySelectorAll("[data-particle-tool]").forEach(item => item.classList.remove("active"));
  document.querySelectorAll("[data-matter-tool]").forEach(item => item.classList.toggle("active", item.dataset.matterTool === activeMatterTool));
  toast(activeMatterTool ? "Herramienta de materia: " + button.textContent.trim() : "Herramienta desactivada");
}));
const antimatterWellButton = document.querySelector("#antimatter-well-tool");
if (antimatterWellButton) antimatterWellButton.addEventListener("click", () => {
  activeGravityWellTool = !activeGravityWellTool;
  if (activeGravityWellTool) {
    activeMatterTool = null;
    activeParticleTool = null;
    particleWorld?.setEmitter(null);
    document.querySelectorAll("[data-matter-tool], [data-particle-tool]").forEach(item => item.classList.remove("active"));
    if (activeWorld === "ocean") {
      activeSeaTool = "select";
      document.querySelectorAll("[data-sea-tool]").forEach(item => item.classList.toggle("active", item.dataset.seaTool === "select"));
    }
  }
  antimatterWellButton.classList.toggle("active", activeGravityWellTool);
  toast(activeGravityWellTool
    ? "Anomalía activa · haz clic en el escenario para colocarla"
    : "Anomalía desactivada");
});

document.querySelectorAll("[data-particle-tool]").forEach(button => button.addEventListener("click", () => {
  const tool = button.dataset.particleTool;
  activeGravityWellTool = false;
  document.querySelector("#antimatter-well-tool")?.classList.remove("active");
  if (tool === "clear") {
    if (particleWorld) particleWorld.clear();
    particleWorld?.setEmitter(null);
    activeParticleTool = null;
    document.querySelectorAll("[data-particle-tool]").forEach(item => item.classList.remove("active"));
    updateCount();
    toast("Partículas eliminadas");
    return;
  }
  activeMatterTool = null;
  document.querySelectorAll("[data-matter-tool]").forEach(item => item.classList.remove("active"));
  activeParticleTool = tool === "off" ? null : tool;
  if (particleWorld) particleWorld.setEmitter(activeParticleTool);
  document.querySelectorAll("[data-particle-tool]").forEach(item => item.classList.toggle("active", item === button && activeParticleTool !== null));
  if (activeWorld === "ocean" && activeParticleTool) {
    activeSeaTool = "select";
    document.querySelectorAll("[data-sea-tool]").forEach(item => item.classList.toggle("active", item.dataset.seaTool === "select"));
  }
  toast(activeParticleTool ? "Emisor activo: " + button.textContent.trim() + " · arrastra en el escenario" : "Emisión desactivada");
}));
document.querySelectorAll("[data-object]").forEach(button => button.addEventListener("click", () => spawn(button.dataset.object)));

function setSimulationSpeed(nextSpeed, announce = false) {
  const allowedSpeeds = [1, 2, 3, 4, 5];
  const parsedSpeed = Number(nextSpeed);
  if (!allowedSpeeds.includes(parsedSpeed)) return;
  speed = parsedSpeed;
  document.querySelectorAll("[data-speed]").forEach(button => {
    const active = Number(button.dataset.speed) === speed;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  });
  const output = document.querySelector("#speed-value");
  if (output) output.textContent = "x" + speed;
  if (announce) toast("Velocidad de simulación: x" + speed);
}
document.querySelectorAll("[data-speed]").forEach(button =>
  button.addEventListener("click", () => setSimulationSpeed(button.dataset.speed, true))
);
setSimulationSpeed(speed);

document.querySelector("#pause-btn").addEventListener("click", event => {
  paused = !paused;
  event.currentTarget.textContent = paused ? "▶ Continuar" : "Ⅱ Pausar";
  toast(paused ? "Simulación pausada" : "Simulación reanudada");
});
document.querySelector("#reset-btn").addEventListener("click", () => switchWorld(activeWorld));
document.querySelector("#delete-btn").addEventListener("click", removeSelected);
document.querySelector("#repair-btn").addEventListener("click", repairBuildings);
const extinguishPlaneButton = document.querySelector("#extinguish-plane-fire");
if (extinguishPlaneButton) extinguishPlaneButton.addEventListener("click", extinguishPlaneFires);
document.querySelectorAll("[data-sea-tool]").forEach(button => button.addEventListener("click", () => {
  activeParticleTool = null;
  particleWorld?.setEmitter(null);
  document.querySelectorAll("[data-particle-tool]").forEach(item => item.classList.remove("active"));
  activeGravityWellTool = false;
  document.querySelector("#antimatter-well-tool")?.classList.remove("active");
  activeMatterTool = null;
  document.querySelectorAll("[data-matter-tool]").forEach(item => item.classList.remove("active"));
  activeSeaTool = button.dataset.seaTool;
  document.querySelectorAll("[data-sea-tool]").forEach(item => item.classList.toggle("active", item === button));
  toast("Herramienta marina: " + button.textContent.trim());
}));
const weatherSelect = document.querySelector("#weather");
if (weatherSelect && ocean) weatherSelect.addEventListener("change", event => {
  ocean.setWeather(event.target.value);
  document.querySelector("#wave-height").value = ocean.waveHeight;
  document.querySelector("#wind").value = ocean.wind;
  if (atmosphere) atmosphere.setWind(ocean.wind, atmosphere.windDirection);
  document.querySelector("#rain").value = ocean.rain;
  document.querySelector("#wave-value").textContent = ocean.waveHeight.toFixed(2);
  document.querySelector("#wind-value").textContent = String(Math.round(ocean.wind));
  document.querySelector("#rain-value").textContent = Math.round(ocean.rain * 100) + "%";
  document.querySelector("#sea-level-value").textContent = ocean.seaLevel.toFixed(1);
  document.querySelector("#wave-speed-value").textContent = ocean.waveSpeed.toFixed(1) + "×";
  toast("Clima: " + event.target.options[event.target.selectedIndex].text);
});
document.querySelector("#wave-height").addEventListener("input", event => {
  const value = Number(event.target.value);
  if (ocean) { ocean.configure({ waveHeight: value }); ocean.weather = "custom"; }
  document.querySelector("#wave-value").textContent = value.toFixed(2);
  weatherSelect.value = "custom";
});
document.querySelector("#wave-speed").addEventListener("input", event => {
  const value = Number(event.target.value);
  if (ocean) { ocean.configure({ waveSpeed: value }); ocean.weather = "custom"; }  document.querySelector("#wave-speed-value").textContent = value.toFixed(1) + "×";
  weatherSelect.value = "custom";
});
document.querySelector("#sea-level").addEventListener("input", event => {
  const value = Number(event.target.value);
  if (ocean) { ocean.configure({ seaLevel: value }); ocean.weather = "custom"; }
  document.querySelector("#sea-level-value").textContent = value.toFixed(1);
  weatherSelect.value = "custom";
});
document.querySelector("#wind-direction").addEventListener("change", event => {
  const direction = Number(event.target.value);
  if (ocean) ocean.setWindDirection(direction);
  if (atmosphere) atmosphere.setWind(atmosphere.windSpeed, direction);
});
document.querySelector("#ship-material").addEventListener("change", event => {
  selectedShipMaterial = event.target.value;
  toast("Material de casco para nuevos barcos: " + event.target.options[event.target.selectedIndex].text);
});

// API pública del editor comunitario. Se define antes de que community-editor.js
// conecte los botones, evitando llamadas a createDesign sobre un objeto inexistente.
window.WorldSandboxEditor = {
  createDesign(design) {
    if (!design || design.schema !== 1 ||
        !["building", "ship"].includes(design.type)) {
      throw new Error("Diseño inválido");
    }

    if (design.type === "building") {
      const floors = Number(design.floors);
      const columns = Number(design.columns);
      if (!Number.isInteger(floors) || floors < 2 || floors > 21 ||
          !Number.isInteger(columns) || columns < 2 || columns > 10) {
        throw new Error("Dimensiones del edificio inválidas");
      }
      if (activeWorld !== "city") switchWorld("city");
      const width = (columns + 1) * 0.76;
      const building = makeBuilding(view.x - width * 0.5, floors, columns);
      if (!building || !building.structure) {
        throw new Error("No se pudo crear el edificio");
      }
      building.label = (design.name || "Diseño importado").slice(0, 48);
      for (const part of building.parts || []) part.label = building.label;
      toast("Diseño creado: " + building.label);
      return building;
    }

    if (!["steel", "wood", "aluminium", "composite"].includes(design.material)) {
      throw new Error("Material del barco inválido");
    }
    if (activeWorld !== "ocean") switchWorld("ocean");
    const previousMaterial = selectedShipMaterial;
    selectedShipMaterial = design.material;
    let ship;
    try {
      ship = makeShip(view.x, Math.max(2.3, view.y));
    } finally {
      selectedShipMaterial = previousMaterial;
    }
    if (!ship) throw new Error("No se pudo crear el barco");
    ship.label = (design.name || "Diseño importado").slice(0, 48);
    toast("Diseño creado: " + ship.label);
    return ship;
  }
};

// INIT PRINCIPAL: prepara el canvas, crea el mundo físico y arranca el bucle.
function initWorldSandbox() {
  const errorPanel = document.querySelector("#canvas-error");
  try {
    if (!P || typeof P.World !== "function") {
      throw new Error("Planck.js no está disponible");
    }
    if (!ctx) throw new Error("No se pudo crear el contexto 2D del canvas");

    resize();
    window.addEventListener("resize", resize);
    switchWorld("city");

    const pauseButton = document.querySelector("#pause-btn");
    const resetButton = document.querySelector("#reset-btn");
    if (pauseButton) pauseButton.disabled = false;
    if (resetButton) resetButton.disabled = false;

    if (statusEl) {
      statusEl.textContent = "Físicas activas";
      statusEl.classList.add("ready");
    }
    if (errorPanel) errorPanel.hidden = true;

    lastFrame = 0;
    accumulator = 0;
    requestAnimationFrame(frame);
  } catch (error) {
    console.error("WORLD SANDBOX: error al iniciar las físicas:", error);
    if (statusEl) statusEl.textContent = "Error al iniciar físicas";
    if (errorPanel) {
      errorPanel.hidden = false;
      errorPanel.textContent = "No se pudieron iniciar las físicas. Recarga la página y comprueba que Planck.js se haya cargado.";
    }
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initWorldSandbox, { once: true });
} else {
  initWorldSandbox();
}
