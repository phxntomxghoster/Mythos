// Mythos Game Engine, Procedural 2D Sprites, and Playable Games
(() => {
  const keys = Object.create(null);
  window.addEventListener('keydown', (e) => { keys[e.code] = true; });
  window.addEventListener('keyup', (e) => { keys[e.code] = false; });

  // =========================================================================
  // 1. PROCEDURAL 2D SPRITE MODELS
  // =========================================================================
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

  // =========================================================================
  // 2. GAME ENGINE CORE
  // =========================================================================
  const registry = new Map();
  let paused = false;

  const Engine = {
    sprites: Sprites,
    setPaused(v) { paused = Boolean(v); },
    isPaused() { return paused; },
    registerGame(id, def) { registry.set(id, def); },
    startGame(id, canvas) {
      const def = registry.get(id);
      if (!def || !canvas) return null;
      const ctx = canvas.getContext('2d');
      const state = def.createState ? def.createState(canvas) : {};
      let rafId = null;
      let last = performance.now();

      const tick = (now) => {
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        if (!paused && def.update) def.update(state, dt, canvas);
        if (def.render) def.render(state, ctx, canvas);
        rafId = requestAnimationFrame(tick);
      };

      rafId = requestAnimationFrame(tick);
      return {
        state,
        stop() {
          if (rafId !== null) cancelAnimationFrame(rafId);
          rafId = null;
        }
      };
    }
  };

  // =========================================================================
  // 3. GAME 1: 5-SPORT OVERTIME SHOWDOWN (First to 5 Wins)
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

  function strikeBall(player, ball, sportName, pressed) {
    if (player.cd > 0) player.cd--;
    if (player.swing > 0) player.swing = Math.max(0, player.swing - 0.12);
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
      const s = {
        sportIdx: 0,
        sportClock: 0,
        vsBot: true,
        winScore: 5,
        winner: null,
        p1: { x: 100, y: canvas.height / 2, vx: 0, vy: 0, angle: 0, score: 0, cd: 0, swing: 0 },
        p2: { x: canvas.width - 100, y: canvas.height / 2, vx: 0, vy: 0, angle: Math.PI, score: 0, cd: 0, swing: 0 },
        ball: { x: canvas.width / 2, y: canvas.height / 2, vx: 3.5, vy: 1.5, spin: 0 }
      };
      resetShowdownBall(s, canvas, 1);
      return s;
    },

    update(state, dt, canvas) {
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

      const accel = sport.ice ? 28 : 46;
      const damping = sport.ice ? Math.pow(0.965, dt * 60) : Math.pow(0.84, dt * 60);

      const ix1 = (keys['KeyD'] ? 1 : 0) - (keys['KeyA'] ? 1 : 0);
      const iy1 = (keys['KeyS'] ? 1 : 0) - (keys['KeyW'] ? 1 : 0);
      state.p1.vx += ix1 * accel * dt * 60 * 0.016;
      state.p1.vy += iy1 * accel * dt * 60 * 0.016;
      state.p1.vx *= damping;
      state.p1.vy *= damping;
      state.p1.x = Math.max(18, Math.min(canvas.width - 18, state.p1.x + state.p1.vx));
      state.p1.y = Math.max(18, Math.min(canvas.height - 18, state.p1.y + state.p1.vy));
      if (Math.hypot(state.p1.vx, state.p1.vy) > 0.25) {
        state.p1.angle = Math.atan2(state.p1.vy, state.p1.vx);
      }
      strikeBall(state.p1, state.ball, sport.name, Boolean(keys['Space']));

      if (state.vsBot) {
        const goalX = Math.max(canvas.width * 0.55, state.ball.x + 22);
        const goalY = state.ball.y;
        state.p2.vx += Math.sign(goalX - state.p2.x) * 0.42;
        state.p2.vy += Math.sign(goalY - state.p2.y) * 0.42;
        const botStrike = Math.hypot(state.ball.x - state.p2.x, state.ball.y - state.p2.y) < 42;
        strikeBall(state.p2, state.ball, sport.name, botStrike);
      } else {
        const ix2 = (keys['ArrowRight'] ? 1 : 0) - (keys['ArrowLeft'] ? 1 : 0);
        const iy2 = (keys['ArrowDown'] ? 1 : 0) - (keys['ArrowUp'] ? 1 : 0);
        state.p2.vx += ix2 * accel * dt * 60 * 0.016;
        state.p2.vy += iy2 * accel * dt * 60 * 0.016;
        strikeBall(state.p2, state.ball, sport.name, Boolean(keys['Enter']));
      }
      state.p2.vx *= damping;
      state.p2.vy *= damping;
      state.p2.x = Math.max(18, Math.min(canvas.width - 18, state.p2.x + state.p2.vx));
      state.p2.y = Math.max(18, Math.min(canvas.height - 18, state.p2.y + state.p2.vy));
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

      state.ball.x += state.ball.vx;
      state.ball.y += state.ball.vy;
      state.ball.vx *= Math.pow(sport.friction, dt * 60);
      state.ball.vy *= Math.pow(sport.friction, dt * 60);
      state.ball.spin += (state.ball.vx + state.ball.vy) * 0.04;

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
  // 4. GAME 2: HALLWAY STUNT DUMMY (3 Winnable Levels)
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
        levelIdx: 0,
        completedLevels: 0,
        points: 0,
        aimAngle: -0.62,
        power: 12.5,
        fireLatch: false,
        status: 'AIM',
        dummy: null,
        pad: null,
        fan: null,
        target: null
      };
      loadStuntLevel(s, 0);
      return s;
    },

    update(state, dt, canvas) {
      if (!state.dummy.flying) {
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
      if (keys['KeyA']) d.va -= 0.022;
      if (keys['KeyD']) d.va += 0.022;

      d.vy += 20.5 * dt;
      d.x += d.vx * 60 * dt;
      d.y += d.vy * 60 * dt;
      d.angle += d.va * 60 * dt;
      state.points += Math.abs(d.va) * 14;

      if (state.pad && d.x > state.pad.x && d.x < state.pad.x + state.pad.w && d.y + 12 > state.pad.y && d.y < state.pad.y + state.pad.h && d.vy > 0) {
        d.vy = -11.5;
        d.vx *= 1.08;
        d.va += 0.22;
        state.points += 150;
      }

      if (state.fan && Math.hypot(d.x - state.fan.x, d.y - state.fan.y) < state.fan.r + 18) {
        d.vy -= 0.95;
        d.vx += 0.55;
        d.va += 0.12;
        state.points += 25;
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
      ctx.fillText(`W/S: Angle | Up/Down: Power (${state.power.toFixed(1)}) | Space: Launch | A/D: Spin | ${state.status}`, 14, 40);
    }
  });

  window.MythosGameEngine = Engine;
})();
