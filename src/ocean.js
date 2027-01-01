/* WORLD SANDBOX · Ocean simulation layer
   Lightweight 2D approximation designed for Planck.js and Canvas. */
(() => {
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

  class OceanSimulation {
    constructor() {
      this.time = 0;
      this.waveHeight = 0.18;
      this.waveSpeed = 1;
      this.seaLevel = 0;
      this.wind = 2;
      this.windDirection = 1;
      this.rain = 0;
      this.weather = "calm";
      this.wakes = [];
      this.tsunamis = [];
      this.bubbles = [];
      this.vortices = [];
      this.spray = [];
      this.silt = [];
      this.lightning = 0;
      this.lightningClock = 8;
      this.lastShipX = new WeakMap();
    }

    configure(options = {}) {
      if (Number.isFinite(options.waveHeight)) this.waveHeight = Math.max(0, Math.min(1.8, options.waveHeight));
      if (Number.isFinite(options.waveSpeed)) this.waveSpeed = Math.max(0.2, Math.min(2.5, options.waveSpeed));
      if (Number.isFinite(options.seaLevel)) this.seaLevel = Math.max(-1.2, Math.min(1.2, options.seaLevel));
      if (Number.isFinite(options.wind)) this.wind = Math.max(0, Math.min(30, options.wind));
      if (Number.isFinite(options.rain)) this.rain = Math.max(0, Math.min(1, options.rain));
      if (options.weather) this.weather = options.weather;
    }

    setWindDirection(direction) { this.windDirection = direction < 0 ? -1 : 1; }

    setWeather(weather) {
      this.weather = weather;
      if (weather === "calm") {
        this.configure({ waveHeight: 0.18, wind: 2, rain: 0 });
      } else if (weather === "breezy") {
        this.configure({ waveHeight: 0.42, wind: 8, rain: 0.04 });
      } else if (weather === "storm") {
        this.configure({ waveHeight: 1.05, wind: 22, rain: 0.72 });
      }
    }

    surfaceAt(x) {
      const t = this.time;
      const depth = Math.max(0.5, this.seaLevel + 8); // The ocean floor is at y = -8.
      const direction = this.windDirection;
      const waveNumberA = 0.18;
      const waveNumberB = 0.075;
      const waveNumberC = 0.31;
      // Linear gravity-wave dispersion for finite water depth: omega² = g k tanh(k h).
      const frequencyA = Math.sqrt(9.81 * waveNumberA * Math.tanh(waveNumberA * depth));
      const frequencyB = Math.sqrt(9.81 * waveNumberB * Math.tanh(waveNumberB * depth));
      const frequencyC = Math.sqrt(9.81 * waveNumberC * Math.tanh(waveNumberC * depth));
      let y = this.seaLevel + this.waveHeight * (
        0.62 * Math.sin(waveNumberA * x - direction * t * frequencyA * this.waveSpeed) +
        0.25 * Math.sin(waveNumberB * x - direction * t * frequencyB * this.waveSpeed + 0.8) +
        0.13 * Math.sin(waveNumberC * x - direction * t * frequencyC * this.waveSpeed + 1.7)
      );
      for (const wake of this.wakes) {
        const dx = x - wake.x - wake.direction * (wake.age * 2.4);
        const envelope = Math.exp(-(dx * dx) / (wake.width * wake.width)) * Math.max(0, 1 - wake.age / wake.life);
        y += Math.sin(dx * 3.1 - wake.age * 5.2) * wake.amplitude * envelope;
      }
      for (const tsunami of this.tsunamis) {
        const center = tsunami.originX + tsunami.direction * tsunami.speed * tsunami.age;
        const dx = x - center;
        const fade = Math.max(0, 1 - tsunami.age / tsunami.duration);
        const crest = Math.exp(-(dx * dx) / (2 * tsunami.width * tsunami.width));
        const troughDx = dx + tsunami.direction * tsunami.width * 1.45;
        const trough = Math.exp(-(troughDx * troughDx) / (2 * tsunami.width * tsunami.width * 1.25));
        y += tsunami.amplitude * fade * (crest - 0.24 * trough);
      }
      return y;
    }

    currentAt(x, y = 0) {
      // Wind-driven surface drift weakens exponentially with depth.
      const depth = Math.max(0, this.surfaceAt(x) - y);
      let current = this.windDirection * this.wind * 0.018 * Math.exp(-depth / 4.5);
      for (const tsunami of this.tsunamis) {
        const center = tsunami.originX + tsunami.direction * tsunami.speed * tsunami.age;
        const dx = x - center;
        const fade = Math.max(0, 1 - tsunami.age / tsunami.duration);
        const envelope = Math.exp(-(dx * dx) / (2 * tsunami.width * tsunami.width));
        const depthFactor = clamp(1 + (this.surfaceAt(x) - y) * 0.08, 0.8, 1.5);
        current += tsunami.direction * tsunami.amplitude * tsunami.speed /
          Math.max(1, tsunami.width) * envelope * fade * 0.22 * depthFactor;
      }
      return { x: clamp(current, -3.5, 3.5), y: 0 };
    }

    triggerTsunami(originX, amplitude = 2.2, direction = 1) {
      const event = {
        originX: Number.isFinite(originX) ? originX : 0,
        amplitude: Math.max(0.7, Math.min(3.8, amplitude)),
        direction: direction < 0 ? -1 : 1,
        speed: 4.6,
        width: 4.8,
        age: 0,
        duration: 32
      };
      this.tsunamis.push(event);
      if (this.tsunamis.length > 3) this.tsunamis.shift();
      return event;
    }

    addWave(x, strength = 1) {
      this.wakes.push({
        x, age: 0, life: 8,
        amplitude: Math.max(0.12, Math.min(1.25, strength)),
        width: 2.2 + strength * 2,
        direction: Math.random() < 0.5 ? -1 : 1
      });
      if (this.wakes.length > 50) this.wakes.shift();
    }

    addVortex(x, y, intensity = 14) {
      this.vortices.push({ x, y, age: 0, life: 9, radius: 5.5, intensity });
      if (this.vortices.length > 5) this.vortices.shift();
    }

    addSpray(x, y, direction = 1, amount = 5) {
      for (let i = 0; i < amount; i++) this.spray.push({
        x, y, vx: direction * (0.35 + Math.random() * 1.25),
        vy: 0.45 + Math.random() * 1.45, life: 0.45 + Math.random() * 0.55,
        size: 0.025 + Math.random() * 0.045
      });
    }

    addSilt(x, y, amount = 5) {
      for (let i = 0; i < amount; i++) this.silt.push({
        x: x + (Math.random() - 0.5) * 0.45, y: y + Math.random() * 0.25,
        vx: (Math.random() - 0.5) * 0.45, vy: 0.08 + Math.random() * 0.24,
        life: 1.2 + Math.random() * 1.6, size: 0.04 + Math.random() * 0.09
      });
    }

    addBubble(x, y, amount = 3) {
      for (let i = 0; i < amount; i++) {
        this.bubbles.push({
          x: x + (Math.random() - 0.5) * 0.28,
          y: y + (Math.random() - 0.5) * 0.25,
          radius: 0.025 + Math.random() * 0.055,
          velocity: 0.22 + Math.random() * 0.5,
          drift: (Math.random() - 0.5) * 0.14,
          life: 2.5 + Math.random() * 2
        });
      }
    }

    registerShip(entry) {
      if (!entry.compartments) {
        entry.compartments = [-1.5, -0.5, 0.5, 1.5].map((x, index) => ({
          index, x, water: 0, leak: 0, hole: false
        }));
      }
      if (!Number.isFinite(entry.lastWakeX)) entry.lastWakeX = entry.body.getPosition().x;
    }

    openLeak(entry, worldPoint) {
      if (!entry || entry.kind !== "ship") return false;
      this.registerShip(entry);
      const p = entry.body.getPosition();
      const a = entry.body.getAngle();
      const dx = worldPoint.x - p.x;
      const dy = worldPoint.y - p.y;
      const localX = dx * Math.cos(a) + dy * Math.sin(a);
      const compartment = entry.compartments.reduce((best, c) =>
        Math.abs(c.x - localX) < Math.abs(best.x - localX) ? c : best, entry.compartments[0]);
      compartment.leak = Math.min(1, compartment.leak + 0.55);
      compartment.hole = true;
      return true;
    }

    pump(entry, amount = 0.36) {
      if (!entry || entry.kind !== "ship") return 0;
      let removed = 0;
      for (const compartment of entry.compartments || []) {
        const before = compartment.water;
        compartment.water = Math.max(0, compartment.water - amount);
        removed += before - compartment.water;
      }
      return removed;
    }

    repair(entry) {
      if (!entry || entry.kind !== "ship") return false;
      for (const compartment of entry.compartments || []) {
        compartment.leak = 0;
        compartment.hole = false;
      }
      return true;
    }

    step(entries, dt) {
      this.time += dt;
      this.lightningClock -= dt;
      if (this.lightningClock <= 0 && this.weather === "storm") {
        this.lightning = 0.16;
        this.lightningClock = 5 + Math.random() * 10;
      }
      this.lightning = Math.max(0, this.lightning - dt);
      for (const wake of this.wakes) wake.age += dt;
      this.wakes = this.wakes.filter(w => w.age < w.life);
      for (const tsunami of this.tsunamis) tsunami.age += dt;
      this.tsunamis = this.tsunamis.filter(event => event.age < event.duration);
      for (const vortex of this.vortices) vortex.age += dt;
      this.vortices = this.vortices.filter(v => v.age < v.life);
      for (const particle of this.spray) { particle.x += particle.vx * dt; particle.y += particle.vy * dt; particle.vy -= 1.25 * dt; particle.life -= dt; }
      this.spray = this.spray.filter(p => p.life > 0);
      for (const particle of this.silt) { particle.x += particle.vx * dt; particle.y += particle.vy * dt; particle.life -= dt; }
      this.silt = this.silt.filter(p => p.life > 0);
      for (const bubble of this.bubbles) {
        bubble.y += bubble.velocity * dt;
        bubble.x += bubble.drift * dt;
        bubble.life -= dt;
      }
      this.bubbles = this.bubbles.filter(b => b.life > 0 && b.y < 5);
      for (const entry of entries) {
        if (entry.removed || entry.kind !== "ship") continue;
        this.registerShip(entry);
        const body = entry.body;
        const p = body.getPosition();
        const v = body.getLinearVelocity();
        const speed = Math.hypot(v.x, v.y);
        if (Math.abs(p.x - entry.lastWakeX) > 0.20 && Math.abs(v.x) > 1.1) {
          this.addWake(p.x, Math.min(0.3, Math.abs(v.x) * 0.018), Math.sign(v.x));
          entry.lastWakeX = p.x;
        }

        let wetSamples = 0;
        for (const vortex of this.vortices) {
          const dx = p.x - vortex.x;
          const dy = p.y - vortex.y;
          const distance = Math.hypot(dx, dy);
          if (distance < vortex.radius) {
            const falloff = 1 - distance / vortex.radius;
            const strength = vortex.intensity * falloff * (1 - vortex.age / vortex.life);
            const nx = dx / Math.max(0.2, distance);
            const ny = dy / Math.max(0.2, distance);
            body.applyForceToCenter({ x: -ny * strength * 0.72 + nx * strength * 0.12, y: nx * strength * 0.52 + ny * strength * 0.12 }, true);
            body.applyTorque(strength * 0.075, true);
          }
        }
        for (const localX of [-2.0, -0.72, 0.72, 2.0]) {
          const localY = -0.29;
          const wx = p.x + Math.cos(body.getAngle()) * localX - Math.sin(body.getAngle()) * localY;
          const wy = p.y + Math.sin(body.getAngle()) * localX + Math.cos(body.getAngle()) * localY;
          const surface = this.surfaceAt(wx);
          const depth = surface - wy;
          const submerged = Math.max(0, Math.min(1, depth / 0.62));
          if (submerged > 0) wetSamples++;
          if (submerged > 0) {
            const lift = 13.2 * submerged;
            const dragX = Math.max(-8, Math.min(8, -v.x * 1.15 * submerged));
            const dragY = Math.max(-7, Math.min(7, -v.y * 0.75 * submerged));
            const point = body.getWorldPoint({ x: localX, y: localY });
            body.applyForce({ x: dragX, y: lift + dragY }, point, true);
            const current = Math.sin(this.time * 0.18 + wx * 0.03) * 0.22 + this.currentAt(wx, wy).x;
            body.applyForce({ x: current * submerged, y: 0 }, point, true);
          }
        }

        entry.submergedTime = (entry.submergedTime || 0) + (wetSamples > 0 ? dt * wetSamples / 4 : 0);
        entry.rustFactor = Math.max(0, Math.min(1, entry.submergedTime / 180));
        entry.splashTimer = (entry.splashTimer || 0) - dt;
        if (speed > 2.1 && entry.splashTimer <= 0) {
          const bowX = p.x + Math.cos(body.getAngle()) * 2.15;
          const bowY = p.y + Math.sin(body.getAngle()) * 2.15 - 0.25;
          const surface = this.surfaceAt(bowX);
          if (Math.abs(surface - bowY) < 1.5) this.addSpray(bowX, surface, Math.sign(v.x || 1), 3);
          entry.splashTimer = 0.18;
        }
        if (p.y < -6.3 && speed > 1.2) {
          entry.siltTimer = (entry.siltTimer || 0) - dt;
          if (entry.siltTimer <= 0) { this.addSilt(p.x, -7.7, 4); entry.siltTimer = 0.35; }
        }
        const exposed = Math.max(0.15, 1 - wetSamples / 5);
        if (this.wind > 0) {
          const windForce = Math.min(7, this.wind * this.wind * 0.008) * exposed;
          body.applyForceToCenter({ x: this.windDirection * windForce, y: 0 }, true);
        }

        for (const compartment of entry.compartments) {
          const localX = compartment.x;
          const localY = -0.12;
          const point = body.getWorldPoint({ x: localX, y: localY });
          const depth = Math.max(0, this.surfaceAt(point.x) - point.y);
          if (compartment.leak > 0 && depth > 0) {
            const pressureFactor = Math.min(2.4, 0.55 + depth * 0.42);
            const previousWater = compartment.water;
            compartment.water = Math.min(1, compartment.water + compartment.leak * pressureFactor * dt * 0.13);
            if (compartment.water > previousWater && Math.random() < 0.055) this.addBubble(point.x, point.y, 1);
          }
          if (compartment.water > 0) {
            const waterWeight = compartment.water * 7.5;
            body.applyForce({ x: 0, y: -waterWeight }, point, true);
            if (compartment.water > 0.88 && Math.random() < 0.015) this.addBubble(point.x, point.y, 2);
          }
        }
      }
    }

    addWake(x, amplitude, direction) {
      this.wakes.push({
        x, age: 0, life: 5.5, amplitude: Math.max(0.06, amplitude),
        width: 1.7, direction: direction || 1
      });
      if (this.wakes.length > 70) this.wakes.shift();
    }

    draw(ctx, width, height, view, viewScale, worldToScreen, now) {
      const surfaceY = x => worldToScreen(view.x + (x - width / 2) / viewScale, this.surfaceAt(view.x + (x - width / 2) / viewScale)).y;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, surfaceY(0));
      for (let x = 0; x <= width + 8; x += 8) ctx.lineTo(x, surfaceY(x));
      ctx.lineTo(width, height);
      ctx.lineTo(0, height);
      ctx.closePath();
      const topY = surfaceY(width * 0.5);
      const water = ctx.createLinearGradient(0, topY, 0, height);
      water.addColorStop(0, "rgba(64,157,187,0.65)");
      water.addColorStop(0.28, "rgba(31,119,160,0.76)");
      water.addColorStop(1, "rgba(7,49,83,0.88)");
      ctx.fillStyle = water;
      ctx.fill();
      ctx.strokeStyle = "rgba(224,249,249,0.9)";
      ctx.lineWidth = 2;
      ctx.stroke();
      for (const tsunami of this.tsunamis) {
        const center = tsunami.originX + tsunami.direction * tsunami.speed * tsunami.age;
        const sx = width / 2 + (center - view.x) * viewScale;
        const sy = surfaceY(sx);
        const fade = Math.max(0, 1 - tsunami.age / tsunami.duration);
        if (sx > -80 && sx < width + 80 && fade > 0.02) {
          ctx.strokeStyle = "rgba(235,250,249," + (0.35 + fade * 0.45) + ")";
          ctx.lineWidth = 3 + fade * 3;
          ctx.beginPath(); ctx.ellipse(sx, sy, 42 * fade + 10, 5 * fade + 2, 0, 0, Math.PI * 2); ctx.stroke();
          ctx.strokeStyle = "rgba(230,246,246," + (0.12 + fade * 0.18) + ")";
          ctx.lineWidth = 7;
          ctx.beginPath(); ctx.ellipse(sx, sy + 3, 65 * fade + 18, 9 * fade + 3, 0, 0, Math.PI * 2); ctx.stroke();
        }
      }
      for (const wake of this.wakes) {
        const wx = wake.x + wake.direction * wake.age * 2.4;
        const sx = width / 2 + (wx - view.x) * viewScale;
        const sy = surfaceY(sx);
        const fade = Math.max(0, 1 - wake.age / wake.life);
        if (sx < -60 || sx > width + 60 || fade <= 0) continue;
        ctx.fillStyle = `rgba(232,249,245,${0.34 * fade})`;
        for (let i = 0; i < 4; i++) {
          const offset = (i - 1.5) * 10;
          ctx.beginPath();
          ctx.ellipse(sx + offset, sy + 3 + Math.sin(this.time * 2 + i) * 1.5, 5 + fade * 3, 1.4, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.save();
      ctx.beginPath();
      for (let x = 0; x <= width + 8; x += 8) {
        const y = surfaceY(x);
        if (x === 0) ctx.moveTo(x, y + 4); else ctx.lineTo(x, y + 4);
      }
      ctx.lineTo(width, height);
      ctx.lineTo(0, height);
      ctx.closePath();
      ctx.clip();
      for (let row = 0; row < 12; row++) {
        const depthY = 18 + row * 18;
        ctx.strokeStyle = `rgba(191,235,240,${0.15 - row * 0.008})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let x = 0; x <= width + 8; x += 8) {
          const worldX = view.x + (x - width / 2) / viewScale;
          const y = surfaceY(x) + depthY + Math.sin(worldX * 0.42 + this.time * 1.4 + row) * (1 + row * 0.05);
          if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      for (const particle of this.spray) {
        const screen = worldToScreen(particle.x, particle.y);
        ctx.fillStyle = `rgba(225,248,246,${Math.max(0, particle.life)})`;
        ctx.beginPath(); ctx.arc(screen.x, screen.y, Math.max(1, particle.size * viewScale), 0, Math.PI * 2); ctx.fill();
      }
      for (const particle of this.silt) {
        const screen = worldToScreen(particle.x, particle.y);
        ctx.fillStyle = `rgba(177,160,123,${Math.min(0.32, particle.life * 0.16)})`;
        ctx.beginPath(); ctx.arc(screen.x, screen.y, Math.max(1, particle.size * viewScale), 0, Math.PI * 2); ctx.fill();
      }
      for (const bubble of this.bubbles) {
        const screen = worldToScreen(bubble.x, bubble.y);
        if (screen.y < 0 || screen.y > height) continue;
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, Math.max(1, bubble.radius * viewScale), 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(209,244,246,0.48)";
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.restore();

      for (const vortex of this.vortices) {
        const centerX = width / 2 + (vortex.x - view.x) * viewScale;
        const centerY = worldToScreen(vortex.x, this.surfaceAt(vortex.x)).y;
        const fade = Math.max(0, 1 - vortex.age / vortex.life);
        ctx.strokeStyle = `rgba(235,249,246,${0.24 * fade})`;
        ctx.lineWidth = 2;
        for (let ring = 0; ring < 3; ring++) {
          ctx.beginPath();
          ctx.ellipse(centerX, centerY, (20 + ring * 13) * fade, (4 + ring * 2) * fade, 0, Math.PI * 0.1, Math.PI * 1.8);
          ctx.stroke();
        }
      }
      if (this.rain > 0.02) {
        const count = Math.floor(this.rain * 90);
        ctx.strokeStyle = `rgba(224,241,246,${0.16 + this.rain * 0.22})`;
        ctx.lineWidth = 1;
        for (let i = 0; i < count; i++) {
          const x = (i * 83 + now * (0.08 + this.wind * 0.012)) % (width + 20);
          const y = (i * 47 + now * (0.35 + this.wind * 0.025)) % (height + 20);
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 3 - this.wind * 0.08, y + 10 + this.rain * 7); ctx.stroke();
        }
      }
      if (this.lightning > 0) {
        ctx.fillStyle = `rgba(226,241,255,${this.lightning * 0.75})`;
        ctx.fillRect(0, 0, width, height);
      }
      if (this.weather !== "calm") {
        ctx.fillStyle = "rgba(32,55,71,0.10)";
        ctx.fillRect(0, 0, width, height * 0.22);
      }
      ctx.restore();
    }
  }

  window.OceanSimulation = OceanSimulation;
})();