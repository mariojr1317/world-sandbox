/* WORLD SANDBOX · Mass-spring matter engine
   Original lightweight 2D node/spring solver with fluid, thermal and air coupling. */
(() => {
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const MATERIALS = {
    wood: { color: "#956b45", density: 0.72, stiffness: 0.82, strength: 0.42, damping: 0.075, conductivity: 0.045, heatCapacity: 0.85, expansion: 0.000035, ignition: 285, melt: 900, permeability: 0.035, airDrag: 0.09, waterDrag: 1.35 },
    steel: { color: "#7c9aaa", density: 1.8, stiffness: 0.98, strength: 0.95, compressionStrength: 2.8, damping: 0.095, conductivity: 0.24, heatCapacity: 0.52, expansion: 0.000012, ignition: Infinity, melt: 1450, permeability: 0, airDrag: 0.08, waterDrag: 1.6 },
    concrete: { color: "#aeb4b2", density: 2.25, stiffness: 0.9, strength: 0.52, compressionStrength: 2.0, damping: 0.16, conductivity: 0.095, heatCapacity: 0.88, expansion: 0.00001, ignition: Infinity, melt: 1350, permeability: 0.012, airDrag: 0.065, waterDrag: 1.65 },
    soil: { color: "#967452", density: 1.24, stiffness: 0.82, strength: 0.62, damping: 0.12, conductivity: 0.065, heatCapacity: 1.15, expansion: 0.00002, ignition: Infinity, melt: 1200, permeability: 0.62, airDrag: 0.16, waterDrag: 1.8 },
    rock: { color: "#92918a", density: 1.55, stiffness: 0.92, strength: 0.85, damping: 0.13, conductivity: 0.11, heatCapacity: 0.76, expansion: 0.000009, ignition: Infinity, melt: 1250, permeability: 0.025, airDrag: 0.06, waterDrag: 1.7 },
    sand: { color: "#d5b778", density: 0.86, stiffness: 0.24, strength: 0.095, damping: 0.28, conductivity: 0.055, heatCapacity: 0.92, expansion: 0.000025, ignition: Infinity, melt: 1500, permeability: 0.82, airDrag: 0.22, waterDrag: 1.6 },
    rubber: { color: "#45545b", density: 0.9, stiffness: 0.35, strength: 0.56, damping: 0.3, conductivity: 0.03, heatCapacity: 1.35, expansion: 0.00011, ignition: 235, melt: 190, permeability: 0, airDrag: 0.11, waterDrag: 1.2 }
  };

  class SoftMatterWorld {
    constructor() {
      this.bodies = [];
      this.gravity = 9.81;
      this.iterations = 8;
      // Larger sandbox budget: enough for multiple tall buildings while retaining a Chromebook-friendly ceiling.
      this.maxNodes = 2400;
      this.nodeCount = 0;
      this.time = 0;
      this.ambientTemperature = 20;
      this.lastStats = { nodes: 0, springs: 0, broken: 0, hot: 0 };
    }

    clear() {
      this.bodies.length = 0;
      this.nodeCount = 0;
      this.lastStats = { nodes: 0, springs: 0, broken: 0, hot: 0 };
    }

    createGrid(options = {}) {
      const cols = clamp(Math.floor(options.cols || 8), 2, 28);
      const rows = clamp(Math.floor(options.rows || 4), 2, 48);
      if (this.nodeCount + cols * rows > this.maxNodes) return null;
      const mat = MATERIALS[options.material || "wood"] || MATERIALS.wood;
      const spacing = options.spacing || 0.38;
      const body = {
        id: "soft-" + (this.bodies.length + 1),
        name: options.name || "Malla de partículas",
        material: options.material || "wood",
        materialProps: mat,
        cols, rows, spacing,
        spacingX: options.spacingX || spacing,
        spacingY: options.spacingY || spacing,
        nodes: [], springs: [], removed: false,
        grid: [],
        springLookup: new Map(),
        visual: options.visual || null,
        fill: options.fill || "rgba(129,158,166,0.12)",
        isTerrain: !!options.isTerrain,
        foundationRows: options.foundationRows || 0,
        foundationDepth: options.foundationDepth || 0,
        buoyancy: options.buoyancy !== false
      };
      const grid = [];
      for (let row = 0; row < rows; row++) {
        grid[row] = [];
        for (let col = 0; col < cols; col++) {
          if (options.mask && !options.mask(row, col, rows, cols)) {
            grid[row][col] = null;
            continue;
          }
          const node = {
            x: options.x + col * body.spacingX,
            y: options.y + row * body.spacingY,
            restX: options.x + col * body.spacingX,
            restY: options.y + row * body.spacingY,
            oldX: options.x + col * body.spacingX,
            oldY: options.y + row * body.spacingY,
            vx: 0, vy: 0, fx: 0, fy: 0,
            volume: body.spacingX * body.spacingY * (options.volumeScale || 1),
            baseMass: (options.nodeMaterialAt ? (MATERIALS[options.nodeMaterialAt(row, col, rows, cols)] || mat).density : mat.density) * (body.spacingX * body.spacingY),
            mass: (options.nodeMaterialAt ? (MATERIALS[options.nodeMaterialAt(row, col, rows, cols)] || mat).density : mat.density) * (body.spacingX * body.spacingY),
            material: options.nodeMaterialAt ? options.nodeMaterialAt(row, col, rows, cols) : body.material,
            materialProps: options.nodeMaterialAt ? (MATERIALS[options.nodeMaterialAt(row, col, rows, cols)] || mat) : mat,
            temp: this.ambientTemperature,
            wetness: 0, moisture: 0, burning: false, char: 0,
            fuel: 1, surfaceFuel: options.visual && options.visual.type === "building" ? 1 : 0,
            fireIntensity: 0, fireSpreadTimer: 0, fireSmokeTimer: 0,
            surfaceFireIntensity: 0, surfaceFireSpreadTimer: 0, neighbors: [],
            foundation: row < body.foundationRows,
            fixed: options.fixedNodeAt ? !!options.fixedNodeAt(row, col, rows, cols) : (!!options.fixedBottom && row === 0),
            boundary: row === 0 || col === 0 || row === rows - 1 || col === cols - 1,
            row, col, body, removed: false
          };
          grid[row][col] = node;
          body.nodes.push(node);
        }
      }
      const addSpring = (a, b, factor, kind) => {
        if (!a || !b) return;
        const dx = b.x - a.x, dy = b.y - a.y;
        const rest = Math.hypot(dx, dy);
        const springMaterial = options.springMaterialAt ? options.springMaterialAt(a, b, kind) : null;
        const springProps = springMaterial ? (MATERIALS[springMaterial] || mat) : mat;
        const spring = {
          a, b, rest, baseRest: rest,
          material: springMaterial || body.material,
          materialProps: springProps,
          reinforced: springMaterial === "steel",
          stiffness: clamp(springProps.stiffness * factor, 0.03, 1),
          damping: springProps.damping,
          strength: springProps.strength * (kind === "shear" ? 0.78 : 1),
          compressionStrength: springProps.compressionStrength || springProps.strength * 2.4,
          kind, broken: false, strain: 0, seismicFatigue: 0, damage: 0, plasticOffset: 0
        };
        body.springs.push(spring);
        if (!a.neighbors.includes(b)) a.neighbors.push(b);
        if (!b.neighbors.includes(a)) b.neighbors.push(a);
        body.springLookup.set(this._springKey(body, a, b), spring);
      };
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const node = grid[row][col];
          if (!node) continue;
          addSpring(node, grid[row][col + 1], 1, "structural");
          addSpring(node, grid[row + 1] && grid[row + 1][col], 1, "structural");
          addSpring(node, grid[row + 1] && grid[row + 1][col + 1], 0.72, "shear");
          addSpring(node, grid[row + 1] && grid[row + 1][col - 1], 0.72, "shear");
          addSpring(node, grid[row][col + 2], 0.18, "bend");
          addSpring(node, grid[row + 2] && grid[row + 2][col], 0.18, "bend");
        }
      }
      body.grid = grid;
      this.bodies.push(body);
      this.nodeCount += body.nodes.length;
      return body;
    }

    _springKey(body, a, b) {
      const ia = a.row * body.cols + a.col;
      const ib = b.row * body.cols + b.col;
      return ia < ib ? ia + ":" + ib : ib + ":" + ia;
    }

    createBuildingStructure(centerX, baseY, columns = 6, floors = 7, widthScale = 1) {
      const width = (columns + 1) * 0.76 * clamp(Number(widthScale) || 1, 1, 2);
      const floorHeight = 2.8; // escala de planta en metros de juego
      const height = floors * floorHeight;
      const cols = clamp(columns * 2, 6, 16);
      const foundationRows = 2;
      // Two structural sample rows per storey preserve the full height of tall buildings.
      const visibleRows = clamp(floors * 2 + 1, 5, 43);
      const rows = visibleRows + foundationRows;
      const spacingX = width / (cols - 1);
      const spacingY = height / (visibleRows - 1);
      const foundationDepth = foundationRows * spacingY;
      // Columnas interiores: la fachada permanece como envolvente exterior de concreto.
      // El armazón emplea nodos y resortes que ya pertenecen a este mismo edificio.
      const frameFractions = columns >= 6 ? [0.25, 0.5, 0.75] : [0.33, 0.67];
      const frameCols = [...new Set(frameFractions.map(fraction =>
        clamp(Math.round((cols - 1) * fraction), 1, cols - 2)
      ))];
      const beamRows = new Set(
        Array.from({ length: floors + 1 }, (_, floor) => foundationRows + floor * 2)
      );
      const styleIndex = Math.abs(Math.floor(centerX * 3)) % 3;
      const palettes = [
        ["#c5c9c6", "#aeb8b9", "#d1cec4", "#87999e"],
        ["#d0c5b5", "#b9ad9d", "#ded6c8", "#8c9998"],
        ["#aeb9bf", "#c4cbd0", "#929fa6", "#d9d8d0"]
      ];
      return this.createGrid({
        x: centerX - width * 0.5,
        y: baseY - foundationDepth,
        cols, rows, spacing: Math.min(spacingX, spacingY), spacingX, spacingY,
        material: "concrete",
        name: "Edificio de concreto armado",
        fill: "rgba(174,180,178,0.12)",
        buoyancy: false,
        volumeScale: 0.24, // masa numérica estable al corregir la altura de planta
        foundationRows,
        foundationDepth,
        // Continuous footing: anchor the lowest embedded row to the moving ground.
        // The anchors inherit groundMotion in step(), so they move with the terrain
        // during earthquakes instead of acting as immovable world-space pins.
        fixedNodeAt: (row, col) => row <= foundationRows,
        springMaterialAt: (a, b, kind) => {
          // Tall buildings need a continuous braced frame from the first frame,
          // not just reinforced verticals and floor beams. Reinforce the diagonal
          // shear links too, which prevents an initial sideways mechanism.
          if (floors >= 15 && (kind === "structural" || kind === "shear")) return "steel";
          if (kind !== "structural") return null;
          const verticalColumn = a.col === b.col && frameCols.includes(a.col);
          const floorBeam = a.row === b.row && beamRows.has(a.row);
          const footingTie = a.row === b.row && a.row < foundationRows;
          return verticalColumn || floorBeam || footingTie ? "steel" : null;
        },
        visual: {
          type: "building",
          palette: palettes[styleIndex],
          styleIndex,
          foundationRows,
          frameCols,
          beamRows: Array.from(beamRows),
          floorHeight,
        floorCount: floors,
        baseY,
        doorway: { x: centerX, baseY, width: 1.2, height: 2.05 }
        }
      });
    }

    createShipStructure(centerX, baseY, material = "steel") {
      const cols = 14, rows = 6, spacing = 0.42;
      const halfWidths = [4.5, 5.5, 6.5, 6.5, 3.5, 3.5];
      return this.createGrid({
        x: centerX - (cols - 1) * spacing * 0.5,
        y: baseY,
        cols, rows, spacing,
        material: material === "wood" ? "wood" : "steel",
        name: "Estructura de barco",
        fill: "rgba(95,132,151,0.10)",
        buoyancy: true,
        volumeScale: material === "wood" ? 1.15 : 2.15,
        mask: (row, col) => Math.abs(col - (cols - 1) * 0.5) <= halfWidths[row],
        visual: { type: "ship", hull: material === "wood" ? "#704b35" : "#344f65", deck: "#b6aa8e", cabin: "#e3dfd1", trim: material === "wood" ? "#d2a16d" : "#a94f43" }
      });
    }

    removeBody(target) {
      if (!target || target.removed) return false;
      target.removed = true;
      this.nodeCount = Math.max(0, this.nodeCount - target.nodes.length);
      return true;
    }

    translateBody(target, dx, dy, dt = 1 / 60) {
      if (!target || target.removed) return;
      const invDt = 1 / Math.max(0.008, dt);
      for (const node of target.nodes) {
        node.x += dx; node.y += dy;
        node.oldX += dx; node.oldY += dy;
        node.vx = clamp(dx * invDt, -24, 24);
        node.vy = clamp(dy * invDt, -24, 24);
      }
    }

    repairBody(target) {
      if (!target || target.removed) return;
      for (const node of target.nodes) {
        node.x = node.restX; node.y = node.restY;
        node.oldX = node.restX; node.oldY = node.restY;
        node.vx = node.vy = 0;
        node.temp = this.ambientTemperature;
        node.wetness = node.moisture = node.char = 0;
        node.burning = false; node.molten = false; node.debris = false;
        node.fuel = Number.isFinite((node.materialProps || target.materialProps).ignition) ? 1 : 0;
        node.surfaceFuel = target.visual && target.visual.type === "building" ? 1 : 0;
        node.fireIntensity = 0; node.fireSpreadTimer = 0; node.fireSmokeTimer = 0;
        node.surfaceFireIntensity = 0; node.surfaceFireSpreadTimer = 0;
        node.mass = node.baseMass;
      }
      for (const spring of target.springs) { spring.broken = false; spring.strain = 0; spring.seismicFatigue = 0; spring.damage = 0; spring.plasticOffset = 0; }
    }

    damageBodyAt(target, x, y, radius = 0.9) {
      if (!target || target.removed) return 0;
      let broken = 0;
      for (const spring of target.springs) {
        if (spring.broken) continue;
        const mx = (spring.a.x + spring.b.x) * 0.5;
        const my = (spring.a.y + spring.b.y) * 0.5;
        if (Math.hypot(mx - x, my - y) <= radius) { spring.broken = true; spring.a.debris = spring.b.debris = true; broken++; }
      }
      return broken;
    }

    createSoilPatch(x, y, cols = 8, rows = 4) {
      return this.createGrid({
        x, y, cols, rows, spacing: 0.29, material: "soil",
        name: "Terreno cohesivo", fill: "rgba(133,101,66,0.23)", isTerrain: true
      });
    }

    createFloatingMesh(x, y) {
      return this.createGrid({
        x, y, cols: 11, rows: 4, spacing: 0.36, material: "wood",
        name: "Casco flexible", fill: "rgba(115,153,169,0.24)", buoyancy: true,
        mask: (row, col, rows, cols) => {
          const center = (cols - 1) / 2;
          if (row === 0) return Math.abs(col - center) <= center - 2;
          if (row === 1) return Math.abs(col - center) <= center - 1;
          return true;
        }
      });
    }

    pickNode(x, y, maxDistance = 0.48) {
      let best = null, bestDistance = maxDistance;
      for (const body of this.bodies) {
        if (body.removed) continue;
        for (const node of body.nodes) {
          if (node.removed) continue;
          const distance = Math.hypot(node.x - x, node.y - y);
          if (distance < bestDistance) { best = { body, node }; bestDistance = distance; }
        }
      }
      return best;
    }

    dragNode(node, x, y, dt = 1 / 60) {
      if (!node || node.removed || node.fixed) return;
      const nx = clamp(x, -300, 300), ny = clamp(y, -100, 100);
      node.vx = clamp((nx - node.x) / Math.max(dt, 0.008), -24, 24);
      node.vy = clamp((ny - node.y) / Math.max(dt, 0.008), -24, 24);
      node.x = nx; node.y = ny;
    }

    pinNode(node, pinned = true) {
      if (!node) return;
      node.fixed = pinned;
      if (pinned) node.vx = node.vy = 0;
    }

    damageAt(x, y, radius = 0.75, strength = 1) {
      let broken = 0;
      for (const body of this.bodies) {
        for (const spring of body.springs) {
          if (spring.broken) continue;
          const mx = (spring.a.x + spring.b.x) * 0.5;
          const my = (spring.a.y + spring.b.y) * 0.5;
          const d = Math.hypot(mx - x, my - y);
          if (d < radius * strength) {
            spring.broken = true;
            spring.a.debris = spring.b.debris = true;
            broken++;
          }
        }
      }
      return broken;
    }

    applyHeatAt(x, y, radius = 1.6, temperature = 450) {
      let affected = 0;
      for (const body of this.bodies) {
        for (const node of body.nodes) {
          const d = Math.hypot(node.x - x, node.y - y);
          if (d >= radius) continue;
          const falloff = 1 - d / radius;
          const energyDelta = (temperature - node.temp) * falloff / Math.max(0.1, body.materialProps.heatCapacity);
          node.temp = Math.max(node.temp, node.temp + energyDelta);
          affected++;
        }
      }
      return affected;
    }

    igniteAt(x, y, radius = 1.1) {
      // Generic environmental ignition: affect any nearby flammable material,
      // not just building meshes. Non-flammable materials can absorb heat but
      // never receive a burning state.
      let affected = 0;
      for (const body of this.bodies) {
        if (body.removed) continue;
        for (const node of body.nodes) {
          if (node.removed) continue;
          const distance = Math.hypot(node.x - x, node.y - y);
          if (distance > radius) continue;
          const nodeMat = node.materialProps || body.materialProps;
          const falloff = 1 - distance / Math.max(0.001, radius);

          // Concrete does not burn, but a facade fire transfers heat into the
          // structural mesh. The surface layer remains visual; node temperature
          // and spring thermal damage are simulated separately.
          if (body.visual && body.visual.type === "building") {
            if (!Number.isFinite(node.surfaceFuel)) node.surfaceFuel = 1;
            if (node.surfaceFuel <= 0) continue;
            node.surfaceFireIntensity = Math.max(
              node.surfaceFireIntensity || 0,
              0.48 + falloff * 0.38
            );
            node.surfaceFireSpreadTimer = Math.min(node.surfaceFireSpreadTimer || 0.45, 0.45);
            node.temp = Math.max(node.temp, 125 + falloff * 45);
            affected++;
            continue;
          }

          const heat = 245 + falloff * 85;
          node.temp = Math.max(node.temp, heat);
          const canBurn = Number.isFinite(nodeMat.ignition) &&
            nodeMat.ignition < Infinity && node.fuel > 0 &&
            node.wetness < 0.8 && node.moisture < 0.8;
          if (canBurn && node.temp >= nodeMat.ignition) {
            const intensity = 0.25 + falloff * 0.35;
            node.fireIntensity = Math.max(node.fireIntensity || 0, intensity);
            node.burning = true;
            node.fireSpreadTimer = Math.min(node.fireSpreadTimer || 0.5, 0.5);
            affected++;
          }
        }
      }
      return affected;
    }

    applyRadialImpulse(x, y, radius = 2, force = 8, targetBody = null) {
      let affected = 0;
      for (const body of this.bodies) {
        if (targetBody && body !== targetBody) continue;
        for (const node of body.nodes) {
          const dx = node.x - x, dy = node.y - y;
          const d = Math.hypot(dx, dy);
          if (d > radius || d < 0.001 || node.fixed) continue;
          const factor = (1 - d / radius) * force / Math.max(0.2, node.mass);
          node.vx += dx / d * factor * 0.08;
          node.vy += dy / d * factor * 0.08;
          affected++;
        }
      }
      return affected;
    }

    _nodeForces(node, body, env, dt) {
      const mat = node.materialProps || body.materialProps;
      let fx = 0;
      let fy = -this.gravity * node.mass;
      const air = typeof env.airVelocityAt === "function" ? env.airVelocityAt(node.x, node.y) : null;
      const windX = air && Number.isFinite(air.x) ? air.x : (Number.isFinite(env.windX) ? env.windX : 0);
      const windY = air && Number.isFinite(air.y) ? air.y : (Number.isFinite(env.windY) ? env.windY : 0);
      if (node.boundary && (windX || windY || node.vx || node.vy)) {
        const rx = windX - node.vx, ry = windY - node.vy;
        const relativeSpeed = Math.hypot(rx, ry);
        const airDensity = typeof env.airDensityAt === "function"
          ? env.airDensityAt(node.y)
          : (Number.isFinite(env.airDensity) ? env.airDensity : 1.225);
        const dynamicPressure = 0.5 * airDensity * relativeSpeed * relativeSpeed;
        const exposedArea = Math.sqrt(Math.max(0.001, node.volume)) * 0.42;
        const drag = dynamicPressure * exposedArea * mat.airDrag * 0.12;
        if (relativeSpeed > 0.001) {
          fx += rx / relativeSpeed * drag;
          fy += ry / relativeSpeed * drag;
        }
        if (Math.abs(rx) > 0.1 && node.row === body.rows - 1) {
          fy += dynamicPressure * exposedArea * mat.airDrag * 0.025;
        }
      }
      if (body.buoyancy && typeof env.waterSurfaceAt === "function") {
        const surface = env.waterSurfaceAt(node.x);
        const depth = surface - node.y;
        const wet = clamp(depth / 0.22, 0, 1);
        node.wetness += (wet - node.wetness) * Math.min(1, dt * 5);
        if (wet > 0) {
          const displacedMass = node.volume * wet * (env.waterDensity || 1);
          const addedWater = node.moisture * node.baseMass * 0.75;
          fy += this.gravity * displacedMass;
          const current = typeof env.waterCurrentAt === "function" ? env.waterCurrentAt(node.x, node.y) : null;
          const currentX = current && Number.isFinite(current.x) ? current.x : 0;
          const currentY = current && Number.isFinite(current.y) ? current.y : 0;
          // Quadratic hydrodynamic drag follows the local water-relative speed.
          // Limit force so one explicit integration step cannot reverse that relative velocity.
          const relativeWaterX = currentX - node.vx;
          const relativeWaterY = currentY - node.vy;
          const relativeWaterSpeed = Math.hypot(relativeWaterX, relativeWaterY);
          if (relativeWaterSpeed > 0.001) {
            const waterDensity = Number.isFinite(env.waterDensity) ? env.waterDensity : 1;
            const wettedArea = Math.sqrt(Math.max(0.001, node.volume)) * 0.42 * wet;
            const dragForce = 0.5 * waterDensity * mat.waterDrag *
              wettedArea * relativeWaterSpeed * relativeWaterSpeed;
            const nodeMass = Math.max(0.02, node.mass);
            const stableDragForce = Math.min(
              dragForce,
              nodeMass * relativeWaterSpeed / Math.max(1 / 240, dt)
            );
            fx += relativeWaterX / relativeWaterSpeed * stableDragForce;
            fy += relativeWaterY / relativeWaterSpeed * stableDragForce;
          }
          if (mat.permeability > 0 && depth > 0.15) {
            node.moisture = clamp(node.moisture + mat.permeability * wet * dt * 0.06, 0, 1);
          }
          node.mass = node.baseMass * (1 - node.char * 0.28) + addedWater;
        } else {
          node.mass = node.baseMass * (1 - node.char * 0.28) + node.moisture * node.baseMass * 0.75;
        }
      }
      return { fx, fy };
    }

    _collideRigidBodies(node, colliders, dt) {
      if (!colliders || !colliders.length) return;
      const radius = 0.07;
      for (const entry of colliders) {
        if (!entry || entry.removed || !entry.body ||
            entry.kind === "softBody" || entry.kind === "vehicle" || entry.softBody) continue;
        const body = entry.body;
        const center = body.getPosition();
        const angle = body.getAngle ? body.getAngle() : 0;
        const cos = Math.cos(angle), sin = Math.sin(angle);
        const dx = node.x - center.x, dy = node.y - center.y;
        let lx = dx * cos + dy * sin;
        let ly = -dx * sin + dy * cos;
        const halfW = (entry.width || 0.4) * 0.5 + radius;
        const halfH = (entry.height || 0.4) * 0.5 + radius;
        if (Math.abs(lx) > halfW || Math.abs(ly) > halfH) continue;
        const overlapX = halfW - Math.abs(lx);
        const overlapY = halfH - Math.abs(ly);
        let nx = 0, ny = 0;
        if (overlapX < overlapY) {
          nx = lx < 0 ? -1 : 1;
          lx = nx * halfW;
        } else {
          ny = ly < 0 ? -1 : 1;
          ly = ny * halfH;
        }
        node.x = center.x + cos * lx - sin * ly;
        node.y = center.y + sin * lx + cos * ly;
        node.oldX = node.x - node.vx * dt * 0.2;
        node.oldY = node.y - node.vy * dt * 0.2;
        if (body.isDynamic && body.isDynamic() && body.applyForce) {
          const force = Math.min(1.5, Math.hypot(node.vx, node.vy) * node.mass * 0.12);
          const point = body.getWorldPoint ? body.getWorldPoint({ x: lx, y: ly }) : center;
          const worldNX = cos * nx - sin * ny;
          const worldNY = sin * nx + cos * ny;
          body.applyForce(Vec2(-worldNX * force, -worldNY * force), point, true);
        }
      }
    }

    _stepThermal(body, dt, env) {
      const mat = body.materialProps;
      const heatDelta = new Map();
      for (const node of body.nodes) {
        if (node.removed) continue;
        const nodeMat = node.materialProps || mat;
        if (!Number.isFinite(node.fuel)) node.fuel = Number.isFinite(nodeMat.ignition) ? 1 : 0;
        let delta = (this.ambientTemperature - node.temp) * (env.waterSurfaceAt && node.wetness > 0.1 ? 0.08 : 0.012) * dt;
        const surfaceFire = clamp(node.surfaceFireIntensity || 0, 0, 1);
        if (surfaceFire > 0.01) {
          // Sustained facade flames heat non-combustible structural material too.
          node.temp += 24 * surfaceFire * dt;
        }
        if (node.fireIntensity > 0.01 && node.fuel > 0) {
          node.burning = true;
          node.temp += 18 * node.fireIntensity * dt;
          // La llama visible decae lentamente; el combustible, no un temporizador,
          // determina cuándo termina realmente la combustión.
          node.fireIntensity = Math.max(0, node.fireIntensity - dt * 0.0006);
          node.fireSpreadTimer -= dt;
          if (node.fireSpreadTimer <= 0) {
            node.fireSpreadTimer = 0.55 + Math.random() * 0.65;
            const combustibleNeighbors = node.neighbors.filter(neighbor => {
              if (!neighbor || neighbor.removed || (neighbor.fireIntensity || 0) > 0.04 ||
                  !(neighbor.fuel > 0)) return false;
              const neighborMat = neighbor.materialProps || neighbor.body.materialProps;
              return Number.isFinite(neighborMat.ignition) &&
                neighbor.wetness < 0.8 && neighbor.moisture < 0.8;
            });
            if (combustibleNeighbors.length && Math.random() < 0.22) {
              const neighbor = combustibleNeighbors[Math.floor(Math.random() * combustibleNeighbors.length)];
              neighbor.fireIntensity = 0.22 + Math.random() * 0.2;
              neighbor.burning = true;
              neighbor.temp = Math.max(neighbor.temp, (neighbor.materialProps || neighbor.body.materialProps).ignition);
              neighbor.fireSpreadTimer = 0.55;
            }
          }
        } else if (!Number.isFinite(nodeMat.ignition)) {
          node.burning = false;
        }
        if (node.burning && node.fuel > 0) {
          node.temp += 34 * dt;
          node.char = clamp(node.char + dt * 0.009, 0, 1);
          const materialBurnRate = node.material === "rubber" ? 0.005 : 0.0035;
          node.fuel = Math.max(0, node.fuel -
            dt * materialBurnRate * (0.8 + clamp(node.fireIntensity || 0, 0, 1) * 0.4));
          node.mass = node.baseMass * (1 - node.char * 0.28);
        }
        if (Number.isFinite(nodeMat.ignition) && node.fuel <= 0) {
          node.burning = false;
          node.fireIntensity = 0;
          node.fireSpreadTimer = 0;
        }
        node.temp += delta;
        if (node.fuel > 0 && Number.isFinite(nodeMat.ignition) && node.temp >= nodeMat.ignition &&
            node.wetness < 0.8 && node.moisture < 0.8) {
          node.burning = true;
          node.fireIntensity = Math.max(node.fireIntensity || 0, 0.18);
        }
        if (!Number.isFinite(nodeMat.ignition) && node.fireIntensity <= 0.01) node.burning = false;
        if (node.temp >= nodeMat.melt) node.molten = true;
      }
      for (const spring of body.springs) {
        if (spring.broken) continue;
        const a = spring.a, b = spring.b;
        const springMat = spring.materialProps || mat;
        // Building meshes contain several parallel spring links per node pair.
        // Scale their lumped heat transfer so facade heat reaches the frame instead
        // of being numerically drained by the many links in one simulation step.
        const conductionScale = body.visual && body.visual.type === "building" ? 0.08 : 1;
        const flow = (a.temp - b.temp) * springMat.conductivity * dt * conductionScale /
          Math.max(0.1, springMat.heatCapacity);
        heatDelta.set(a, (heatDelta.get(a) || 0) - flow * 0.5);
        heatDelta.set(b, (heatDelta.get(b) || 0) + flow * 0.5);
      }
      for (const [node, delta] of heatDelta) node.temp += delta;
    }

    _accumulateSpringForces(body) {
      for (const spring of body.springs) {
        if (spring.broken) continue;
        const a = spring.a, b = spring.b;
        const dx = b.x - a.x, dy = b.y - a.y;
        const distance = Math.max(0.0001, Math.hypot(dx, dy));
        const nx = dx / distance, ny = dy / distance;
        const springMat = spring.materialProps || body.materialProps;
        const averageTemp = (a.temp + b.temp) * 0.5;
        const targetLength = (spring.baseRest + (spring.plasticOffset || 0)) * clamp(1 + springMat.expansion * (averageTemp - 20), 0.94, 1.12);
        const extension = distance - targetLength;
        const relativeRadialVelocity = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        const charFactor = 1 - Math.max(a.char, b.char) * 0.76;
        const thermalFactor = averageTemp > 100 ? Math.max(0.08, 1 - (averageTemp - 100) / 1000 * 0.9) : 1;
        const structuralDamage = body.visual && body.visual.type === "building" ? (spring.damage || 0) : 0;
        const remainingStiffness = 1 - structuralDamage * 0.82;
        const springForce = extension * spring.stiffness * remainingStiffness * 18 * charFactor * thermalFactor + relativeRadialVelocity * spring.damping * 0.85;
        a.fx += nx * springForce;
        a.fy += ny * springForce;
        b.fx -= nx * springForce;
        b.fy -= ny * springForce;
      }
    }

    _solveSprings(body, dt, env = {}, solverIterations = this.iterations, updateSeismicFatigue = false) {
      for (const spring of body.springs) {
        if (spring.broken) continue;
        const a = spring.a, b = spring.b;
        const dx = b.x - a.x, dy = b.y - a.y;
        const distance = Math.max(0.0001, Math.hypot(dx, dy));
        const springMat = spring.materialProps || body.materialProps;
        const averageTemp = (a.temp + b.temp) * 0.5;
        const expansion = 1 + springMat.expansion * (averageTemp - 20);
        const targetLength = (spring.baseRest + (spring.plasticOffset || 0)) * clamp(expansion, 0.94, 1.12);
        const signedStrain = (distance - targetLength) / targetLength;
        const strain = Math.abs(signedStrain);
        spring.strain = strain;
        const isBuilding = body.visual && body.visual.type === "building";
        const temperatureWeakening = averageTemp > 100 ? Math.max(0.08, 1 - (averageTemp - 100) / 950 * 0.9) : 1;
        const phaseWeakening = averageTemp >= springMat.melt ? 0.08 : 1;
        const charWeakening = 1 - Math.max(a.char, b.char) * 0.76;
        const moistureWeakening = 1 - Math.min(a.moisture, b.moisture) * (body.material === "wood" ? 0.25 : 0.08);
        const weakening = temperatureWeakening * phaseWeakening * charWeakening * moistureWeakening;
        // La aceleración sísmica y la fatiga se calculan una vez por paso físico,
        // no en cada iteración del solver estructural.
        const seismic = updateSeismicFatigue
          ? (typeof env.seismicAccelerationAt === "function"
            ? env.seismicAccelerationAt((a.x + b.x) * 0.5, (a.y + b.y) * 0.5)
            : env.seismicAcceleration)
          : null;
        const seismicX = seismic ? (Number.isFinite(seismic.ax) ? seismic.ax : (seismic.x || 0)) : 0;
        const seismicY = seismic ? (Number.isFinite(seismic.ay) ? seismic.ay : (seismic.y || 0)) : 0;
        const seismicLoad = seismic ? clamp(Math.hypot(seismicX, seismicY) / 22, 0, 2) : 0;
        // Repeated cyclic deformation accumulates fatigue without repeating expensive sampling.
        if (updateSeismicFatigue) {
          if (seismicLoad > 0 && strain > 0.028) {
            const materialFactor = spring.reinforced ? 0.58 : 1;
            spring.seismicFatigue += dt * seismicLoad * (strain - 0.028) * 1.0 * materialFactor;
          } else {
            spring.seismicFatigue = Math.max(0, spring.seismicFatigue - dt * 0.035);
          }
        }
        let tensileLimit = spring.strength * weakening * 1.12;
        let compressionLimit = (spring.compressionStrength || spring.strength * 2.4) * weakening * 1.12;
        if (isBuilding) {
          // Dimensionless, game-calibrated member limits (not code-design material values).
          tensileLimit = (spring.reinforced ? 0.28 : 0.17) * weakening;
          compressionLimit = (spring.reinforced ? 0.30 : 0.20) * weakening;

          // Thermal exposure progressively damages load-bearing connections. This
          // continues after ignition while the structure retains stored heat.
          // Reinforced members resist the same heat longer, but are not invulnerable.
          if (averageTemp > 140) {
            const heatStress = clamp((averageTemp - 140) / 360, 0, 1);
            const thermalDamageRate = 0.085 * heatStress * (spring.reinforced ? 0.55 : 1);
            spring.damage = clamp(
              (spring.damage || 0) + dt * thermalDamageRate / Math.max(1, solverIterations),
              0, 1
            );
          }

          const yieldLimit = spring.reinforced ? 0.085 : 0.05;
          if (strain > yieldLimit) {
            const overYield = strain / yieldLimit - 1;
            spring.damage = clamp((spring.damage || 0) + dt * overYield * 0.035 / Math.max(1, solverIterations), 0, 1);
            const permanentSet = Math.min(0.002, (strain - yieldLimit) * 0.012) * dt / Math.max(1, solverIterations);
            spring.plasticOffset = clamp(
              (spring.plasticOffset || 0) + Math.sign(signedStrain) * permanentSet * targetLength,
              -targetLength * 0.08,
              targetLength * 0.08
            );
          }
        }
        if (signedStrain > tensileLimit || signedStrain < -compressionLimit || spring.seismicFatigue >= 0.48 || (isBuilding && spring.damage >= 0.92)) {
          spring.broken = true;
          a.debris = b.debris = true;
          continue;
        }
        const wa = a.fixed ? 0 : 1 / Math.max(0.02, a.mass);
        const wb = b.fixed ? 0 : 1 / Math.max(0.02, b.mass);
        const total = wa + wb;
        if (!total) continue;
        const thermalStiffness = averageTemp > 100 ? Math.max(0.08, 1 - (averageTemp - 100) / 1000 * 0.9) : 1;
        const structuralDamage = isBuilding ? (spring.damage || 0) : 0;
        const effectiveStiffness = spring.stiffness * (1 - structuralDamage * 0.82);
        const correction = (distance - targetLength) / distance * effectiveStiffness * thermalStiffness * 0.42;
        const cx = dx * correction, cy = dy * correction;
        a.x += cx * wa / total;
        a.y += cy * wa / total;
        b.x -= cx * wb / total;
        b.y -= cy * wb / total;
        const rvx = b.vx - a.vx, rvy = b.vy - a.vy;
        const radial = (rvx * dx + rvy * dy) / distance;
        const damping = radial * spring.damping * dt;
        a.vx += dx / distance * damping * wa / total;
        a.vy += dy / distance * damping * wa / total;
        b.vx -= dx / distance * damping * wb / total;
        b.vy -= dy / distance * damping * wb / total;
      }
    }

    _groundContactFloor(body, node, groundY) {
      if (!Number.isFinite(groundY)) return -Infinity;
      if (body.visual && body.visual.type === "building") {
        if (node.foundation) return groundY - body.foundationDepth + node.row * body.spacingY;
        // The first visible row is the actual building base: do not lift it
        // above the terrain, or the first storey is artificially compressed.
        if (node.row === body.foundationRows) return groundY;
      }
      return groundY + 0.06;
    }

    step(dt, env = {}) {
      if (dt <= 0) return;
      const h = Math.min(dt, 1 / 60);
      this.time += h;
      let nodeTotal = 0, springTotal = 0, brokenTotal = 0, hotTotal = 0;
      for (const body of this.bodies) {
        if (body.removed) continue;
        this._stepThermal(body, h, env);
        for (const node of body.nodes) { node.fx = 0; node.fy = 0; }
        this._accumulateSpringForces(body);
        for (const node of body.nodes) {
          if (node.removed) continue;
          const previousX = node.x;
          const previousY = node.y;
          if (node.fixed && body.visual && body.visual.type === "building" && (env.groundMotionAt || env.groundMotion)) {
            const motion = typeof env.groundMotionAt === "function" ? env.groundMotionAt(node.restX) : env.groundMotion;
            if (motion) {
              node.x = node.restX + (motion.x || 0);
              node.y = node.restY + (motion.y || 0);
              node.vx = motion.vx || 0;
              node.vy = motion.vy || 0;
            }
          }
          node.oldX = previousX;
          node.oldY = previousY;
          const force = this._nodeForces(node, body, env, h);
          node.fx += force.fx; node.fy += force.fy;
          const localSeismic = typeof env.seismicAccelerationAt === "function"
            ? env.seismicAccelerationAt(node.x, node.y)
            : env.seismicAcceleration;
          if (localSeismic && !node.fixed) {
            const groundReference = Number.isFinite(env.groundY) ? env.groundY : 0;
            const heightRatio = body.visual && body.visual.type === "building"
              ? clamp((node.y - groundReference) / Math.max(1, body.rows * body.spacingY), 0, 1)
              : 0;
            const seismicAmplification = body.visual && body.visual.type === "building"
              ? 1 + heightRatio * 2.4
              : 1;
            node.fx -= (localSeismic.ax || 0) * node.mass * 0.65 * seismicAmplification;
            node.fy -= (localSeismic.ay || 0) * node.mass * 0.65 * seismicAmplification;
          }
          if (!node.fixed) {
            node.vx += node.fx / Math.max(0.02, node.mass) * h;
            node.vy += node.fy / Math.max(0.02, node.mass) * h;
            // Gravity is integrated directly; air resistance is applied by aerodynamic forces, not a constant per-frame speed loss.
            node.x += node.vx * h;
            node.y += node.vy * h;
          } else if (!env.groundMotion || !body.visual || body.visual.type !== "building") {
            node.vx = node.vy = 0;
          }
          // Ground contact uses a soft granular response for soil and rigid support for other solids.
          const contactFloor = this._groundContactFloor(body, node, env.groundY);
          if (!node.fixed && node.y < contactFloor) node.y = contactFloor;
          nodeTotal++;
          if (node.temp > 100) hotTotal++;
        }
        // Tall meshes need more constraint passes so gravity is transmitted
        // through the full height instead of accumulating as numerical sag.
        const solverIterations = body.visual && body.visual.type === "building" && body.rows >= 40
          ? 28
          : this.iterations;
        for (let iteration = 0; iteration < solverIterations; iteration++) {
          this._solveSprings(body, h, env, solverIterations, iteration === solverIterations - 1);
        }
        for (const node of body.nodes) {
          if (node.removed) continue;
          if (node.fixed) continue;
          const contactFloor = this._groundContactFloor(body, node, env.groundY);
          if (node.y < contactFloor) node.y = contactFloor;
          node.x = clamp(node.x, -300, 300);
          this._collideRigidBodies(node, env.colliders, h);
          node.vx = (node.x - node.oldX) / h;
          node.vy = (node.y - node.oldY) / h;
          const velocityFloor = this._groundContactFloor(body, node, env.groundY);
          if (body.visual && body.visual.type === "building" && node.y <= velocityFloor + 0.08) {
            // Remove downward velocity at contact so fallen fragments settle instead of jittering or hovering.
            if (node.vy < 0) node.vy = 0;
            node.vx *= node.foundation ? 0.08 : 0.18;
          }
          node.vx = clamp(node.vx, -36, 36);
          node.vy = clamp(node.vy, -36, 36);
        }
        springTotal += body.springs.length;
        brokenTotal += body.springs.filter(spring => spring.broken).length;
      }
      this.lastStats = { nodes: nodeTotal, springs: springTotal, broken: brokenTotal, hot: hotTotal };
    }

    getCollisionProxies() {
      const proxies = [];
      for (const body of this.bodies) {
        if (body.removed) continue;
        const xs = body.nodes.map(n => n.x), ys = body.nodes.map(n => n.y);
        const minX = Math.min(...xs), maxX = Math.max(...xs);
        const minY = Math.min(...ys), maxY = Math.max(...ys);
        const centerX = (minX + maxX) / 2, centerY = (minY + maxY) / 2;
        proxies.push({ kind: "softBody", body: { getPosition: () => ({ x: centerX, y: centerY }), getAngle: () => 0, isDynamic: () => false }, x: centerX, y: centerY, width: Math.max(0.1, maxX - minX), height: Math.max(0.1, maxY - minY) });
      }
      return proxies;
    }

    draw(ctx, worldToScreen, scale, debugVisible = false) {
      for (const body of this.bodies) {
        if (body.removed || !body.nodes.length) continue;
        ctx.save();
        if (body.visual) this._drawStructuralSkin(ctx, body, worldToScreen);
        else {
          ctx.fillStyle = body.fill;
          for (let row = 0; row < body.rows - 1; row++) {
            for (let col = 0; col < body.cols - 1; col++) {
              const a = body.grid[row] && body.grid[row][col];
              const b = body.grid[row] && body.grid[row][col + 1];
              const c = body.grid[row + 1] && body.grid[row + 1][col];
              const d = body.grid[row + 1] && body.grid[row + 1][col + 1];
              if (!a || !b || !c || !d || !this._cellIntact(body, a, b, c, d)) continue;
              const pa = worldToScreen(a.x, a.y), pb = worldToScreen(b.x, b.y), pc = worldToScreen(c.x, c.y), pd = worldToScreen(d.x, d.y);
              ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.lineTo(pd.x, pd.y); ctx.lineTo(pc.x, pc.y); ctx.closePath(); ctx.fill();
            }
          }
        }
        if (body.visual && body.visual.type === "building") {
          // Broken connections leave visible concrete/steel rubble that keeps moving with its nodes.
          for (const node of body.nodes) {
            if (!node.debris) continue;
            const p = worldToScreen(node.x, node.y);
            const size = Math.max(2.2, scale * 0.13);
            const shade = (node.row * 7 + node.col * 11) % 3;
            ctx.fillStyle = ["#777b78", "#96958d", "#5f6868"][shade];
            ctx.strokeStyle = "rgba(42,48,48,0.72)";
            ctx.lineWidth = Math.max(0.7, scale * 0.018);
            ctx.beginPath();
            ctx.moveTo(p.x - size, p.y - size * 0.55);
            ctx.lineTo(p.x + size * 0.65, p.y - size);
            ctx.lineTo(p.x + size, p.y + size * 0.35);
            ctx.lineTo(p.x - size * 0.45, p.y + size);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
          }
        }
        if (debugVisible) {
          for (const spring of body.springs) {
            if (spring.broken) continue;
            const a = worldToScreen(spring.a.x, spring.a.y);
            const b = worldToScreen(spring.b.x, spring.b.y);
            ctx.strokeStyle = spring.reinforced ? "#c99b65" : spring.kind === "bend" ? "rgba(182,207,211,0.42)" : spring.kind === "shear" ? "rgba(184,207,205,0.74)" : "#f4d18c";
            ctx.lineWidth = spring.kind === "structural" ? 1.8 : 1;
            ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
          }
          for (const node of body.nodes) {
            const p = worldToScreen(node.x, node.y);
            ctx.fillStyle = node.burning ? "#ff8a45" : node.temp > 120 ? "#eea05b" : "#f5e2b2";
            ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(1.8, scale * 0.06), 0, Math.PI * 2); ctx.fill();
            if (node.wetness > 0.45) {
              ctx.strokeStyle = "rgba(111,211,231,0.85)";
              ctx.lineWidth = 1;
              ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(2.5, scale * 0.09), 0, Math.PI * 2); ctx.stroke();
            }
          }
        }
        ctx.restore();
      }
    }

    _cellIntact(body, a, b, c, d) {
      const links = [
        body.springLookup.get(this._springKey(body, a, b)),
        body.springLookup.get(this._springKey(body, a, c)),
        body.springLookup.get(this._springKey(body, b, d)),
        body.springLookup.get(this._springKey(body, c, d)),
        body.springLookup.get(this._springKey(body, a, d))
      ];
      return links.every(link => link && !link.broken);
    }

    _drawStructuralSkin(ctx, body, worldToScreen) {
      const visual = body.visual;

      // Armazón portante interior, dibujado detrás de la fachada.
      // Cada barra consulta el resorte real del edificio: si se rompe, deja de dibujarse.
      if (visual.type === "building") {
        ctx.save();
        ctx.lineCap = "square";
        const drawMember = (a, b, width, color) => {
          if (!a || !b) return;
          const spring = body.springLookup.get(this._springKey(body, a, b));
          if (!spring || spring.broken) return;
          const pa = worldToScreen(a.x, a.y), pb = worldToScreen(b.x, b.y);
          ctx.strokeStyle = color;
          ctx.lineWidth = width;
          ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
        };
        const columnWidth = 3.2;
        const beamWidth = 2.8;
        for (const col of visual.frameCols || []) {
          for (let row = visual.foundationRows || 0; row < body.rows - 1; row++) {
            drawMember(body.grid[row] && body.grid[row][col], body.grid[row + 1] && body.grid[row + 1][col],
              columnWidth, "#344b56");
          }
        }
        for (const row of visual.beamRows || []) {
          for (let col = 0; col < body.cols - 1; col++) {
            drawMember(body.grid[row] && body.grid[row][col], body.grid[row] && body.grid[row][col + 1],
              beamWidth, "#475f69");
          }
        }
        const frameCols = visual.frameCols || [];
        for (let index = 0; index < frameCols.length - 1; index++) {
          const left = frameCols[index], right = frameCols[index + 1];
          for (let row = visual.foundationRows || 0; row < body.rows - 1; row += 2) {
            drawMember(body.grid[row] && body.grid[row][left], body.grid[row + 1] && body.grid[row + 1][right],
              1.6, "rgba(93,117,126,0.82)");
            drawMember(body.grid[row] && body.grid[row][right], body.grid[row + 1] && body.grid[row + 1][left],
              1.6, "rgba(93,117,126,0.82)");
          }
        }
        ctx.restore();
      }

      for (let row = body.visual.foundationRows || 0; row < body.rows - 1; row++) {
        for (let col = 0; col < body.cols - 1; col++) {
          const a = body.grid[row] && body.grid[row][col];
          const b = body.grid[row] && body.grid[row][col + 1];
          const c = body.grid[row + 1] && body.grid[row + 1][col];
          const d = body.grid[row + 1] && body.grid[row + 1][col + 1];
          if (!a || !b || !c || !d || !this._cellIntact(body, a, b, c, d)) continue;
          if (visual.type === "building" && visual.doorway) {
            const door = visual.doorway;
            const minX = Math.min(a.x, b.x, c.x, d.x), maxX = Math.max(a.x, b.x, c.x, d.x);
            const minY = Math.min(a.y, b.y, c.y, d.y), maxY = Math.max(a.y, b.y, c.y, d.y);
            if (maxX > door.x - door.width * 0.5 && minX < door.x + door.width * 0.5 &&
                maxY > door.baseY && minY < door.baseY + door.height) continue;
          }
          const pa = worldToScreen(a.x, a.y), pb = worldToScreen(b.x, b.y), pc = worldToScreen(c.x, c.y), pd = worldToScreen(d.x, d.y);
          let color = body.materialProps.color;
          if (visual.type === "building") {
            color = visual.palette[(row * 3 + col) % visual.palette.length];
            const averageChar = (a.char + b.char + c.char + d.char) * 0.25;
            if (averageChar > 0.05) color = "#66534b";
          } else if (visual.type === "ship") {
            color = row < 3 ? visual.hull : row === 3 ? visual.deck : visual.cabin;
            if ((a.char + b.char + c.char + d.char) > 0.5) color = "#493b34";
          }
          ctx.fillStyle = color;
          ctx.strokeStyle = visual.type === "ship" ? visual.trim || "#263c4b" : "rgba(45,60,67,0.5)";
          ctx.lineWidth = 0.8;
          ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.lineTo(pd.x, pd.y); ctx.lineTo(pc.x, pc.y); ctx.closePath(); ctx.fill(); ctx.stroke();

          if (visual.type === "ship" && visual.entry) {
            const ship = visual.entry;
            const centerX = ship.body.getPosition().x;
            const localX = (a.x + b.x + c.x + d.x) * 0.25 - centerX;
            const compartments = ship.compartments || [];
            const compartment = compartments.length ? compartments.reduce((best, item) =>
              Math.abs(item.x - localX) < Math.abs(best.x - localX) ? item : best, compartments[0]) : null;
            if (compartment && row <= 2 && compartment.water > 0.02) {
              const fill = clamp(compartment.water, 0, 1);
              const leftY = pa.y + (pc.y - pa.y) * fill;
              const rightY = pb.y + (pd.y - pb.y) * fill;
              ctx.fillStyle = "rgba(39,157,205,0.78)";
              ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.lineTo(pb.x + (pd.x - pb.x) * fill, rightY); ctx.lineTo(pa.x + (pc.x - pa.x) * fill, leftY); ctx.closePath(); ctx.fill();
            }
            if (compartment && compartment.hole && row <= 1 && col === Math.round((body.cols - 1) * 0.5 + compartment.x / body.spacing)) {
              const hx = (pa.x + pb.x + pc.x + pd.x) * 0.25;
              const hy = (pa.y + pb.y + pc.y + pd.y) * 0.25;
              ctx.fillStyle = "#172631";
              ctx.beginPath(); ctx.arc(hx, hy, 2.8, 0, Math.PI * 2); ctx.fill();
            }
            if (ship.rustFactor > 0.02 && row < 3) {
              ctx.fillStyle = "rgba(153,91,52," + clamp(ship.rustFactor * 0.32, 0, 0.32) + ")";
              ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.lineTo(pd.x, pd.y); ctx.lineTo(pc.x, pc.y); ctx.closePath(); ctx.fill();
            }
          }

          if (visual.type === "building") {
            const wx = (pa.x + pb.x + pc.x + pd.x) * 0.25;
            const wy = (pa.y + pb.y + pc.y + pd.y) * 0.25;
            const cellW = Math.max(2, Math.hypot(pb.x - pa.x, pb.y - pa.y));
            const cellH = Math.max(2, Math.hypot(pc.x - pa.x, pc.y - pa.y));
            if (row > 1 && row < body.rows - 2 && col % 2 === 0) {
              const ww = Math.max(4, cellW * 0.58);
              const wh = Math.max(5, cellH * 0.68);
              ctx.fillStyle = "#53646b";
              ctx.fillRect(wx - ww * 0.5 - 1, wy - wh * 0.5 - 1, ww + 2, wh + 2);
              ctx.fillStyle = row % 4 === 0 ? "#243f50" : "#31566b";
              ctx.fillRect(wx - ww * 0.5, wy - wh * 0.5, ww, wh);
              ctx.fillStyle = "rgba(190,226,235,0.22)";
              ctx.fillRect(wx - ww * 0.36, wy - wh * 0.34, ww * 0.24, wh * 0.68);
              ctx.fillStyle = "rgba(13,32,43,0.32)";
              ctx.fillRect(wx + ww * 0.08, wy - wh * 0.5, Math.max(1, ww * 0.08), wh);
              ctx.fillRect(wx - ww * 0.5, wy + wh * 0.36, ww, Math.max(1, wh * 0.1));
              if ((row + visual.styleIndex) % 5 === 0 && col % 4 === 0) {
                ctx.fillStyle = "#858d8b";
                ctx.fillRect(wx - cellW * 0.42, wy + cellH * 0.36, cellW * 0.84, Math.max(1.5, cellH * 0.12));
                ctx.fillStyle = "#4e5b60";
                ctx.fillRect(wx - cellW * 0.38, wy + cellH * 0.25, cellW * 0.76, 1);
              }
            }
            if (col % 6 === 0) {
              ctx.fillStyle = "rgba(72,84,86,0.24)";
              ctx.fillRect(wx - cellW * 0.055, wy - cellH * 0.5, Math.max(1, cellW * 0.11), cellH);
            }
            if (row % 2 === 0) {
              ctx.fillStyle = "rgba(69,79,80,0.28)";
              ctx.fillRect(pa.x, pa.y - 0.7, Math.max(1, pb.x - pa.x), 1.1);
            }
          } else if (visual.type === "ship" && row >= 4 && col % 2 === 0) {
            const wx = (pa.x + pb.x + pc.x + pd.x) * 0.25;
            const wy = (pa.y + pb.y + pc.y + pd.y) * 0.25;
            const ww = Math.max(3, Math.abs(pb.x - pa.x) * 0.27);
            const wh = Math.max(3, Math.abs(pc.y - pa.y) * 0.2);
            ctx.fillStyle = "rgba(52,102,126,0.9)";
            ctx.fillRect(wx - ww * 0.5, wy - wh * 0.5, ww, wh);
          }
        }
        if (visual.type === "building") {
          const door = visual.doorway;
          if (door) {
            const topLeft = worldToScreen(door.x - door.width * 0.5, door.baseY + door.height);
            const bottomRight = worldToScreen(door.x + door.width * 0.5, door.baseY);
            const doorW = bottomRight.x - topLeft.x, doorH = bottomRight.y - topLeft.y;
            // Marco sin panel opaco: conserva un hueco visual de entrada.
            ctx.strokeStyle = "#344b56";
            ctx.lineWidth = Math.max(2, doorW * 0.045);
            ctx.strokeRect(topLeft.x, topLeft.y, doorW, doorH);
          }
          const topRow = body.grid[body.rows - 1];
          const left = topRow && topRow[0];
          const right = topRow && topRow[topRow.length - 1];
          if (left && right) {
            const a = worldToScreen(left.x, left.y), b = worldToScreen(right.x, right.y);
            ctx.fillStyle = "#626e70";
            ctx.fillRect(a.x - 2, a.y - 3, b.x - a.x + 4, 4);
            ctx.fillStyle = "#d1d0c5";
            ctx.fillRect(a.x, a.y - 5, b.x - a.x, 2);
            for (let col = 1; col < body.cols - 1; col += 3) {
              const node = topRow[col];
              if (!node) continue;
              const p = worldToScreen(node.x, node.y);
              ctx.fillStyle = "#7b8582";
              ctx.fillRect(p.x - 1.5, p.y - 10, 3, 7);
            }
          }
        }
      }
    }
  }

  const Vec2 = (x, y) => ({ x, y });
  window.SoftMatterWorld = SoftMatterWorld;
  window.SoftMatterMaterials = MATERIALS;
})();