// =========================================================================
// MythosOS Game Engine v3.0.0 — Standalone JavaScript Module
// Designed for MythosOS + Claude Integration & 60-120Hz+ Displays
// =========================================================================
(() => {
  'use strict';

  const keys = Object.create(null);
  const justPressed = Object.create(null);
  const justReleased = Object.create(null);
  const eventMap = new Map();
  const gameRegistry = new Map();
  const errorListeners = new Set();
  const activeInstances = new Set();

  let globalPaused = false;
  let globalTimeScale = 1.0;
  let instanceSeq = 0;
  let perfStats = {
    fps: 60,
    avgDtMs: 16.67,
    activeInstances: 0,
    bakedSprites: 0,
    lastFrameTime: 0
  };

  if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.roundRect) {
    CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r = 0) {
      const radius = Math.min(Number(r) || 0, Math.abs(w) / 2, Math.abs(h) / 2);
      this.beginPath();
      this.moveTo(x + radius, y);
      this.arcTo(x + w, y, x + w, y + h, radius);
      this.arcTo(x + w, y + h, x, y + h, radius);
      this.arcTo(x, y + h, x, y, radius);
      this.arcTo(x, y, x + w, y, radius);
      this.closePath();
      return this;
    };
  }

  function isTypingTarget(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }

  function emit(eventName, payload) {
    const handlers = eventMap.get(eventName);
    if (!handlers) return;
    handlers.forEach((fn) => {
      try { fn(payload); } catch (_) {}
    });
  }

  function reportError(code, message, meta = {}) {
    const errPayload = {
      version: '3.0.0',
      timestamp: Date.now(),
      instanceId: meta.instanceId || null,
      gameId: meta.gameId || null,
      code,
      message
    };
    errorListeners.forEach((fn) => { try { fn(errPayload); } catch (_) {} });
    emit('error', errPayload);
    return errPayload;
  }

  function clearEdgeInputBuffers() {
    Object.keys(justPressed).forEach((k) => { delete justPressed[k]; });
    Object.keys(justReleased).forEach((k) => { delete justReleased[k]; });
  }

  function flushAllKeys() {
    Object.keys(keys).forEach((k) => { delete keys[k]; });
    clearEdgeInputBuffers();
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', (e) => {
      if (isTypingTarget(document.activeElement) || isTypingTarget(e.target)) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (!keys[e.code]) justPressed[e.code] = true;
      keys[e.code] = true;
      if (activeInstances.size > 0 && ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }
    }, { passive: false });

    window.addEventListener('keyup', (e) => {
      keys[e.code] = false;
      justReleased[e.code] = true;
    });

    window.addEventListener('blur', flushAllKeys);
  }

  // Edge-triggered helpers (safe for Claude or game modules to check single taps)
  function wasPressed(code) { return Boolean(justPressed[code]); }
  function wasReleased(code) { return Boolean(justReleased[code]); }

  // Canvas-space pointer helper with clean teardown
  function attachPointer(canvas) {
    const ptr = {
      x: (canvas && canvas.width ? canvas.width : 520) / 2,
      y: (canvas && canvas.height ? canvas.height : 310) / 2,
      down: false,
      justDown: false,
      justUp: false,
      active: false
    };
    const mapCoords = (e) => {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      ptr.x = ((e.clientX - rect.left) / rect.width) * canvas.width;
      ptr.y = ((e.clientY - rect.top) / rect.height) * canvas.height;
      ptr.active = true;
    };
    const onMove = (e) => mapCoords(e);
    const onDown = (e) => { mapCoords(e); if (!ptr.down) ptr.justDown = true; ptr.down = true; };
    const onUp = () => { if (ptr.down) ptr.justUp = true; ptr.down = false; };
    const onLeave = () => { if (ptr.down) ptr.justUp = true; ptr.down = false; };

    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerdown', onDown);
    window.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointerleave', onLeave);

    ptr.clearEdges = () => { ptr.justDown = false; ptr.justUp = false; };
    ptr.detach = () => {
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
    };
    return ptr;
  }

  // Lightweight procedural Web Audio synthesizer (respects mute/volume state cleanly)
  const audio = {
    enabled: true,
    volume: 0.25,
    ctx: null,
    _ensureCtx() {
      if (!this.enabled || typeof window === 'undefined') return null;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!this.ctx) {
        try { this.ctx = new AudioCtx(); } catch (_) { return null; }
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    },
    playTone(freq = 440, duration = 0.08, type = 'triangle', gainScale = 1) {
      const c = this._ensureCtx();
      if (!c) return;
      try {
        const now = c.currentTime;
        const osc = c.createOscillator();
        const gain = c.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now);
        const peak = Math.max(0.001, Math.min(0.35, this.volume * gainScale * 0.25));
        gain.gain.setValueAtTime(peak, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
        osc.connect(gain);
        gain.connect(c.destination);
        osc.start(now);
        osc.stop(now + duration + 0.01);
      } catch (_) {}
    }
  };

  // Procedural 2D Canvas Sprite Models
  const Sprites = {
    drawAthlete(ctx, x, y, angle, sport, teamColor = '#22d3ee', swingProgress = 0) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);

      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.beginPath();
      ctx.ellipse(2, 4, 15, 11, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = teamColor;
      ctx.beginPath();
      ctx.roundRect(-10, -14, 20, 28, 7);
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#0f172a';
      ctx.stroke();

      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillRect(-3, -13, 6, 26);

      if (sport === 'HOCKEY') {
        ctx.save();
        ctx.rotate(-0.4 + swingProgress * 1.1);
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(6, 8);
        ctx.lineTo(22, 14);
        ctx.lineTo(26, 9);
        ctx.stroke();
        ctx.restore();
      } else if (sport === 'BASEBALL') {
        ctx.save();
        ctx.rotate(-0.8 + swingProgress * 2.2);
        ctx.fillStyle = '#d97706';
        ctx.beginPath();
        ctx.roundRect(6, -3, 22, 5, 2);
        ctx.fill();
        ctx.restore();
      }

      ctx.fillStyle = sport === 'FOOTBALL' || sport === 'HOCKEY' ? '#f8fafc' : '#fde68a';
      ctx.beginPath();
      ctx.arc(0, 0, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.fillRect(4, -4, 4, 8);

      ctx.restore();
    },

    drawBall(ctx, x, y, radius, sport, spin = 0) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(spin);

      if (sport === 'HOCKEY') {
        ctx.fillStyle = '#1e293b';
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (sport === 'BASKETBALL') {
        ctx.fillStyle = '#f97316';
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#431407';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-radius, 0); ctx.lineTo(radius, 0);
        ctx.moveTo(0, -radius); ctx.lineTo(0, radius);
        ctx.stroke();
      } else if (sport === 'FOOTBALL') {
        ctx.fillStyle = '#92400e';
        ctx.beginPath();
        ctx.ellipse(0, 0, radius * 1.3, radius * 0.8, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(-4, 0); ctx.lineTo(4, 0);
        ctx.moveTo(-2, -3); ctx.lineTo(-2, 3);
        ctx.moveTo(2, -3); ctx.lineTo(2, 3);
        ctx.stroke();
      } else if (sport === 'BASEBALL') {
        ctx.fillStyle = '#f8fafc';
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(-radius * 0.6, 0, radius * 0.7, -0.8, 0.8);
        ctx.stroke();
      } else {
        ctx.fillStyle = '#f8fafc';
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(0, 0, radius * 0.42, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    },

    drawStuntDummy(ctx, x, y, angle, angularVel = 0) {
      const flail = Math.sin(performance.now() * 0.025) * Math.min(1.2, Math.abs(angularVel) * 4);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);

      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-4, -4);
      ctx.lineTo(-14, -12 + flail * 8);
      ctx.moveTo(4, -4);
      ctx.lineTo(14, -12 - flail * 8);
      ctx.stroke();

      ctx.strokeStyle = '#38bdf8';
      ctx.beginPath();
      ctx.moveTo(-3, 8);
      ctx.lineTo(-10, 20 - flail * 6);
      ctx.moveTo(3, 8);
      ctx.lineTo(10, 20 + flail * 6);
      ctx.stroke();

      ctx.fillStyle = '#6366f1';
      ctx.beginPath();
      ctx.roundRect(-7, -7, 14, 16, 4);
      ctx.fill();

      ctx.fillStyle = '#fde68a';
      ctx.beginPath();
      ctx.arc(0, -14, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(-7, -17, 14, 3);

      ctx.restore();
    }
  };

  const spriteCache = new Map();

  function createPool(factory, capacity = 160) {
    const items = Array.from({ length: capacity }, () => {
      const obj = factory();
      obj.active = false;
      return obj;
    });
    let cursor = 0;
    return {
      items,
      capacity,
      spawn(initFn) {
        for (let i = 0; i < capacity; i++) {
          const idx = (cursor + i) % capacity;
          if (!items[idx].active) {
            cursor = (idx + 1) % capacity;
            items[idx].active = true;
            if (initFn) initFn(items[idx]);
            return items[idx];
          }
        }
        return null;
      },
      clear() {
        for (let i = 0; i < capacity; i++) items[i].active = false;
      }
    };
  }

  function bakeSprite(key, w, h, drawFn) {
    if (spriteCache.has(key)) return spriteCache.get(key);
    if (typeof document === 'undefined') return null;
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const octx = off.getContext('2d');
    if (octx) drawFn(octx, w, h);
    spriteCache.set(key, off);
    perfStats.bakedSprites = spriteCache.size;
    return off;
  }

  const fx = {
    shake: 0,
    hitstop: 0,
    addShake(amount) { this.shake = Math.min(20, this.shake + amount); },
    addHitstop(seconds) { this.hitstop = Math.max(this.hitstop, Math.min(0.09, seconds)); },
    stepShake(dt) {
      this.shake = Math.max(0, this.shake - 54 * dt);
      if (this.hitstop > 0) this.hitstop = Math.max(0, this.hitstop - dt);
    },
    beginCamera(ctx) {
      ctx.save();
      if (this.shake > 0.1) {
        ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
      }
    },
    endCamera(ctx) { ctx.restore(); },
    additive(ctx, drawFn) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      drawFn(ctx);
      ctx.restore();
    }
  };

  function getBakedSpartan(color = '#22d3ee', visor = '#f59e0b') {
    return bakeSprite(`spartan_${color}_${visor}`, 44, 44, (octx, w, h) => {
      octx.translate(w / 2, h / 2);
      octx.fillStyle = 'rgba(0,0,0,0.35)';
      octx.beginPath();
      octx.ellipse(2, 4, 15, 12, 0, 0, Math.PI * 2);
      octx.fill();

      octx.fillStyle = '#1e293b';
      octx.beginPath();
      octx.roundRect(-13, -8, 6, 16, 2);
      octx.fill();

      octx.fillStyle = color;
      octx.beginPath();
      octx.roundRect(-10, -13, 20, 26, 7);
      octx.fill();
      octx.lineWidth = 2;
      octx.strokeStyle = '#0f172a';
      octx.stroke();

      octx.fillStyle = '#334155';
      octx.beginPath();
      octx.roundRect(6, 4, 14, 4, 2);
      octx.fill();

      octx.fillStyle = '#e2e8f0';
      octx.beginPath();
      octx.arc(1, 0, 7.5, 0, Math.PI * 2);
      octx.fill();
      octx.stroke();

      octx.fillStyle = visor;
      octx.fillRect(4, -3.5, 5, 7);
    });
  }

  function getBakedBolt(color = '#38bdf8') {
    return bakeSprite('bolt_' + color, 26, 10, (octx, w, h) => {
      const grad = octx.createLinearGradient(0, h / 2, w, h / 2);
      grad.addColorStop(0, 'rgba(56, 189, 248, 0)');
      grad.addColorStop(1, color);
      octx.fillStyle = grad;
      octx.beginPath();
      octx.roundRect(2, 2, w - 4, h - 4, 4);
      octx.fill();
    });
  }

  function getBakedWarthog() {
    return bakeSprite('warthog_m12_v3', 68, 46, (octx, w, h) => {
      octx.translate(w / 2, h / 2);
      octx.fillStyle = 'rgba(0,0,0,0.4)';
      octx.beginPath();
      octx.ellipse(2, 4, 29, 17, 0, 0, Math.PI * 2);
      octx.fill();

      octx.fillStyle = '#0f172a';
      [[-18, -16], [16, -16], [-18, 16], [16, 16]].forEach(([tx, ty]) => {
        octx.beginPath();
        octx.roundRect(tx - 7, ty - 4, 14, 8, 3);
        octx.fill();
      });

      octx.fillStyle = '#3f6212';
      octx.strokeStyle = '#0f172a';
      octx.lineWidth = 2;
      octx.beginPath();
      octx.moveTo(-26, -12);
      octx.lineTo(14, -13);
      octx.lineTo(28, -7);
      octx.lineTo(28, 7);
      octx.lineTo(14, 13);
      octx.lineTo(-26, 12);
      octx.closePath();
      octx.fill();
      octx.stroke();

      octx.fillStyle = '#38bdf8';
      octx.fillRect(4, -7, 6, 14);
      octx.strokeStyle = '#cbd5e1';
      octx.lineWidth = 1.8;
      octx.strokeRect(-18, -9, 20, 18);
    });
  }

  function getBakedSkiff(color = '#a855f7') {
    return bakeSprite('skiff_v3_' + color, 46, 46, (octx, w, h) => {
      octx.translate(w / 2, h / 2);
      octx.fillStyle = color;
      octx.strokeStyle = '#0f172a';
      octx.lineWidth = 2;
      octx.beginPath();
      octx.moveTo(18, 0);
      octx.quadraticCurveTo(4, -18, -16, -12);
      octx.lineTo(-10, 0);
      octx.lineTo(-16, 12);
      octx.quadraticCurveTo(4, 18, 18, 0);
      octx.closePath();
      octx.fill();
      octx.stroke();
      octx.fillStyle = '#22d3ee';
      octx.beginPath();
      octx.arc(-2, 0, 5, 0, Math.PI * 2);
      octx.fill();
    });
  }

  function getBakedCrate(tier = 'RARE') {
    const palette = { COMMON: '#94a3b8', RARE: '#38bdf8', LEGENDARY: '#facc15' };
    const col = palette[tier] || '#38bdf8';
    return bakeSprite('crate_v3_' + tier, 30, 30, (octx, w, h) => {
      octx.fillStyle = '#1e293b';
      octx.strokeStyle = col;
      octx.lineWidth = 2.5;
      octx.beginPath();
      octx.roundRect(4, 4, w - 8, h - 8, 5);
      octx.fill();
      octx.stroke();
      octx.fillStyle = col;
      octx.fillRect(6, h / 2 - 2, w - 12, 4);
      octx.fillRect(w / 2 - 2, 6, 4, h - 12);
    });
  }

  const Engine = {
    version: '3.0.0',
    keys,
    justPressed,
    justReleased,
    wasPressed,
    wasReleased,
    sprites: Sprites,
    audio,
    createPool,
    bakeSprite,
    attachPointer,
    fx,

    listGames() { return Array.from(gameRegistry.keys()); },
    getStats() {
      return {
        version: '3.0.0',
        globalPaused,
        globalTimeScale,
        activeInstances: activeInstances.size,
        registeredGames: gameRegistry.size,
        bakedSprites: spriteCache.size,
        fps: Math.round(perfStats.fps),
        avgDtMs: Number(perfStats.avgDtMs.toFixed(2))
      };
    },
    setTimeScale(scale) {
      if (typeof scale === 'number' && Number.isFinite(scale) && scale >= 0.1 && scale <= 3.0) {
        globalTimeScale = scale;
        emit('timescale', { scale: globalTimeScale });
      }
    },
    getTimeScale() { return globalTimeScale; },

    on(event, callback) {
      if (!eventMap.has(event)) eventMap.set(event, new Set());
      eventMap.get(event).add(callback);
    },
    off(event, callback) { eventMap.get(event)?.delete(callback); },
    onError(callback) {
      errorListeners.add(callback);
      return () => errorListeners.delete(callback);
    },
    setPaused(paused) {
      const next = Boolean(paused);
      if (next === globalPaused) return;
      globalPaused = next;
      activeInstances.forEach((inst) => inst.syncPause('global'));
    },
    isPaused() { return globalPaused; },
    registerGame(id, def) {
      gameRegistry.set(id, def);
      emit('game:registered', { gameId: id, version: '3.0.0' });
    },

    startGame(id, canvas, resumeState = null) {
      const instanceId = `inst_${++instanceSeq}`;
      const def = gameRegistry.get(id);
      if (!def) {
        reportError('INVALID_GAME_ID', `Unknown game module: "${id}"`, { instanceId, gameId: id });
        return null;
      }
      if (!canvas || typeof canvas.getContext !== 'function') {
        reportError('MISSING_CANVAS', `Valid canvas element required for "${id}"`, { instanceId, gameId: id });
        return null;
      }

      const ctx = canvas.getContext('2d');
      const pointer = attachPointer(canvas);
      let state;
      try {
        const base = def.createState ? def.createState(canvas, pointer) : {};
        if (resumeState && typeof resumeState === 'object') {
          Object.keys(base).forEach((k) => { if (!(k in resumeState)) resumeState[k] = base[k]; });
          state = resumeState;
        } else {
          state = base;
        }
        state._pointer = pointer;
      } catch (err) {
        pointer.detach();
        reportError('INIT_ERROR', `Failed to initialize "${id}": ${err.message}`, { instanceId, gameId: id });
        return null;
      }

      let rafId = null;
      let lastTime = performance.now();
      let disposed = false;
      let instancePaused = false;
      let wasEffectivelyPaused = globalPaused || instancePaused;
      let completionEmitted = false;
      let frameCount = 0;
      let fpsWindowTime = 0;

      const isEffectivelyPaused = () => globalPaused || instancePaused;

      const instController = {
        syncPause(scope) {
          if (disposed) return;
          const nowPaused = isEffectivelyPaused();
          if (nowPaused && !wasEffectivelyPaused) {
            wasEffectivelyPaused = true;
            emit('pause', { instanceId, gameId: id, scope });
          } else if (!nowPaused && wasEffectivelyPaused) {
            wasEffectivelyPaused = false;
            lastTime = performance.now();
            emit('resume', { instanceId, gameId: id, scope });
          }
        }
      };
      activeInstances.add(instController);

      const finish = (reason, result = null) => {
        if (disposed) return;
        disposed = true;
        activeInstances.delete(instController);
        pointer.detach();
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        emit('end', { instanceId, gameId: id, reason, result });
      };

      const step = (now) => {
        if (disposed) return;
        const rawDt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
        lastTime = now;

        frameCount++;
        fpsWindowTime += rawDt;
        if (fpsWindowTime >= 0.5) {
          perfStats.fps = frameCount / fpsWindowTime;
          perfStats.avgDtMs = (fpsWindowTime / frameCount) * 1000;
          frameCount = 0;
          fpsWindowTime = 0;
        }

        const dt = rawDt * globalTimeScale;

        try {
          if (!isEffectivelyPaused() && def.update) {
            def.update(state, dt, canvas);
            if (!completionEmitted && def.getCompletion) {
              const comp = def.getCompletion(state);
              if (comp) {
                completionEmitted = true;
                emit('end', { instanceId, gameId: id, reason: 'completed', result: comp });
              }
            }
          }
          if (def.render) def.render(state, ctx, canvas);
          pointer.clearEdges();
          clearEdgeInputBuffers();
        } catch (err) {
          reportError('LOOP_ERROR', `Runtime error in "${id}": ${err.message}`, { instanceId, gameId: id });
          finish('error', null);
          return;
        }

        if (!disposed) rafId = requestAnimationFrame(step);
      };

      emit('start', { instanceId, gameId: id, canvas });
      rafId = requestAnimationFrame(step);

      return {
        id: instanceId,
        gameId: id,
        getState: () => state,
        setPaused(v) {
          if (disposed) return;
          instancePaused = Boolean(v);
          instController.syncPause('instance');
        },
        isPaused: () => instancePaused,
        resize(w, h) {
          if (disposed || !canvas) return;
          if (typeof w === 'number' && w > 0) canvas.width = w;
          if (typeof h === 'number' && h > 0) canvas.height = h;
          if (def.onResize) def.onResize(state, canvas);
        },
        stop() { finish('stopped', null); }
      };
    }
  };

  // =========================================================================
  // NEW v3.0 GAME: WARTHOG DRIFT & RIFT BLITZ (Fortnite x Halo Vehicle Mode)
  // =========================================================================
  Engine.registerGame('warthog_drift_blitz', {
    createState(canvas) {
      const w = canvas.width || 550;
      const h = canvas.height || 310;
      return {
        w, h, time: 0, score: 0, riftWarps: 0, shields: 100, boost: 100,
        hog: { x: w * 0.25, y: h * 0.5, vx: 0, vy: 0, angle: 0, turretAngle: 0, fireCd: 0 },
        skiffs: [
          { x: w * 0.72, y: h * 0.28, vx: -65, vy: 35, hp: 50, active: true },
          { x: w * 0.82, y: h * 0.72, vx: -55, vy: -40, hp: 50, active: true }
        ],
        rift: { x: w * 0.55, y: h * 0.5, r: 26 },
        bolts: createPool(() => ({ x: 0, y: 0, vx: 0, vy: 0, life: 0 }), 90),
        status: 'ACTIVE'
      };
    },
    getCompletion(state) {
      if (state.status === 'ACTIVE') return null;
      return { status: state.status, score: Math.floor(state.score), riftWarps: state.riftWarps };
    },
    update(state, dt) {
      fx.stepShake(dt);
      if (state.status !== 'ACTIVE') {
        if (keys['KeyR']) Object.assign(state, this.createState({ width: state.w, height: state.h }), { _pointer: state._pointer });
        return;
      }
      state.time += dt;
      const hog = state.hog;
      const ix = (keys['KeyD'] || keys['ArrowRight'] ? 1 : 0) - (keys['KeyA'] || keys['ArrowLeft'] ? 1 : 0);
      const iy = (keys['KeyS'] || keys['ArrowDown'] ? 1 : 0) - (keys['KeyW'] || keys['ArrowUp'] ? 1 : 0);
      const boosting = Boolean(keys['ShiftLeft'] || keys['ShiftRight']) && state.boost > 0;

      if (boosting) state.boost = Math.max(0, state.boost - 36 * dt);
      else state.boost = Math.min(100, state.boost + 18 * dt);

      const accel = boosting ? 540 : 340;
      const damp = Math.pow(0.03, dt);
      hog.vx = hog.vx * damp + ix * accel * dt;
      hog.vy = hog.vy * damp + iy * accel * dt;
      hog.x = Math.max(24, Math.min(state.w - 24, hog.x + hog.vx * dt));
      hog.y = Math.max(24, Math.min(state.h - 24, hog.y + hog.vy * dt));
      if (Math.hypot(hog.vx, hog.vy) > 12) hog.angle = Math.atan2(hog.vy, hog.vx);

      const ptr = state._pointer;
      hog.turretAngle = (ptr && ptr.active) ? Math.atan2(ptr.y - hog.y, ptr.x - hog.x) : hog.angle;

      if (hog.fireCd > 0) hog.fireCd = Math.max(0, hog.fireCd - dt);
      if ((keys['Space'] || keys['KeyF'] || (ptr && ptr.down)) && hog.fireCd <= 0) {
        hog.fireCd = 0.16;
        state.bolts.spawn((b) => {
          b.x = hog.x + Math.cos(hog.turretAngle) * 18;
          b.y = hog.y + Math.sin(hog.turretAngle) * 18;
          b.vx = Math.cos(hog.turretAngle) * 580;
          b.vy = Math.sin(hog.turretAngle) * 580;
          b.life = 0.85;
        });
        audio.playTone(620, 0.05, 'square', 0.5);
      }

      if (Math.hypot(hog.x - state.rift.x, hog.y - state.rift.y) < state.rift.r + 18) {
        state.riftWarps++;
        state.score += 250;
        state.shields = Math.min(100, state.shields + 20);
        state.rift.x = 90 + ((state.riftWarps * 173) % Math.max(120, state.w - 180));
        state.rift.y = 65 + ((state.riftWarps * 109) % Math.max(100, state.h - 130));
        fx.addShake(4);
        audio.playTone(880, 0.12, 'triangle', 0.8);
      }

      let aliveSkiffs = 0;
      state.skiffs.forEach((sk) => {
        if (!sk.active) return;
        aliveSkiffs++;
        sk.x += sk.vx * dt;
        sk.y += sk.vy * dt;
        if (sk.x < 36 || sk.x > state.w - 36) sk.vx *= -1;
        if (sk.y < 44 || sk.y > state.h - 28) sk.vy *= -1;
        if (Math.hypot(hog.x - sk.x, hog.y - sk.y) < 30 && boosting) {
          sk.active = false;
          state.score += 300;
          fx.addHitstop(0.03);
          fx.addShake(6);
        }
      });

      state.bolts.items.forEach((b) => {
        if (!b.active) return;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.life -= dt;
        if (b.life <= 0) { b.active = false; return; }
        for (let i = 0; i < state.skiffs.length; i++) {
          const sk = state.skiffs[i];
          if (sk.active && Math.hypot(b.x - sk.x, b.y - sk.y) < 20) {
            b.active = false;
            sk.hp -= 25;
            if (sk.hp <= 0) {
              sk.active = false;
              state.score += 200;
              fx.addShake(4);
            }
            break;
          }
        }
      });

      if (aliveSkiffs === 0 && state.riftWarps >= 2) {
        state.status = 'VICTORY';
      }
    },
    render(state, ctx) {
      ctx.clearRect(0, 0, state.w, state.h);
      ctx.fillStyle = '#071524';
      ctx.fillRect(0, 0, state.w, state.h);

      fx.beginCamera(ctx);
      // Slipspace Rift ring
      ctx.save();
      ctx.translate(state.rift.x, state.rift.y);
      ctx.rotate(state.time * 2.4);
      ctx.strokeStyle = '#c084fc';
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 6]);
      ctx.beginPath(); ctx.arc(0, 0, state.rift.r, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();

      const skSpr = getBakedSkiff('#a855f7');
      state.skiffs.forEach((sk) => {
        if (!sk.active) return;
        ctx.save();
        ctx.translate(sk.x, sk.y);
        ctx.rotate(Math.atan2(sk.vy, sk.vx));
        if (skSpr) ctx.drawImage(skSpr, -skSpr.width / 2, -skSpr.height / 2);
        ctx.restore();
      });

      const hog = state.hog;
      const hogSpr = getBakedWarthog();
      ctx.save();
      ctx.translate(hog.x, hog.y);
      ctx.rotate(hog.angle);
      if (hogSpr) ctx.drawImage(hogSpr, -hogSpr.width / 2, -hogSpr.height / 2);
      ctx.restore();

      ctx.save();
      ctx.translate(hog.x, hog.y);
      ctx.rotate(hog.turretAngle);
      ctx.fillStyle = '#facc15';
      ctx.fillRect(0, -2.5, 22, 5);
      ctx.restore();

      fx.additive(ctx, (actx) => {
        const boltSpr = getBakedBolt('#38bdf8');
        state.bolts.items.forEach((b) => {
          if (!b.active) return;
          actx.save();
          actx.translate(b.x, b.y);
          actx.rotate(Math.atan2(b.vy, b.vx));
          if (boltSpr) actx.drawImage(boltSpr, -boltSpr.width / 2, -boltSpr.height / 2);
          actx.restore();
        });
      });
      fx.endCamera(ctx);

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(`WARTHOG DRIFT & RIFT BLITZ  |  Score: ${Math.floor(state.score)}  |  Warps: ${state.riftWarps}/2  |  Boost: ${Math.round(state.boost)}%`, 14, 22);

      if (state.status !== 'ACTIVE') {
        ctx.fillStyle = 'rgba(2, 6, 23, 0.84)';
        ctx.fillRect(0, 0, state.w, state.h);
        ctx.fillStyle = '#22d3ee';
        ctx.font = 'bold 22px sans-serif';
        ctx.fillText('RIFT BLITZ CLEARED!', 160, state.h / 2 - 8);
        ctx.fillStyle = '#e2e8f0';
        ctx.font = '13px sans-serif';
        ctx.fillText('Press [R] to run again', 210, state.h / 2 + 18);
      }
    }
  });

  // =========================================================================
  // GAME 1: 5-SPORT OVERTIME SHOWDOWN (dt-scaled)
  // =========================================================================
  const SPORTS = [
    { name: 'HOCKEY', friction: 0.992, ballR: 9, color: '#38bdf8', ice: true },
    { name: 'SOCCER', friction: 0.976, ballR: 13, color: '#4ade80', ice: false },
    { name: 'BASKETBALL', friction: 0.981, ballR: 12, color: '#fb923c', ice: false },
    { name: 'FOOTBALL', friction: 0.979, ballR: 11, color: '#c084fc', ice: false },
    { name: 'BASEBALL', friction: 0.989, ballR: 8, color: '#facc15', ice: false }
  ];

  function resetShowdownBall(state, canvas, dir = 1) {
    state.ball.x = canvas.width / 2;
    state.ball.y = canvas.height / 2;
    state.ball.vx = dir * 3.5;
    state.ball.vy = (Math.random() - 0.5) * 3.6;
    state.ball.spin = 0;
  }

  function strikeBall(player, ball, sportName, pressed, stepScale) {
    if (player.cd > 0) player.cd = Math.max(0, player.cd - stepScale);
    if (player.swing > 0) player.swing = Math.max(0, player.swing - 0.12 * stepScale);
    if (!pressed || player.cd > 0) return;

    player.swing = 1;
    player.cd = 16;

    const dx = ball.x - player.x;
    const dy = ball.y - player.y;
    const dist = Math.hypot(dx, dy) || 1;
    if (dist < 52) {
      const power = sportName === 'BASEBALL' ? 11.5 : sportName === 'HOCKEY' ? 8.8 : 7.4;
      ball.vx = (dx / dist) * power;
      ball.vy = (dy / dist) * power;
    }
  }

  Engine.registerGame('five_sport_showdown', {
    createState(canvas) {
      const w = canvas.width || 520;
      const h = canvas.height || 310;
      const s = {
        sportIdx: 0, sportClock: 0, vsBot: true, winScore: 5, winner: null,
        p1: { x: 100, y: h / 2, vx: 0, vy: 0, angle: 0, score: 0, cd: 0, swing: 0 },
        p2: { x: w - 100, y: h / 2, vx: 0, vy: 0, angle: Math.PI, score: 0, cd: 0, swing: 0 },
        ball: { x: w / 2, y: h / 2, vx: 3.5, vy: 1.5, spin: 0 }
      };
      resetShowdownBall(s, { width: w, height: h }, 1);
      return s;
    },

    onResize(state, canvas) {
      state.p1.x = Math.max(18, Math.min(canvas.width - 18, state.p1.x));
      state.p1.y = Math.max(18, Math.min(canvas.height - 18, state.p1.y));
      state.p2.x = Math.max(18, Math.min(canvas.width - 18, state.p2.x));
      state.p2.y = Math.max(18, Math.min(canvas.height - 18, state.p2.y));
    },

    getCompletion(state) {
      if (!state.winner) return null;
      return { winner: state.winner, scores: { p1: state.p1.score, p2: state.p2.score } };
    },

    update(state, dt, canvas) {
      const stepScale = dt * 60;
      if (state.winner) {
        if (keys['KeyR']) {
          state.p1.score = 0;
          state.p2.score = 0;
          state.winner = null;
          state.sportIdx = 0;
          state.sportClock = 0;
          resetShowdownBall(state, canvas, 1);
        }
        return;
      }

      const sport = SPORTS[state.sportIdx];
      state.sportClock += dt;
      if (state.sportClock >= 15) {
        state.sportClock = 0;
        state.sportIdx = (state.sportIdx + 1) % SPORTS.length;
      }

      const accel = sport.ice ? 0.45 : 0.75;
      const damping = sport.ice ? Math.pow(0.965, stepScale) : Math.pow(0.84, stepScale);

      const ix1 = (keys['KeyD'] ? 1 : 0) - (keys['KeyA'] ? 1 : 0);
      const iy1 = (keys['KeyS'] ? 1 : 0) - (keys['KeyW'] ? 1 : 0);
      state.p1.vx += ix1 * accel * stepScale;
      state.p1.vy += iy1 * accel * stepScale;
      state.p1.vx *= damping;
      state.p1.vy *= damping;
      state.p1.x = Math.max(18, Math.min(canvas.width - 18, state.p1.x + state.p1.vx * stepScale));
      state.p1.y = Math.max(18, Math.min(canvas.height - 18, state.p1.y + state.p1.vy * stepScale));
      if (Math.hypot(state.p1.vx, state.p1.vy) > 0.25) {
        state.p1.angle = Math.atan2(state.p1.vy, state.p1.vx);
      }
      strikeBall(state.p1, state.ball, sport.name, Boolean(keys['Space']), stepScale);

      if (state.vsBot) {
        const goalX = Math.max(canvas.width * 0.55, state.ball.x + 22);
        const goalY = state.ball.y;
        state.p2.vx += Math.sign(goalX - state.p2.x) * 0.42 * stepScale;
        state.p2.vy += Math.sign(goalY - state.p2.y) * 0.42 * stepScale;
        const botStrike = Math.hypot(state.ball.x - state.p2.x, state.ball.y - state.p2.y) < 42;
        strikeBall(state.p2, state.ball, sport.name, botStrike, stepScale);
      } else {
        const ix2 = (keys['ArrowRight'] ? 1 : 0) - (keys['ArrowLeft'] ? 1 : 0);
        const iy2 = (keys['ArrowDown'] ? 1 : 0) - (keys['ArrowUp'] ? 1 : 0);
        state.p2.vx += ix2 * accel * stepScale;
        state.p2.vy += iy2 * accel * stepScale;
        strikeBall(state.p2, state.ball, sport.name, Boolean(keys['Enter']), stepScale);
      }
      state.p2.vx *= damping;
      state.p2.vy *= damping;
      state.p2.x = Math.max(18, Math.min(canvas.width - 18, state.p2.x + state.p2.vx * stepScale));
      state.p2.y = Math.max(18, Math.min(canvas.height - 18, state.p2.y + state.p2.vy * stepScale));
      if (Math.hypot(state.p2.vx, state.p2.vy) > 0.25) {
        state.p2.angle = Math.atan2(state.p2.vy, state.p2.vx);
      }

      [state.p1, state.p2].forEach((pl) => {
        const dx = state.ball.x - pl.x;
        const dy = state.ball.y - pl.y;
        const dist = Math.hypot(dx, dy) || 1;
        const minDist = sport.ballR + 14;
        if (dist < minDist) {
          const nx = dx / dist;
          const ny = dy / dist;
          state.ball.x = pl.x + nx * (minDist + 1);
          state.ball.y = pl.y + ny * (minDist + 1);
          state.ball.vx = nx * 5.2 + pl.vx * 0.55;
          state.ball.vy = ny * 5.2 + pl.vy * 0.55;
        }
      });

      state.ball.x += state.ball.vx * stepScale;
      state.ball.y += state.ball.vy * stepScale;
      state.ball.vx *= Math.pow(sport.friction, stepScale);
      state.ball.vy *= Math.pow(sport.friction, stepScale);
      state.ball.spin += (state.ball.vx + state.ball.vy) * 0.04 * stepScale;

      if (state.ball.y - sport.ballR < 10 || state.ball.y + sport.ballR > canvas.height - 10) {
        state.ball.vy *= -0.88;
        state.ball.y = Math.max(10 + sport.ballR, Math.min(canvas.height - 10 - sport.ballR, state.ball.y));
      }

      const goalTop = canvas.height / 2 - 58;
      const goalBot = canvas.height / 2 + 58;

      if (state.ball.x - sport.ballR < 10) {
        if (state.ball.y > goalTop && state.ball.y < goalBot) {
          state.p2.score++;
          if (state.p2.score >= state.winScore) state.winner = state.vsBot ? 'BOT' : 'P2';
          else resetShowdownBall(state, canvas, 1);
        } else {
          state.ball.vx = Math.abs(state.ball.vx) * 0.88;
          state.ball.x = 10 + sport.ballR;
        }
      }

      if (state.ball.x + sport.ballR > canvas.width - 10) {
        if (state.ball.y > goalTop && state.ball.y < goalBot) {
          state.p1.score++;
          if (state.p1.score >= state.winScore) state.winner = 'P1';
          else resetShowdownBall(state, canvas, -1);
        } else {
          state.ball.vx = -Math.abs(state.ball.vx) * 0.88;
          state.ball.x = canvas.width - 10 - sport.ballR;
        }
      }
    },

    render(state, ctx, canvas) {
      const sport = SPORTS[state.sportIdx];
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      ctx.fillStyle = sport.ice ? '#0c2742' : '#0b2419';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.lineWidth = 2;
      ctx.strokeRect(10, 10, canvas.width - 20, canvas.height - 20);
      ctx.beginPath();
      ctx.moveTo(canvas.width / 2, 10);
      ctx.lineTo(canvas.width / 2, canvas.height - 10);
      ctx.stroke();

      const goalTop = canvas.height / 2 - 58;
      ctx.fillStyle = 'rgba(34, 211, 238, 0.2)';
      ctx.fillRect(10, goalTop, 10, 116);
      ctx.fillStyle = 'rgba(244, 63, 94, 0.2)';
      ctx.fillRect(canvas.width - 20, goalTop, 10, 116);

      Sprites.drawAthlete(ctx, state.p1.x, state.p1.y, state.p1.angle, sport.name, '#22d3ee', state.p1.swing);
      Sprites.drawAthlete(ctx, state.p2.x, state.p2.y, state.p2.angle, sport.name, '#f43f5e', state.p2.swing);
      Sprites.drawBall(ctx, state.ball.x, state.ball.y, sport.ballR, sport.name, state.ball.spin);

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 13px sans-serif';
      ctx.fillText(`${sport.name} | P1: ${state.p1.score} - ${state.vsBot ? 'BOT' : 'P2'}: ${state.p2.score} (Goal: ${state.winScore})`, 18, 28);

      if (state.winner) {
        ctx.fillStyle = 'rgba(2, 6, 23, 0.8)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#22d3ee';
        ctx.font = 'bold 24px sans-serif';
        ctx.fillText(`${state.winner} WINS THE SHOWDOWN!`, 95, canvas.height / 2 - 8);
        ctx.fillStyle = '#e2e8f0';
        ctx.font = '14px sans-serif';
        ctx.fillText('Press [R] to play again', 180, canvas.height / 2 + 22);
      }
    }
  });

  // =========================================================================
  // GAME 2: HALLWAY STUNT DUMMY (dt-scaled)
  // =========================================================================
  const STUNT_LEVELS = [
    { name: 'Level 1: Locker Bay', pad: { x: 225, y: 274, w: 58, h: 12 }, fan: null, target: { x: 385, y: 266, w: 76, h: 20 } },
    { name: 'Level 2: Cafeteria Ramp', pad: { x: 205, y: 274, w: 56, h: 12 }, fan: { x: 295, y: 155, r: 24 }, target: { x: 395, y: 266, w: 72, h: 20 } },
    { name: 'Level 3: Gym Bleachers', pad: { x: 185, y: 274, w: 52, h: 12 }, fan: { x: 280, y: 135, r: 26 }, target: { x: 405, y: 266, w: 68, h: 20 } }
  ];

  function loadStuntLevel(state, idx) {
    const lvl = STUNT_LEVELS[idx % STUNT_LEVELS.length];
    state.levelIdx = idx % STUNT_LEVELS.length;
    state.dummy = { x: 66, y: 222, vx: 0, vy: 0, angle: 0, va: 0, flying: false, landed: false };
    state.pad = { ...lvl.pad };
    state.fan = lvl.fan ? { ...lvl.fan } : null;
    state.target = { ...lvl.target };
    state.status = 'AIM';
  }

  Engine.registerGame('hallway_stunt_dummy', {
    createState() {
      const s = {
        levelIdx: 0, completedLevels: 0, points: 0, aimAngle: -0.62, power: 12.5,
        fireLatch: false, status: 'AIM', dummy: null, pad: null, fan: null, target: null
      };
      loadStuntLevel(s, 0);
      return s;
    },

    getCompletion(state) {
      if (state.status !== 'COURSE_CLEARED') return null;
      return { points: Math.floor(state.points), completedLevels: state.completedLevels };
    },

    update(state, dt, canvas) {
      const stepScale = dt * 60;
      if (!state.dummy.flying) {
        if (state.status === 'COURSE_CLEARED') {
          if (keys['KeyR']) { state.completedLevels = 0; state.points = 0; loadStuntLevel(state, 0); }
          return;
        }
        if (state.status !== 'AIM') return;
        if (keys['KeyW']) state.aimAngle = Math.max(-1.25, state.aimAngle - 1.2 * dt);
        if (keys['KeyS']) state.aimAngle = Math.min(-0.22, state.aimAngle + 1.2 * dt);
        if (keys['ArrowUp']) state.power = Math.min(17.5, state.power + 6 * dt);
        if (keys['ArrowDown']) state.power = Math.max(7.5, state.power - 6 * dt);

        if (keys['Space'] && !state.fireLatch) {
          state.fireLatch = true;
          state.dummy.vx = Math.cos(state.aimAngle) * state.power;
          state.dummy.vy = Math.sin(state.aimAngle) * state.power;
          state.dummy.va = 0.16;
          state.dummy.flying = true;
          state.dummy.landed = false;
          state.status = 'AIRBORNE';
        }
        if (!keys['Space']) state.fireLatch = false;
        return;
      }

      const d = state.dummy;
      if (keys['KeyA']) d.va -= 0.022 * stepScale;
      if (keys['KeyD']) d.va += 0.022 * stepScale;

      d.vy += 20.5 * dt;
      d.x += d.vx * stepScale;
      d.y += d.vy * stepScale;
      d.angle += d.va * stepScale;
      state.points += Math.abs(d.va) * 14 * stepScale;

      if (state.pad && d.x > state.pad.x && d.x < state.pad.x + state.pad.w && d.y + 12 > state.pad.y && d.y < state.pad.y + state.pad.h && d.vy > 0) {
        d.vy = -11.5;
        d.vx *= 1.08;
        d.va += 0.22;
        state.points += 150;
      }

      if (state.fan && Math.hypot(d.x - state.fan.x, d.y - state.fan.y) < state.fan.r + 18) {
        d.vy -= 0.95 * stepScale;
        d.vx += 0.55 * stepScale;
        d.va += 0.12 * stepScale;
        state.points += 25 * stepScale;
      }

      const floorY = canvas.height - 24;
      if (d.y >= floorY) {
        d.y = floorY;
        d.flying = false;
        d.va = 0;

        const t = state.target;
        if (d.x >= t.x && d.x <= t.x + t.w) {
          d.landed = true;
          state.points += 500;
          state.completedLevels++;
          if (state.completedLevels >= STUNT_LEVELS.length) {
            state.status = 'COURSE_CLEARED';
          } else {
            state.status = 'LEVEL_CLEAR';
            setTimeout(() => loadStuntLevel(state, state.levelIdx + 1), 900);
          }
        } else {
          state.status = 'MISS — RETRYING';
          setTimeout(() => {
            if (!d.flying && state.status.startsWith('MISS')) loadStuntLevel(state, state.levelIdx);
          }, 750);
        }
      }

      if (d.x > canvas.width - 14) {
        d.x = canvas.width - 14;
        d.vx *= -0.65;
      }
    },

    render(state, ctx, canvas) {
      const lvl = STUNT_LEVELS[state.levelIdx];
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      ctx.fillStyle = '#1e293b';
      ctx.fillRect(0, canvas.height - 24, canvas.width, 24);

      const t = state.target;
      ctx.fillStyle = 'rgba(34, 197, 94, 0.35)';
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 2;
      ctx.fillRect(t.x, t.y, t.w, t.h);
      ctx.strokeRect(t.x, t.y, t.w, t.h);
      ctx.fillStyle = '#bbf7d0';
      ctx.font = 'bold 10px sans-serif';
      ctx.fillText('TARGET', t.x + 14, t.y + 14);

      if (state.pad) {
        ctx.fillStyle = '#22d3ee';
        ctx.fillRect(state.pad.x, state.pad.y, state.pad.w, state.pad.h);
      }
      if (state.fan) {
        ctx.strokeStyle = '#a855f7';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(state.fan.x, state.fan.y, state.fan.r, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.save();
      ctx.translate(54, 242);
      ctx.rotate(state.aimAngle);
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(0, -8, 34, 16);
      if (!state.dummy.flying) {
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.5)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(34, 0);
        ctx.lineTo(34 + state.power * 4.5, 0);
        ctx.stroke();
      }
      ctx.restore();

      Sprites.drawStuntDummy(ctx, state.dummy.x, state.dummy.y, state.dummy.angle, state.dummy.va);

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(`${lvl.name} | PTS: ${Math.floor(state.points)} | Cleared: ${state.completedLevels}/${STUNT_LEVELS.length}`, 14, 22);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '11px sans-serif';
      ctx.fillText(`W/S: Angle | Up/Down: Power (${state.power.toFixed(1)}) | Space: Launch | A/D: Spin | ${state.status === 'COURSE_CLEARED' ? 'CLEARED! Press R' : state.status}`, 14, 40);
    }
  });


  // =========================================================================
  // GAME 3: SPARTAN DROP: RING ROYALE (Fortnite x Halo Fusion, v2.4 Pooled)
  // =========================================================================
  Engine.registerGame('spartan_drop_royale', {
    createState(canvas) {
      const w = canvas.width || 560;
      const h = canvas.height || 330;
      const boltPool = createPool(() => ({ x: 0, y: 0, vx: 0, vy: 0, fromPlayer: true, dmg: 18, life: 0 }), 120);
      const particlePool = createPool(() => ({ x: 0, y: 0, vx: 0, vy: 0, color: '#22d3ee', life: 0, maxLife: 0.35 }), 240);

      const enemies = [
        { x: w * 0.72, y: h * 0.32, vx: 0, vy: 0, shield: 60, hp: 70, fireCd: 0.9, angle: Math.PI, alive: true },
        { x: w * 0.78, y: h * 0.68, vx: 0, vy: 0, shield: 80, hp: 90, fireCd: 1.3, angle: Math.PI, alive: true }
      ];

      const nodes = [
        { x: w * 0.35, y: h * 0.28, alloy: 25, active: true },
        { x: w * 0.45, y: h * 0.72, alloy: 25, active: true },
        { x: w * 0.58, y: h * 0.5, alloy: 30, active: true }
      ];

      return {
        w, h,
        boltPool,
        particlePool,
        player: {
          x: 90, y: h / 2, vx: 0, vy: 0, angle: 0,
          shield: 100, maxShield: 100, shieldRegenDelay: 0,
          hp: 100, alloy: 40, fireCd: 0, buildCd: 0, dashCd: 0, kills: 0
        },
        enemies,
        nodes,
        walls: [],
        stormRadius: Math.min(w, h) * 0.58,
        phase: 1,
        status: 'PLAYING',
        winner: null
      };
    },

    getCompletion(state) {
      if (!state.winner) return null;
      return { winner: state.winner, kills: state.player.kills };
    },

    update(state, dt, canvas) {
      state.w = canvas.width || state.w;
      state.h = canvas.height || state.h;
      fx.stepShake(dt);

      const p = state.player;
      if (state.status !== 'PLAYING') {
        if (keys['KeyR']) {
          const fresh = this.createState(canvas);
          Object.assign(state, fresh);
        }
        return;
      }

      // Storm shrinks smoothly over time
      state.stormRadius = Math.max(85, state.stormRadius - 6.5 * dt);
      state.phase = state.stormRadius > 200 ? 1 : state.stormRadius > 135 ? 2 : 3;

      // Movement + thruster dash (Shift)
      const ix = (keys['KeyD'] || keys['ArrowRight'] ? 1 : 0) - (keys['KeyA'] || keys['ArrowLeft'] ? 1 : 0);
      const iy = (keys['KeyS'] || keys['ArrowDown'] ? 1 : 0) - (keys['KeyW'] || keys['ArrowUp'] ? 1 : 0);
      const len = Math.hypot(ix, iy) || 1;
      const nx = ix ? ix / len : 0;
      const ny = iy ? iy / len : 0;

      p.dashCd = Math.max(0, p.dashCd - dt);
      if ((keys['ShiftLeft'] || keys['ShiftRight']) && p.dashCd <= 0 && (nx || ny)) {
        p.vx = nx * 420;
        p.vy = ny * 420;
        p.dashCd = 1.25;
        fx.addShake(4);
        for (let i = 0; i < 10; i++) {
          state.particlePool.spawn(pt => {
            pt.x = p.x; pt.y = p.y;
            pt.vx = (Math.random() - 0.5) * 140;
            pt.vy = (Math.random() - 0.5) * 140;
            pt.color = '#22d3ee'; pt.life = 0.28; pt.maxLife = 0.28;
          });
        }
      } else {
        const speed = 215;
        p.vx += (nx * speed - p.vx) * Math.min(1, 14 * dt);
        p.vy += (ny * speed - p.vy) * Math.min(1, 14 * dt);
      }

      p.x = Math.max(18, Math.min(state.w - 18, p.x + p.vx * dt));
      p.y = Math.max(18, Math.min(state.h - 18, p.y + p.vy * dt));

      // Aim toward nearest living enemy or movement direction
      let nearest = null;
      let bestDist = Infinity;
      state.enemies.forEach(e => {
        if (!e.alive) return;
        const d = Math.hypot(e.x - p.x, e.y - p.y);
        if (d < bestDist) { bestDist = d; nearest = e; }
      });
      if (nearest && bestDist < 260) {
        p.angle = Math.atan2(nearest.y - p.y, nearest.x - p.x);
      } else if (Math.hypot(p.vx, p.vy) > 15) {
        p.angle = Math.atan2(p.vy, p.vx);
      }

      // Fire plasma bolt (Space or F)
      p.fireCd = Math.max(0, p.fireCd - dt);
      if ((keys['Space'] || keys['KeyF']) && p.fireCd <= 0) {
        p.fireCd = 0.2;
        state.boltPool.spawn(b => {
          b.x = p.x + Math.cos(p.angle) * 16;
          b.y = p.y + Math.sin(p.angle) * 16;
          b.vx = Math.cos(p.angle) * 490;
          b.vy = Math.sin(p.angle) * 490;
          b.fromPlayer = true;
          b.dmg = 24;
          b.life = 1.1;
        });
      }

      // Snap hard-light cover wall (KeyE, costs 15 alloy)
      p.buildCd = Math.max(0, p.buildCd - dt);
      if (keys['KeyE'] && p.buildCd <= 0 && p.alloy >= 15 && state.walls.length < 6) {
        p.buildCd = 0.45;
        p.alloy -= 15;
        state.walls.push({
          x: p.x + Math.cos(p.angle) * 34 - 7,
          y: p.y + Math.sin(p.angle) * 34 - 24,
          w: 14,
          h: 48,
          hp: 65
        });
      }

      // Harvest alloy nodes
      state.nodes.forEach(n => {
        if (!n.active) return;
        if (Math.hypot(n.x - p.x, n.y - p.y) < 28) {
          n.active = false;
          p.alloy += n.alloy;
          setTimeout(() => { n.active = true; }, 7000);
        }
      });

      // Shield recharge after 3.2s out of damage
      if (p.shieldRegenDelay > 0) {
        p.shieldRegenDelay = Math.max(0, p.shieldRegenDelay - dt);
      } else if (p.shield < p.maxShield) {
        p.shield = Math.min(p.maxShield, p.shield + 18 * dt);
      }

      // Storm damage outside center ring
      const cx = state.w / 2;
      const cy = state.h / 2;
      if (Math.hypot(p.x - cx, p.y - cy) > state.stormRadius) {
        p.hp -= 12 * dt;
      }

      // Update enemies
      let aliveCount = 0;
      state.enemies.forEach((e, idx) => {
        if (!e.alive) return;
        aliveCount++;
        const dx = p.x - e.x;
        const dy = p.y - e.y;
        const dist = Math.hypot(dx, dy) || 1;
        e.angle = Math.atan2(dy, dx);
        const orbitDir = idx % 2 === 0 ? 1 : -1;
        const desiredDist = 145;
        const radialPush = dist > desiredDist ? 85 : -55;
        e.vx = ((dx / dist) * radialPush + (-dy / dist) * 70 * orbitDir);
        e.vy = ((dy / dist) * radialPush + (dx / dist) * 70 * orbitDir);
        e.x = Math.max(20, Math.min(state.w - 20, e.x + e.vx * dt));
        e.y = Math.max(20, Math.min(state.h - 20, e.y + e.vy * dt));

        e.fireCd -= dt;
        if (e.fireCd <= 0 && dist < 340) {
          e.fireCd = 1.15;
          state.boltPool.spawn(b => {
            b.x = e.x + Math.cos(e.angle) * 14;
            b.y = e.y + Math.sin(e.angle) * 14;
            b.vx = Math.cos(e.angle) * 310;
            b.vy = Math.sin(e.angle) * 310;
            b.fromPlayer = false;
            b.dmg = 14;
            b.life = 1.4;
          });
        }
      });

      // Update pooled bolts & check collisions
      state.boltPool.items.forEach(b => {
        if (!b.active) return;
        b.life -= dt;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        if (b.life <= 0 || b.x < 0 || b.x > state.w || b.y < 0 || b.y > state.h) {
          b.active = false;
          return;
        }

        // Hard-light wall collision
        for (let i = state.walls.length - 1; i >= 0; i--) {
          const w = state.walls[i];
          if (b.x > w.x && b.x < w.x + w.w && b.y > w.y && b.y < w.y + w.h) {
            w.hp -= b.dmg;
            b.active = false;
            if (w.hp <= 0) state.walls.splice(i, 1);
            return;
          }
        }

        if (b.fromPlayer) {
          for (const e of state.enemies) {
            if (!e.alive) continue;
            if (Math.hypot(b.x - e.x, b.y - e.y) < 18) {
              b.active = false;
              let rem = b.dmg;
              if (e.shield > 0) {
                const abs = Math.min(e.shield, rem);
                e.shield -= abs;
                rem -= abs;
              }
              e.hp -= rem;
              fx.addShake(3);
              if (e.hp <= 0) {
                e.alive = false;
                p.kills++;
                p.alloy += 20;
                for (let k = 0; k < 14; k++) {
                  state.particlePool.spawn(pt => {
                    pt.x = e.x; pt.y = e.y;
                    pt.vx = (Math.random() - 0.5) * 220;
                    pt.vy = (Math.random() - 0.5) * 220;
                    pt.color = '#f59e0b'; pt.life = 0.4; pt.maxLife = 0.4;
                  });
                }
              }
              break;
            }
          }
        } else if (Math.hypot(b.x - p.x, b.y - p.y) < 16) {
          b.active = false;
          p.shieldRegenDelay = 3.2;
          let rem = b.dmg;
          if (p.shield > 0) {
            const abs = Math.min(p.shield, rem);
            p.shield -= abs;
            rem -= abs;
            fx.addShake(5);
          }
          p.hp -= rem;
          fx.addShake(6);
        }
      });

      // Update pooled particles
      state.particlePool.items.forEach(pt => {
        if (!pt.active) return;
        pt.life -= dt;
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        if (pt.life <= 0) pt.active = false;
      });

      if (p.hp <= 0) {
        p.hp = 0;
        state.status = 'ELIMINATED';
        state.winner = 'RIVALS';
      } else if (aliveCount === 0) {
        state.status = 'VICTORY ROYALE';
        state.winner = 'SPARTAN';
      }
    },

    render(state, ctx, canvas) {
      ctx.clearRect(0, 0, state.w, state.h);
      fx.beginCamera(ctx);

      // Halo ring arena ground
      ctx.fillStyle = '#07111f';
      ctx.fillRect(0, 0, state.w, state.h);

      ctx.strokeStyle = 'rgba(34, 211, 238, 0.14)';
      ctx.lineWidth = 1;
      for (let gx = 40; gx < state.w; gx += 40) {
        ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, state.h); ctx.stroke();
      }
      for (let gy = 40; gy < state.h; gy += 40) {
        ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(state.w, gy); ctx.stroke();
      }

      // Alloy harvest nodes
      state.nodes.forEach(n => {
        if (!n.active) return;
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.arc(n.x, n.y, 9, 0, Math.PI * 2);
        ctx.fill();
      });

      // Hard-light build cover
      state.walls.forEach(w => {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
        ctx.strokeStyle = '#7dd3fc';
        ctx.lineWidth = 2;
        ctx.fillRect(w.x, w.y, w.w, w.h);
        ctx.strokeRect(w.x, w.y, w.w, w.h);
      });

      // Storm ring boundary
      ctx.strokeStyle = '#a855f7';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(state.w / 2, state.h / 2, state.stormRadius, 0, Math.PI * 2);
      ctx.stroke();

      // Baked sprites for player and rival Spartans
      const p = state.player;
      const pSprite = getBakedSpartan('#22d3ee');
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.drawImage(pSprite, -20, -20);
      ctx.restore();

      const eSprite = getBakedSpartan('#f43f5e');
      state.enemies.forEach(e => {
        if (!e.alive) return;
        ctx.save();
        ctx.translate(e.x, e.y);
        ctx.rotate(e.angle);
        ctx.drawImage(eSprite, -20, -20);
        ctx.restore();
      });

      // Additive glow pass for bolts & particles
      const boltImg = getBakedBolt('#38bdf8');
      fx.additive(ctx, (actx) => {
        state.boltPool.items.forEach(b => {
          if (!b.active) return;
          actx.save();
          actx.translate(b.x, b.y);
          actx.rotate(Math.atan2(b.vy, b.vx));
          actx.drawImage(boltImg, -12, -5);
          actx.restore();
        });
        state.particlePool.items.forEach(pt => {
          if (!pt.active) return;
          actx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
          actx.fillStyle = pt.color;
          actx.beginPath();
          actx.arc(pt.x, pt.y, 4, 0, Math.PI * 2);
          actx.fill();
        });
      });

      fx.endCamera(ctx);

      // Shield / HP / Alloy HUD readout
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(`SHIELD ${Math.ceil(p.shield)} | HP ${Math.ceil(p.hp)} | ALLOY ${p.alloy} | PHASE ${state.phase}`, 14, 22);

      if (state.status !== 'PLAYING') {
        ctx.fillStyle = 'rgba(2, 6, 23, 0.78)';
        ctx.fillRect(0, 0, state.w, state.h);
        ctx.fillStyle = '#22d3ee';
        ctx.font = 'bold 24px sans-serif';
        ctx.fillText(state.status, state.w / 2 - 105, state.h / 2 - 8);
        ctx.fillStyle = '#e2e8f0';
        ctx.font = '13px sans-serif';
        ctx.fillText('Press [R] to redeploy', state.w / 2 - 68, state.h / 2 + 18);
      }
    }
  });

  window.MythosGameEngine = Engine;
})();
