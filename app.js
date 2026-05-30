/* ============================================================
   Dr. Strange Portal — Main Application
   Hand tracking + circle-gesture detection + portal FX
   ============================================================ */

// ─── Configuration ─────────────────────────────────────────────
const CONFIG = {
  // Hand tracking
  maxHands: 2,
  modelComplexity: 1,
  minDetection: 0.6,
  minTracking: 0.6,

  // Circle gesture
  circleMinPoints: 22,
  circleWindowMs: 2500,
  circleMaxCV: 0.38,        // max coefficient-of-variation of radii
  circleMaxGapRad: 1.4,     // max angular gap (radians)
  circleMinRadius: 35,      // min radius in px
  circleCooldownFrames: 90,

  // Portal visuals
  portalLifespan: 600,      // frames (~10 s at 60 fps) — longer so 2 can overlap
  portalFadeIn: 30,
  portalFadeOut: 50,
  portalBaseRadius: 130,

  // Finger trail
  trailParticlesPerFrame: 3,
  trailParticleLife: 35,

  // Portal particles
  portalParticlesPerFrame: 6,
  portalParticleLife: 50,

  // Traveler (portal-to-portal)
  travelerSpawnInterval: 35,   // frames between spawns
  travelerSpeed: 0.009,        // base bezier t increment per frame
  travelerTrailRate: 2,        // trail particles per frame
};

// ─── Rune alphabet (Elder Futhark + Devanagari mix) ────────────
const RUNES = [
  'ᚠ','ᚢ','ᚦ','ᚨ','ᚱ','ᚲ','ᚷ','ᚹ','ᚺ','ᚾ',
  'ᛁ','ᛃ','ᛇ','ᛈ','ᛉ','ᛊ','ᛋ','ᛏ','ᛒ','ᛗ','ᛚ','ᛞ','ᛟ',
  'ॐ','अ','क','म','ज','र','स',
];

// ─── Utility helpers ───────────────────────────────────────────
const rand  = (lo, hi) => lo + Math.random() * (hi - lo);
const randI = (lo, hi) => Math.floor(rand(lo, hi + 1));
const lerp  = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ─── Particle ──────────────────────────────────────────────────
class Particle {
  constructor(x, y, opts = {}) {
    this.x = x;
    this.y = y;
    this.vx = opts.vx ?? rand(-0.6, 0.6);
    this.vy = opts.vy ?? rand(-1.2, 0.2);
    this.life = opts.life ?? CONFIG.trailParticleLife;
    this.maxLife = this.life;
    this.size = opts.size ?? rand(1.2, 3);
    this.hue = opts.hue ?? rand(20, 50);         // orange-gold range
    this.saturation = opts.saturation ?? 100;
    this.lightness = opts.lightness ?? rand(50, 70);
    this.gravity = opts.gravity ?? -0.02;         // slight upward drift
  }

  update() {
    this.x += this.vx;
    this.y += this.vy;
    this.vy += this.gravity;
    this.life--;
    this.vx *= 0.98;
    this.vy *= 0.98;
  }

  get alpha() {
    return clamp(this.life / this.maxLife, 0, 1);
  }

  get dead() {
    return this.life <= 0;
  }

