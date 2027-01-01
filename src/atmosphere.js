/* WORLD SANDBOX · Lightweight atmospheric and aerodynamic field
   Air is a world-wide medium: density, wind, turbulence, drag and aircraft lift. */
(() => {
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const TAU = Math.PI * 2;

  class AtmosphereSimulation {
    constructor() {
      this.density = 1.225; // kg/m³, sea-level reference
      this.windSpeed = 2; // m/s
      this.windDirection = 1;
      this.time = 0;
      this.showFlow = false;
      this.forceScale = 0.1; // Compensates for the prototype's game-scale masses.
    }

    setWind(speed, direction = this.windDirection) {
      this.windSpeed = clamp(Number(speed) || 0, 0, 30);
      this.windDirection = direction < 0 ? -1 : 1;
    }

    airDensityAt(altitude = 0) {
      // Approximate tropospheric density decay; altitude is measured in world metres.
      const height = clamp(Number.isFinite(altitude) ? altitude : 0, 0, 12000);
      return this.density * Math.exp(-height / 8500);
    }

    windAt(x, y = 0) {
      // A power-law profile approximates the increase of mean wind with height.
      const height = Math.max(0, Number.isFinite(y) ? y : 0);
      const heightShear = clamp(0.92 * Math.pow((height + 10) / 10, 0.14), 0.82, 1.45);
      // Gust amplitude scales with the prevailing wind instead of staying constant in all weather.
      const gust = (
        Math.sin(this.time * 0.47 + x * 0.075) * 0.65 +
        Math.sin(this.time * 0.21 - x * 0.031) * 0.35
      ) * this.windSpeed * 0.08;
      return {
        x: (this.windSpeed + gust) * this.windDirection * heightShear,
        y: Math.sin(this.time * 0.35 + x * 0.06) * this.windSpeed * 0.012
      };
    }

    step(entries, dt) {
      this.time += dt;
      for (const entry of entries || []) {
        if (!entry || entry.removed || entry.softBody || !entry.body ||
            !entry.body.isDynamic || !entry.body.isDynamic()) continue;
        const body = entry.body;
        const position = body.getPosition();
        const velocity = body.getLinearVelocity();
        const air = this.windAt(position.x, position.y);
        const rx = air.x - velocity.x;
        const ry = air.y - velocity.y;
        const relativeSpeed = Math.hypot(rx, ry);
        if (relativeSpeed < 0.05) continue;

        const area = entry.kind === "plane"
          ? 1.65
          : clamp((entry.width || 0.8) * (entry.height || 0.8) * 0.24, 0.18, 5.5);
        const dragCoefficient = entry.kind === "plane" ? 0.035 :
          entry.kind === "npc" ? 0.92 : 1.05;
        const airDensity = this.airDensityAt(position.y);
        const dynamicPressure = 0.5 * airDensity * relativeSpeed * relativeSpeed;
        const drag = dynamicPressure * area * dragCoefficient * this.forceScale;
        body.applyForceToCenter({
          x: rx / relativeSpeed * drag,
          y: ry / relativeSpeed * drag
        }, true);

        if (entry.kind === "plane") {
          // Angle of attack is measured against the air-relative velocity, not ground speed.
          const relativeAirX = velocity.x - air.x;
          const relativeAirY = velocity.y - air.y;
          const flightSpeed = Math.hypot(relativeAirX, relativeAirY);
          if (flightSpeed > 1.4) {
            const flightAngle = Math.atan2(relativeAirY, relativeAirX);
            const bodyAngle = body.getAngle();
            let aoa = bodyAngle - flightAngle;
            while (aoa > Math.PI) aoa -= TAU;
            while (aoa < -Math.PI) aoa += TAU;

            // Linear lift below the critical angle, followed by a gradual stall.
            const stallAngle = 15 * Math.PI / 180;
            const deepStallAngle = 40 * Math.PI / 180;
            const absAoA = Math.abs(aoa);
            let liftCoefficient = clamp(0.12 + aoa * 4.0, -1.1, 1.1);
            if (absAoA > stallAngle) {
              const sign = aoa < 0 ? -1 : 1;
              const stallStart = Math.abs(clamp(0.12 + sign * stallAngle * 4.0, -1.1, 1.1));
              if (absAoA < deepStallAngle) {
                const progress = (absAoA - stallAngle) / (deepStallAngle - stallAngle);
                liftCoefficient = sign * (stallStart + (0.35 - stallStart) * progress);
              } else {
                const progress = clamp(
                  (absAoA - deepStallAngle) / (Math.PI / 2 - deepStallAngle), 0, 1
                );
                liftCoefficient = sign * 0.35 * Math.cos(progress * Math.PI / 2);
              }
            }

            const wingArea = 1.65;
            const lift = dynamicPressure * wingArea * liftCoefficient * this.forceScale;
            body.applyForceToCenter({
              x: -Math.sin(flightAngle) * lift,
              y: Math.cos(flightAngle) * lift
            }, true);

            // Induced drag rises with lift; separated flow adds drag near and beyond stall.
            const inducedCoefficient = 0.055 * liftCoefficient * liftCoefficient +
              0.12 * Math.sin(aoa) * Math.sin(aoa);
            const inducedDrag = dynamicPressure * wingArea * inducedCoefficient * this.forceScale;
            body.applyForceToCenter({
              x: -relativeAirX / flightSpeed * inducedDrag,
              y: -relativeAirY / flightSpeed * inducedDrag
            }, true);

            // A mild restoring pitch moment and aerodynamic damping help the aircraft settle.
            const angularVelocity = typeof body.getAngularVelocity === "function"
              ? body.getAngularVelocity()
              : 0;
            body.applyTorque(
              (-aoa * 0.1 - angularVelocity * 0.015) *
              dynamicPressure * this.forceScale,
              true
            );
          }
        }
      }
    }

    draw(ctx, width, height, view, worldToScreen, scale) {
      if (!this.showFlow) return;
      ctx.save();
      ctx.strokeStyle = "rgba(233,248,251,0.30)";
      ctx.fillStyle = "rgba(233,248,251,0.42)";
      ctx.lineWidth = 1;
      const count = Math.max(7, Math.min(17, Math.floor(width / 95)));
      for (let i = 0; i < count; i++) {
        const baseY = height * (0.16 + (i / Math.max(1, count - 1)) * 0.65);
        const phase = (this.time * (2.2 + i % 3 * 0.35) + i * 1.7) % 1;
        const direction = this.windDirection < 0 ? -1 : 1;
        const startX = direction > 0
          ? phase * (width + 90) - 45
          : width + 45 - phase * (width + 90);
        const endX = startX + direction * 38;
        ctx.beginPath();
        ctx.moveTo(startX, baseY);
        ctx.quadraticCurveTo(startX + direction * 18, baseY - 2, endX, baseY);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(endX, baseY);
        ctx.lineTo(endX - direction * 7, baseY - 3);
        ctx.lineTo(endX - direction * 7, baseY + 3);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
  }

  window.AtmosphereSimulation = AtmosphereSimulation;
})();