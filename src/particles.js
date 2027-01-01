/* WORLD SANDBOX · Lightweight particle materials
   Granular soil + a position-based liquid approximation for the browser. */
(() => {
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

  class ParticleWorld {
    constructor() {
      this.particles = [];
      this.maxParticles = 700;
      this.activeEmitter = null;
      this.emitterClock = 0;
      this.stats = { water: 0, sand: 0, soil: 0 };
      this.cellSize = 0.82;
      this.gravity = 9.81;
    }

    clear() {
      this.particles.length = 0;
      this.stats = { water: 0, sand: 0, soil: 0 };
    }

    recount() {
      const stats = { water: 0, sand: 0, soil: 0 };
      for (const p of this.particles) stats[p.kind] = (stats[p.kind] || 0) + 1;
      this.stats = stats;
    }

    spawn(kind, x, y, count = 1, velocity = { x: 0, y: 0 }) {
      if (!["water", "sand", "soil"].includes(kind)) return 0;
      const specs = {
        water: { radius: 0.205, mass: 0.12, color: "#79d7eb", drag: 0.985 },
        sand: { radius: 0.105, mass: 0.28, color: "#d9bb7b", drag: 0.995 },
        soil: { radius: 0.145, mass: 0.42, color: "#96704d", drag: 0.993 }
      };
      const spec = specs[kind];
      const allowed = Math.max(0, Math.min(Math.floor(count), this.maxParticles - this.particles.length));
      for (let i = 0; i < allowed; i++) {
        const spread = kind === "water" ? 0.18 : 0.22;
        this.particles.push({
          kind, x: x + (Math.random() - 0.5) * spread,
          y: y + (Math.random() - 0.5) * spread,
          vx: (velocity.x || 0) + (Math.random() - 0.5) * (kind === "water" ? 0.5 : 0.8),
          vy: (velocity.y || 0) + (Math.random() - 0.5) * 0.35,
          radius: spec.radius, mass: spec.mass, color: spec.color,
          drag: spec.drag, age: 0
        });
      }
      this.recount();
      return allowed;
    }

    seedSoil(centerX, groundY, count = 92, kind = "sand") {
      let placed = 0;
      let row = 0;
      while (placed < count && row < 30) {
        const columns = 4 + row * 2;
        for (let col = 0; col < columns && placed < count; col++) {
          const spacing = kind === "sand" ? 0.205 : 0.28;
          const x = centerX + (col - (columns - 1) / 2) * spacing;
          const y = groundY + 0.13 + row * spacing * 0.86;
          placed += this.spawn(kind, x, y, 1);
        }
        row++;
      }
      return placed;
    }

    seedOcean(minX, maxX, seaLevel, groundY, surfaceAt) {
      const span = Math.max(8, maxX - minX);
      const columns = Math.max(28, Math.min(64, Math.floor(span / 0.49)));
      const rows = Math.max(7, Math.min(17, Math.floor((seaLevel - groundY) / 0.49)));
      const dx = span / columns;
      const dy = (seaLevel - groundY - 0.36) / rows;
      let placed = 0;
      for (let row = 0; row < rows && this.particles.length < this.maxParticles; row++) {
        for (let col = 0; col < columns && this.particles.length < this.maxParticles; col++) {
          const x = minX + (col + 0.5) * dx + (row % 2) * dx * 0.5;
          const y = seaLevel - 0.35 - (row + 0.5) * dy;
          const top = typeof surfaceAt === "function" ? surfaceAt(x) : seaLevel;
          if (y < top - 0.1 && y > groundY + 0.25) {
            placed += this.spawn("water", x, y, 1);
          }
        }
      }
      return placed;
    }

    emitAt(kind, x, y, burst = 5, velocity = { x: 0, y: 0 }) {
      return this.spawn(kind, x, y, burst, velocity);
    }

    setEmitter(kind) {
      this.activeEmitter = kind || null;
      this.emitterClock = 0;
    }

    emitWhileDragging(x, y, dt = 1 / 60) {
      if (!this.activeEmitter) return;
      this.emitterClock -= dt;
      if (this.emitterClock > 0) return;
      this.emitterClock = this.activeEmitter === "water" ? 0.055 : 0.075;
      const velocity = this.activeEmitter === "water"
        ? { x: 0, y: -0.4 }
        : { x: 0, y: -0.9 };
      this.emitAt(this.activeEmitter, x, y, this.activeEmitter === "water" ? 5 : 4, velocity);
    }

    _key(x, y) {
      return Math.floor(x / this.cellSize) + ":" + Math.floor(y / this.cellSize);
    }

    _buildGrid() {
      const grid = new Map();
      for (let i = 0; i < this.particles.length; i++) {
        const p = this.particles[i];
        const key = this._key(p.x, p.y);
        let bucket = grid.get(key);
        if (!bucket) grid.set(key, bucket = []);
        bucket.push(i);
      }
      return grid;
    }

    _collideBounds(p, options) {
      const floorY = p.kind === "water" ? options.seabedY : options.groundY;
      if (Number.isFinite(floorY) && p.y - p.radius < floorY) {
        p.y = floorY + p.radius;
        if (p.vy < 0) p.vy *= p.kind === "water" ? -0.04 : -0.015;
        p.vx *= p.kind === "water" ? 0.985 : 0.94;
      }
      if (p.kind === "water" && typeof options.surfaceAt === "function") {
        const surface = options.surfaceAt(p.x);
        const ceiling = surface - p.radius * 0.8;
        if (p.y > ceiling) {
          p.y = ceiling;
          if (p.vy > 0) p.vy *= -0.08;
        }
      }
    }

    _collideBodies(p, entries) {
      for (const entry of entries) {
        if (!entry || entry.removed || !entry.body || !Number.isFinite(entry.width) || !Number.isFinite(entry.height)) continue;
        const body = entry.body;
        const position = body.getPosition();
        const hw = entry.width * 0.5;
        const hh = entry.height * 0.5;
        if (Math.abs(p.x - position.x) > hw + p.radius + 0.15 || Math.abs(p.y - position.y) > hh + p.radius + 0.15) continue;
        const angle = body.getAngle();
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const dx = p.x - position.x;
        const dy = p.y - position.y;
        let lx = dx * cos + dy * sin;
        let ly = -dx * sin + dy * cos;

        if (p.kind === "water" && entry.kind === "ship") {
          const hullY = -0.38;
          if (Math.abs(lx) <= 2.65 && ly < hullY + p.radius && ly > hullY - p.radius * 2) {
            ly = hullY - p.radius;
            const wx = position.x + cos * lx - sin * ly;
            const wy = position.y + sin * lx + cos * ly;
            p.x = wx;
            p.y = wy;
            p.vy = Math.min(p.vy, -0.5);
            if (body.isDynamic && body.isDynamic()) {
              const point = body.getWorldPoint({ x: lx, y: hullY });
              body.applyForce({ x: -sin * 0.025, y: cos * 0.075 }, point, true);
            }
          }
          continue;
        }

        const penX = hw + p.radius - Math.abs(lx);
        const penY = hh + p.radius - Math.abs(ly);
        if (penX <= 0 || penY <= 0) continue;
        if (penX < penY) {
          const normal = lx < 0 ? -1 : 1;
          lx = normal * (hw + p.radius);
          p.vx *= p.kind === "water" ? 0.82 : 0.62;
          p.vy *= p.kind === "water" ? 0.97 : 0.88;
        } else {
          const normal = ly < 0 ? -1 : 1;
          ly = normal * (hh + p.radius);
          if (normal < 0 && p.vy < 0) p.vy *= p.kind === "water" ? -0.04 : -0.025;
          p.vx *= p.kind === "water" ? 0.98 : 0.84;
        }
        p.x = position.x + cos * lx - sin * ly;
        p.y = position.y + sin * lx + cos * ly;
      }
    }

    _solvePairs(grid) {
      const offsets = [[0, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
      for (const [key, bucket] of grid) {
        const [cx, cy] = key.split(":").map(Number);
        for (const [ox, oy] of offsets) {
          const other = grid.get((cx + ox) + ":" + (cy + oy));
          if (!other) continue;
          for (const i of bucket) {
            for (const j of other) {
              if (ox === 0 && oy === 0 && j <= i) continue;
              const a = this.particles[i];
              const b = this.particles[j];
              if (!a || !b || a.kind !== b.kind) continue;
              let dx = b.x - a.x;
              let dy = b.y - a.y;
              const distanceSq = dx * dx + dy * dy;
              const target = a.radius + b.radius;
              if (distanceSq < 1e-9) continue;
              const distance = Math.sqrt(distanceSq);
              if (a.kind === "water" && distance < 0.78) {
                const viscosity = 0.055 * (1 - distance / 0.78);
                const avgX = (a.vx + b.vx) * 0.5;
                const avgY = (a.vy + b.vy) * 0.5;
                a.vx += (avgX - a.vx) * viscosity;
                a.vy += (avgY - a.vy) * viscosity;
                b.vx += (avgX - b.vx) * viscosity;
                b.vy += (avgY - b.vy) * viscosity;
                if (distance > target && distance < target + 0.12) {
                  const cohesion = (distance - target) * 0.008;
                  const nx = dx / distance;
                  const ny = dy / distance;
                  a.vx += nx * cohesion;
                  a.vy += ny * cohesion;
                  b.vx -= nx * cohesion;
                  b.vy -= ny * cohesion;
                }
              }
              if (distanceSq >= target * target) continue;
              const nx = dx / distance;
              const ny = dy / distance;
              const overlap = target - distance;
              const shareA = b.mass / (a.mass + b.mass);
              const shareB = a.mass / (a.mass + b.mass);
              a.x -= nx * overlap * shareA * 0.52;
              a.y -= ny * overlap * shareA * 0.52;
              b.x += nx * overlap * shareB * 0.52;
              b.y += ny * overlap * shareB * 0.52;

              const relative = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
              if (relative < 0) {
                const restitution = a.kind === "water" ? 0.015 : 0.025;
                const impulse = -(1 + restitution) * relative * 0.5;
                a.vx -= nx * impulse * shareA;
                a.vy -= ny * impulse * shareA;
                b.vx += nx * impulse * shareB;
                b.vy += ny * impulse * shareB;
              }
              if (a.kind === "water") {
                const viscosity = 0.018;
                const avgX = (a.vx + b.vx) * 0.5;
                const avgY = (a.vy + b.vy) * 0.5;
                a.vx += (avgX - a.vx) * viscosity;
                a.vy += (avgY - a.vy) * viscosity;
                b.vx += (avgX - b.vx) * viscosity;
                b.vy += (avgY - b.vy) * viscosity;
              } else {
                a.vx *= 0.996; b.vx *= 0.996;
                if (Math.abs(a.vy) < 0.12) a.vy = 0;
                if (Math.abs(b.vy) < 0.12) b.vy = 0;
              }
            }
          }
        }
      }
    }

    step(dt, entries, options = {}) {
      if (dt <= 0 || !this.particles.length) return;
      const safeDt = Math.min(dt, 1 / 30);
      const substeps = 2;
      const h = safeDt / substeps;
      for (let sub = 0; sub < substeps; sub++) {
        for (const p of this.particles) {
          const gravity = this.gravity;
          if (p.kind === "water" && options.liquidPressure) {
            // Hydrostatic support counters most gravity so the liquid remains a volume.
            p.vy -= gravity * h;
            p.vy += gravity * 0.998 * h;
            if (typeof options.surfaceAt === "function") {
              const depth = Math.max(0, options.surfaceAt(p.x) - p.y);
              const waveDrift = Math.sin(p.x * 0.18 + (options.time || 0) * 0.45) * 0.16;
              const tsunamiCurrent = typeof options.waterCurrentAt === "function" ? options.waterCurrentAt(p.x, p.y) : null;
              const currentX = tsunamiCurrent && Number.isFinite(tsunamiCurrent.x) ? tsunamiCurrent.x : 0;
              const currentY = tsunamiCurrent && Number.isFinite(tsunamiCurrent.y) ? tsunamiCurrent.y : 0;
              p.vx += (waveDrift + currentX + (options.wind || 0) * 0.0015 * (options.windDirection || 1)) * h;
              p.vy += currentY * h;
              if (depth < 0.8) p.vy += Math.sin((options.time || 0) * 1.2 + p.x * 0.2) * 0.11 * h;
            }
          } else {
            p.vy -= gravity * h;
            if (p.kind === "water" && Number.isFinite(options.wind)) p.vx += options.wind * 0.0015 * h * (options.windDirection || 1);
          }
          const localSeismic = typeof options.seismicAccelerationAt === "function"
            ? options.seismicAccelerationAt(p.x, p.y)
            : options.seismicAcceleration;
          if (localSeismic) {
            p.vx -= (localSeismic.ax || 0) * h * 0.65;
            p.vy -= (localSeismic.ay || 0) * h * 0.65;
          }
          // Quadratic air resistance: Fd = 1/2 rho Cd A v².
          // Liquid particles inside the ocean use fluid pressure/viscosity instead.
          if (!(p.kind === "water" && options.liquidPressure)) {
            const air = typeof options.airVelocityAt === "function"
              ? options.airVelocityAt(p.x, p.y)
              : null;
            const windX = air && Number.isFinite(air.x)
              ? air.x
              : (options.wind || 0) * (options.windDirection || 1);
            const windY = air && Number.isFinite(air.y)
              ? air.y
              : (options.windY || 0);
            const relativeX = p.vx - windX;
            const relativeY = p.vy - windY;
            const relativeSpeed = Math.hypot(relativeX, relativeY);
            if (relativeSpeed > 0.001) {
              const airDensity = typeof options.airDensityAt === "function"
                ? options.airDensityAt(p.y)
                : Number.isFinite(options.airDensity) ? options.airDensity : 1.225;
              const area = Math.PI * p.radius * p.radius;
              const dragCoefficient = p.kind === "water" ? 0.47 : 0.82;
              const dragForce = 0.5 * airDensity * dragCoefficient * area * relativeSpeed * relativeSpeed;
              // Explicit Euler drag must not reverse a particle's velocity relative to the air
              // in a single substep; cap the deceleration to keep fast particles stable.
              const dragAcceleration = Math.min(
                dragForce / Math.max(0.02, p.mass),
                relativeSpeed / h
              );
              p.vx -= relativeX / relativeSpeed * dragAcceleration * h;
              p.vy -= relativeY / relativeSpeed * dragAcceleration * h;
            }
          }
          const maxSpeed = p.kind === "water" ? 15 : 18;
          p.vx = clamp(p.vx, -maxSpeed, maxSpeed);
          p.vy = clamp(p.vy, -maxSpeed, maxSpeed);
          p.x += p.vx * h;
          p.y += p.vy * h;
          p.age += h;
          this._collideBounds(p, options);
        }
        let grid = this._buildGrid();
        this._solvePairs(grid);
        if (entries && entries.length) {
          for (const p of this.particles) this._collideBodies(p, entries);
        }
        // One extra local relaxation keeps dense liquid and granular piles stable.
        grid = this._buildGrid();
        this._solvePairs(grid);
        for (const p of this.particles) this._collideBounds(p, options);
      }
      // Keep the count under the Chromebook-friendly particle budget.
      if (this.particles.length > this.maxParticles) this.particles.length = this.maxParticles;
      this.recount();
    }

    draw(ctx, worldToScreen, scale, filter = null) {
      for (const p of this.particles) {
        if (filter && p.kind !== filter) continue;
        const screen = worldToScreen(p.x, p.y);
        const radius = Math.max(1.25, p.radius * scale);
        if (screen.x < -radius || screen.y < -radius || screen.x > ctx.canvas.clientWidth + radius || screen.y > ctx.canvas.clientHeight + radius) continue;
        if (p.kind === "water") {
          ctx.fillStyle = "rgba(98,205,230,0.62)";
          ctx.beginPath(); ctx.arc(screen.x, screen.y, radius, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = "rgba(222,250,250,0.38)";
          ctx.beginPath(); ctx.arc(screen.x - radius * 0.25, screen.y - radius * 0.25, Math.max(1, radius * 0.28), 0, Math.PI * 2); ctx.fill();
        } else {
          ctx.fillStyle = p.color;
          ctx.beginPath(); ctx.arc(screen.x, screen.y, radius, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = p.kind === "sand" ? "rgba(255,238,188,0.35)" : "rgba(221,188,144,0.24)";
          ctx.beginPath(); ctx.arc(screen.x - radius * 0.22, screen.y - radius * 0.24, Math.max(1, radius * 0.28), 0, Math.PI * 2); ctx.fill();
        }
      }
    }
  }

  window.ParticleWorld = ParticleWorld;
})();