  draw(ctx) {
    const a = this.alpha;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = `hsla(${this.hue}, ${this.saturation}%, ${this.lightness}%, ${a})`;
    ctx.shadowColor = `hsla(${this.hue}, 100%, 60%, ${a * 0.8})`;
    ctx.shadowBlur = this.size * 4;
    ctx.beginPath();
    ctx.arc(this.x, this.y, this.size * a, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

// ─── Portal ────────────────────────────────────────────────────
class Portal {
  constructor(cx, cy, gestureRadius) {
    this.cx = cx;
    this.cy = cy;
    this.baseRadius = Math.max(CONFIG.portalBaseRadius, gestureRadius * 1.1);
    this.age = 0;
    this.maxAge = CONFIG.portalLifespan;
    this.particles = [];
    this.dead = false;

    // Ring definitions (radius multiplier, width, speed, segments, rune count)
    this.rings = [
      { rm: 1.00, w: 4,   spd:  0.008, segs: 12, runes: this._pickRunes(12), angle: 0, hue: 25  },
      { rm: 0.82, w: 2.5, spd: -0.013, segs: 16, runes: this._pickRunes(16), angle: 0, hue: 38  },
      { rm: 0.65, w: 2,   spd:  0.019, segs: 20, runes: this._pickRunes(20), angle: 0, hue: 45  },
      { rm: 0.48, w: 1.5, spd: -0.025, segs: 10, runes: this._pickRunes(10), angle: 0, hue: 35  },
    ];
  }

  _pickRunes(n) {
    const out = [];
    for (let i = 0; i < n; i++) out.push(RUNES[randI(0, RUNES.length - 1)]);
    return out;
  }

  /** 0-1 scale factor for open/close animation */
  get scale() {
    if (this.age < CONFIG.portalFadeIn) {
      const t = this.age / CONFIG.portalFadeIn;
      // elastic ease-out
      return 1 - Math.pow(2, -10 * t) * Math.cos(t * Math.PI * 1.3);
    }
    const remaining = this.maxAge - this.age;
    if (remaining < CONFIG.portalFadeOut) {
      return clamp(remaining / CONFIG.portalFadeOut, 0, 1);
    }
    return 1;
  }

  update() {
    this.age++;
    if (this.age >= this.maxAge) { this.dead = true; return; }

    const s = this.scale;
    // Rotate rings
    for (const r of this.rings) r.angle += r.spd;

    // Spawn sparks along outer ring
    if (s > 0.3) {
      const count = Math.ceil(CONFIG.portalParticlesPerFrame * s);
      for (let i = 0; i < count; i++) {
        const a = rand(0, Math.PI * 2);
        const r = this.baseRadius * s * rand(0.9, 1.1);
        const px = this.cx + Math.cos(a) * r;
        const py = this.cy + Math.sin(a) * r;
        const speed = rand(0.8, 2.5);
        this.particles.push(new Particle(px, py, {
          vx: Math.cos(a) * speed + rand(-0.4, 0.4),
          vy: Math.sin(a) * speed + rand(-0.4, 0.4),
          life: randI(20, CONFIG.portalParticleLife),
          size: rand(1, 2.5),
          hue: rand(18, 50),
          gravity: 0,
        }));
      }
    }

    // Update particles
    for (const p of this.particles) p.update();
    this.particles = this.particles.filter(p => !p.dead);
  }

  draw(ctx) {
    const s = this.scale;
    if (s <= 0) return;

    ctx.save();
    ctx.translate(this.cx, this.cy);

    // ── Outer glow ──
    const glowR = this.baseRadius * s * 1.9;
    const glow = ctx.createRadialGradient(0, 0, this.baseRadius * s * 0.4, 0, 0, glowR);
    glow.addColorStop(0, `rgba(255,107,0,${0.13 * s})`);
    glow.addColorStop(0.5, `rgba(255,170,0,${0.06 * s})`);
    glow.addColorStop(1, 'rgba(255,107,0,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, glowR, 0, Math.PI * 2);
    ctx.fill();

    // ── Rings ──
    for (const ring of this.rings) {
      const rr = this.baseRadius * ring.rm * s;
      const segAngle = (Math.PI * 2) / ring.segs;
      const gap = segAngle * 0.18;

      ctx.save();
      ctx.rotate(ring.angle);

      // Arcs
      ctx.lineWidth = ring.w * s;
      ctx.strokeStyle = `hsla(${ring.hue},100%,58%,${0.85 * s})`;
      ctx.shadowColor = `hsla(${ring.hue},100%,55%,${0.7 * s})`;
      ctx.shadowBlur = 14 * s;

      for (let i = 0; i < ring.segs; i++) {
        const a0 = i * segAngle + gap * 0.5;
        const a1 = (i + 1) * segAngle - gap * 0.5;
        ctx.beginPath();
        ctx.arc(0, 0, rr, a0, a1);
        ctx.stroke();
      }

      // Runes
      const runeSize = Math.max(8, 13 * ring.rm * s);
      ctx.font = `${runeSize}px serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowBlur = 18 * s;

      for (let i = 0; i < ring.runes.length; i++) {
        const a = (i / ring.runes.length) * Math.PI * 2;
        const rx = Math.cos(a) * rr;
        const ry = Math.sin(a) * rr;
        // pulse glow
        const pulse = 0.5 + 0.5 * Math.sin(this.age * 0.05 + i);
        ctx.fillStyle = `hsla(${ring.hue},100%,65%,${(0.5 + 0.4 * pulse) * s})`;
        ctx.save();
        ctx.translate(rx, ry);
        ctx.rotate(a + Math.PI / 2);
        ctx.fillText(ring.runes[i], 0, 0);
        ctx.restore();
      }

      ctx.restore();
    }

    // ── Inner mandala lines ──
    const innerR = this.baseRadius * 0.42 * s;
    ctx.strokeStyle = `rgba(255,180,60,${0.18 * s})`;
    ctx.lineWidth = 1;
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + this.age * 0.004;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * innerR, Math.sin(a) * innerR);
      ctx.stroke();
    }

    // ── Inner dark void ──
    const voidR = this.baseRadius * 0.38 * s;
    const voidGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, voidR);
    voidGrad.addColorStop(0, `rgba(8,3,0,${0.65 * s})`);
    voidGrad.addColorStop(0.6, `rgba(20,8,0,${0.35 * s})`);
    voidGrad.addColorStop(1, 'rgba(40,18,0,0)');
    ctx.fillStyle = voidGrad;
    ctx.beginPath();
    ctx.arc(0, 0, voidR, 0, Math.PI * 2);
    ctx.fill();

    // ── Center bright core ──
    const coreGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, 8 * s);
    coreGrad.addColorStop(0, `rgba(255,230,180,${0.6 * s})`);
    coreGrad.addColorStop(1, 'rgba(255,180,80,0)');
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 8 * s, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // Particles are in world space
    for (const p of this.particles) p.draw(ctx);
  }
}

// ─── Traveler (mystical entity traveling between portals) ──────
class Traveler {
  constructor(fromPortal, toPortal) {
    this.from = { x: fromPortal.cx, y: fromPortal.cy, r: fromPortal.baseRadius };
    this.to   = { x: toPortal.cx,   y: toPortal.cy,   r: toPortal.baseRadius };

    // Quadratic bezier control-point — offset perpendicular to the line
    const mx = (this.from.x + this.to.x) / 2;
    const my = (this.from.y + this.to.y) / 2;
    const dx = this.to.x - this.from.x;
    const dy = this.to.y - this.from.y;
    const dist = Math.hypot(dx, dy) || 1;
    const perpX = -dy / dist;
    const perpY =  dx / dist;
    const offset = dist * rand(0.25, 0.55) * (Math.random() > 0.5 ? 1 : -1);
    this.cp = { x: mx + perpX * offset, y: my + perpY * offset };

    this.t = 0;                               // progress 0 → 1
    this.speed = CONFIG.travelerSpeed + rand(-0.003, 0.003);
    this.trail = [];                           // trailing sparks
    this.rune = RUNES[randI(0, RUNES.length - 1)];
    this.size = rand(10, 18);
    this.hue  = rand(20, 50);
    this.dead = false;
    this.arrived = false;
  }

  /** Current position on the bezier curve */
  get x() {
    const u = 1 - this.t;
    return u * u * this.from.x + 2 * u * this.t * this.cp.x + this.t * this.t * this.to.x;
  }
  get y() {
    const u = 1 - this.t;
    return u * u * this.from.y + 2 * u * this.t * this.cp.y + this.t * this.t * this.to.y;
  }

  update() {
    this.t += this.speed;
    if (this.t >= 1) {
      this.t = 1;
      this.arrived = true;
      // Keep alive a few frames so the trail can fade
      if (this.trail.length === 0) this.dead = true;
    }

    // Spawn trail sparks while still flying
    if (!this.arrived) {
      for (let i = 0; i < CONFIG.travelerTrailRate; i++) {
        this.trail.push(new Particle(this.x + rand(-2, 2), this.y + rand(-2, 2), {
          vx: rand(-0.4, 0.4),
          vy: rand(-0.4, 0.4),
          life: randI(18, 35),
          size: rand(1, 2.5),
          hue: this.hue + rand(-8, 8),
          lightness: rand(55, 80),
          gravity: 0,
        }));
      }
    }

    for (const p of this.trail) p.update();
    this.trail = this.trail.filter(p => !p.dead);
  }

  draw(ctx) {
    // Trail particles
    for (const p of this.trail) p.draw(ctx);

    if (this.arrived) return; // only trail remains

    const px = this.x;
    const py = this.y;
    const pulse = 0.7 + 0.3 * Math.sin(this.t * Math.PI * 10);

    ctx.save();

    // Outer glow halo
    const glowGrad = ctx.createRadialGradient(px, py, 0, px, py, this.size * 2.8);
    glowGrad.addColorStop(0, `hsla(${this.hue},100%,70%,${0.35 * pulse})`);
    glowGrad.addColorStop(0.5, `hsla(${this.hue},100%,55%,${0.12 * pulse})`);
    glowGrad.addColorStop(1, 'hsla(0,0%,0%,0)');
    ctx.fillStyle = glowGrad;
    ctx.beginPath();
    ctx.arc(px, py, this.size * 2.8, 0, Math.PI * 2);
    ctx.fill();

    // Core orb
    ctx.fillStyle = `hsla(${this.hue},100%,82%,${0.9 * pulse})`;
    ctx.shadowColor = `hsla(${this.hue},100%,60%,0.9)`;
    ctx.shadowBlur = 22;
    ctx.beginPath();
    ctx.arc(px, py, this.size * 0.38, 0, Math.PI * 2);
    ctx.fill();

    // Rotating rune inside
    const angle = this.t * Math.PI * 6;
    ctx.translate(px, py);
    ctx.rotate(angle);
    ctx.font = `${this.size}px serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = `hsla(${this.hue},100%,92%,${0.85 * pulse})`;
    ctx.shadowBlur = 28;
    ctx.fillText(this.rune, 0, 0);

    ctx.restore();
  }
}

// ─── Circle Gesture Detector ───────────────────────────────────
class CircleDetector {
  constructor() {
    this.points = [];                  // {x, y, t}
    this.cooldown = 0;
  }

  addPoint(x, y) {
    this.points.push({ x, y, t: performance.now() });
    if (this.points.length > 120) this.points.shift();
  }

  tick() {
    if (this.cooldown > 0) this.cooldown--;
  }

  /** Returns {x, y, radius} if a circle was just drawn, else null */
  detect() {
    if (this.cooldown > 0) return null;

    const now = performance.now();
    const recent = this.points.filter(p => now - p.t < CONFIG.circleWindowMs);
    if (recent.length < CONFIG.circleMinPoints) return null;

    // Centroid
    let sx = 0, sy = 0;
    for (const p of recent) { sx += p.x; sy += p.y; }
    const cx = sx / recent.length;
    const cy = sy / recent.length;

    // Radii statistics
    const radii = recent.map(p => Math.hypot(p.x - cx, p.y - cy));
    const avgR = radii.reduce((a, b) => a + b, 0) / radii.length;
    if (avgR < CONFIG.circleMinRadius) return null;

    const variance = radii.reduce((a, r) => a + (r - avgR) ** 2, 0) / radii.length;
    const cv = Math.sqrt(variance) / avgR;
    if (cv > CONFIG.circleMaxCV) return null;

    // Angular coverage — make sure we swept most of the circle
    const angles = recent.map(p => Math.atan2(p.y - cy, p.x - cx));
    angles.sort((a, b) => a - b);
    let maxGap = 0;
    for (let i = 1; i < angles.length; i++) {
      maxGap = Math.max(maxGap, angles[i] - angles[i - 1]);
    }
    const wrapGap = (Math.PI * 2) - (angles[angles.length - 1] - angles[0]);
    maxGap = Math.max(maxGap, wrapGap);
    if (maxGap > CONFIG.circleMaxGapRad) return null;

    // Success!
    this.cooldown = CONFIG.circleCooldownFrames;
    this.points = [];
    return { x: cx, y: cy, radius: avgR };
  }
}

// ─── Main Application ──────────────────────────────────────────
class App {
  constructor() {
    this.video   = document.getElementById('camera');
    this.canvas  = document.getElementById('scene');
    this.ctx     = this.canvas.getContext('2d');

    this.loadingScreen  = document.getElementById('loading-screen');
    this.loadingStatus  = document.getElementById('loading-status');
    this.loadingBar     = document.getElementById('loading-progress');
    this.appEl          = document.getElementById('app');
    this.hudCard        = document.getElementById('hud-card');
    this.portalCountEl  = document.getElementById('portal-count');

    this.hands = null;
    this.handResults = null;
    this.circleDetector = new CircleDetector();
    this.trailParticles = [];
    this.portals = [];
    this.travelers = [];           // mystical objects flying between portals
    this.travelerTimer = 0;        // spawn cooldown counter
    this.totalPortals = 0;
    this.handDetectedFrames = 0;
    this.running = false;
  }

  // ── Initialisation ──────────────────────────────────────────
  async init() {
    try {
      this._setProgress(10, 'Requesting camera access…');
      await this._setupCamera();

      this._setProgress(30, 'Loading hand-tracking model…');
      await this._setupHands();

      this._setProgress(90, 'Preparing the Sanctum…');
      await this._delay(500);

      this._setProgress(100, 'Ready');
      await this._delay(400);

      // Show app
      this.loadingScreen.classList.add('fade-out');
      this.appEl.classList.remove('hidden');

      this._resize();
      window.addEventListener('resize', () => this._resize());

      this.running = true;
      this._loop();
    } catch (err) {
      this._showError(err.message);
    }
  }

  // ── Camera ──────────────────────────────────────────────────
  async _setupCamera() {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    this.video.srcObject = stream;
    await new Promise(resolve => {
      this.video.onloadedmetadata = () => { this.video.play(); resolve(); };
    });
  }

  // ── MediaPipe Hands ─────────────────────────────────────────
  async _setupHands() {
    return new Promise((resolve, reject) => {
      try {
        /* global Hands */
        const hands = new Hands({
          locateFile: file => `https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/${file}`,
        });

        hands.setOptions({
          maxNumHands: CONFIG.maxHands,
          modelComplexity: CONFIG.modelComplexity,
          minDetectionConfidence: CONFIG.minDetection,
          minTrackingConfidence: CONFIG.minTracking,
        });

        hands.onResults(results => { this.handResults = results; });

        // Warm up with one frame
        hands.initialize().then(() => {
          this.hands = hands;
          this._setProgress(70, 'Model loaded');
          resolve();
        }).catch(reject);
      } catch (e) {
        reject(e);
      }
    });
  }

  // ── Resize ──────────────────────────────────────────────────
  _resize() {
    this.canvas.width  = window.innerWidth;
    this.canvas.height = window.innerHeight;
  }

  // ── Main loop ───────────────────────────────────────────────
  async _loop() {
    if (!this.running) return;

    // Send current video frame to MediaPipe
    if (this.hands && this.video.readyState >= 2) {
      await this.hands.send({ image: this.video });
    }

    this._update();
    this._render();

    requestAnimationFrame(() => this._loop());
  }

  // ── Update logic ────────────────────────────────────────────
  _update() {
    const W = this.canvas.width;
    const H = this.canvas.height;

    this.circleDetector.tick();

    // Process hand landmarks
    if (this.handResults && this.handResults.multiHandLandmarks) {
      const hands = this.handResults.multiHandLandmarks;

      if (hands.length > 0) {
        this.handDetectedFrames++;
        const lm = hands[0]; // first hand
        // Index fingertip = landmark 8 (mirrored x)
        const tip = lm[8];
        const tx = (1 - tip.x) * W;
        const ty = tip.y * H;

        // Add to circle detector
        this.circleDetector.addPoint(tx, ty);

        // Spawn finger-trail sparks
        for (let i = 0; i < CONFIG.trailParticlesPerFrame; i++) {
          this.trailParticles.push(new Particle(tx + rand(-3, 3), ty + rand(-3, 3), {
            vx: rand(-0.8, 0.8),
            vy: rand(-1.4, 0.3),
            life: randI(20, CONFIG.trailParticleLife),
            size: rand(1, 2.5),
            hue: rand(25, 50),
            lightness: rand(55, 75),
          }));
        }

        // Dim HUD after a while
        if (this.handDetectedFrames > 120 && this.totalPortals > 0) {
          this.hudCard.classList.add('dimmed');
        }
      } else {
        this.handDetectedFrames = 0;
      }
    }

    // Circle detection
    const circle = this.circleDetector.detect();
    if (circle) {
      this.portals.push(new Portal(circle.x, circle.y, circle.radius));
      this.totalPortals++;
      this.portalCountEl.textContent = this.totalPortals;

      // Burst of sparks at creation
      for (let i = 0; i < 60; i++) {
        const a = rand(0, Math.PI * 2);
        const d = circle.radius * rand(0.8, 1.2);
        this.trailParticles.push(new Particle(
          circle.x + Math.cos(a) * d,
          circle.y + Math.sin(a) * d,
          {
            vx: Math.cos(a) * rand(2, 5),
            vy: Math.sin(a) * rand(2, 5),
            life: randI(30, 60),
            size: rand(1.5, 3.5),
            hue: rand(15, 50),
            gravity: 0,
          }
        ));
      }
    }

    // Update portals
    for (const p of this.portals) p.update();
    this.portals = this.portals.filter(p => !p.dead);

    // ── Travelers between portals ─────────────────────────────
    // Spawn travelers when 2+ fully-open portals exist
    const activePortals = this.portals.filter(p => p.scale > 0.8);
    if (activePortals.length >= 2) {
      this.travelerTimer++;
      if (this.travelerTimer >= CONFIG.travelerSpawnInterval) {
        this.travelerTimer = 0;
        // Pick two distinct portals
        const iA = randI(0, activePortals.length - 1);
        let iB = randI(0, activePortals.length - 2);
        if (iB >= iA) iB++;
        const pA = activePortals[iA];
        const pB = activePortals[iB];
        this.travelers.push(new Traveler(pA, pB));
      }
    } else {
      this.travelerTimer = 0;
    }

    // Update travelers & handle arrival bursts
    for (const tv of this.travelers) {
      const wasFlying = !tv.arrived;
      tv.update();
      // Burst sparks on arrival
      if (wasFlying && tv.arrived) {
        for (let i = 0; i < 30; i++) {
          const a = rand(0, Math.PI * 2);
          const sp = rand(1.5, 4);
          this.trailParticles.push(new Particle(tv.to.x + rand(-4, 4), tv.to.y + rand(-4, 4), {
            vx: Math.cos(a) * sp,
            vy: Math.sin(a) * sp,
            life: randI(20, 45),
            size: rand(1, 3),
            hue: tv.hue,
            gravity: 0,
          }));
        }
      }
    }
    this.travelers = this.travelers.filter(tv => !tv.dead);

    // Update trail particles
    for (const p of this.trailParticles) p.update();
    this.trailParticles = this.trailParticles.filter(p => !p.dead);
  }

  // ── Render ──────────────────────────────────────────────────
  _render() {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;

    ctx.clearRect(0, 0, W, H);

    // ── Draw mirrored video ───
    ctx.save();
    ctx.translate(W, 0);
    ctx.scale(-1, 1);

    // Compute cover-fit dimensions
    const vw = this.video.videoWidth  || W;
    const vh = this.video.videoHeight || H;
    const videoAspect = vw / vh;
    const canvasAspect = W / H;
    let dw, dh, dx, dy;
    if (canvasAspect > videoAspect) {
      dw = W; dh = W / videoAspect;
      dx = 0; dy = (H - dh) / 2;
    } else {
      dh = H; dw = H * videoAspect;
      dy = 0; dx = (W - dw) / 2;
    }
    ctx.drawImage(this.video, dx, dy, dw, dh);
    ctx.restore();

    // Slight vignette overlay for cinematic feel
    const vignette = ctx.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, H * 0.9);
    vignette.addColorStop(0, 'rgba(0,0,0,0)');
    vignette.addColorStop(1, 'rgba(0,0,0,0.45)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, W, H);

    // ── Draw portals (behind hand particles) ──
    for (const portal of this.portals) portal.draw(ctx);

    // ── Draw travelers flying between portals ──
    for (const tv of this.travelers) tv.draw(ctx);

    // ── Draw finger trail particles ──
    for (const p of this.trailParticles) p.draw(ctx);

    // ── Draw hand skeleton (subtle) ──
    if (this.handResults && this.handResults.multiHandLandmarks) {
      for (const hand of this.handResults.multiHandLandmarks) {
        this._drawHandSkeleton(ctx, hand, W, H);
      }
    }
  }

  _drawHandSkeleton(ctx, landmarks, W, H) {
    const connections = [
      [0,1],[1,2],[2,3],[3,4],       // thumb
      [0,5],[5,6],[6,7],[7,8],       // index
      [0,9],[9,10],[10,11],[11,12],   // middle  (fixed: 0→9)
      [0,13],[13,14],[14,15],[15,16], // ring    (fixed: 0→13)
      [0,17],[17,18],[18,19],[19,20], // pinky
      [5,9],[9,13],[13,17],          // palm cross
    ];

    ctx.save();
    ctx.strokeStyle = 'rgba(255,180,80,0.15)';
    ctx.lineWidth = 1.5;

    for (const [a, b] of connections) {
      const ax = (1 - landmarks[a].x) * W;
      const ay = landmarks[a].y * H;
      const bx = (1 - landmarks[b].x) * W;
      const by = landmarks[b].y * H;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
    }

    // Fingertips glow
    const tips = [4, 8, 12, 16, 20];
    for (const i of tips) {
      const x = (1 - landmarks[i].x) * W;
      const y = landmarks[i].y * H;
      ctx.fillStyle = 'rgba(255,200,80,0.35)';
      ctx.shadowColor = '#ff8800';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // ── Helpers ─────────────────────────────────────────────────
  _setProgress(pct, text) {
    this.loadingBar.style.width = pct + '%';
    if (text) this.loadingStatus.textContent = text;
  }

  _delay(ms) {
    return new Promise(r => setTimeout(r, ms));
  }

  _showError(msg) {
    const el = document.createElement('div');
    el.id = 'error-overlay';
    el.innerHTML = `
      <div class="error-content">
        <h2>⚠ Could not start</h2>
        <p>${msg}</p>
        <p style="margin-top:14px;color:#665;">Make sure you're on <strong>localhost</strong> or <strong>HTTPS</strong>,
        and allow camera permissions.</p>
      </div>`;
    document.body.appendChild(el);
  }
}

// ── Launch ─────────────────────────────────────────────────────
const app = new App();
app.init();
