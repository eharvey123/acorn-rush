import * as THREE from 'three/webgpu';
import { SoundEngine } from './game/audio';
import { createGameMaterials } from './game/materials';
import { NutManager } from './game/nuts';
import { ParticleSystem } from './game/particles';
import { SquirrelPlayer } from './game/player';
import { RivalManager } from './game/rivals';
import { NUT_SPECS, type CompetitorScore, type GameStats, type NutKind } from './game/types';
import { buildRuralBackyardWorld } from './game/world';

type GamePhase = 'title' | 'playing' | 'paused' | 'results';

const NUT_EMOJI: Record<NutKind, string> = {
  acorn: '🌰',
  hazelnut: '🥜',
  walnut: '🪵',
  golden: '✨',
};

async function initGame() {
  const mount = document.getElementById('canvas-mount')!;
  const hud = document.getElementById('hud')!;
  const titleScreen = document.getElementById('title-screen')!;
  const pauseScreen = document.getElementById('pause-screen')!;
  const resultsScreen = document.getElementById('results-screen')!;

  const rendererBadge = document.getElementById('renderer-badge')!;
  const rendererLabel = document.getElementById('renderer-label')!;
  const titleGpuPill = document.getElementById('title-gpu-pill')!;

  const leaderboardList = document.getElementById('leaderboard-list')!;
  const timerBox = document.getElementById('timer-box')!;
  const timerValue = document.getElementById('timer-value')!;
  const nestCompass = document.getElementById('nest-compass')!;
  const compassArrow = document.getElementById('compass-arrow')!;
  const compassText = document.getElementById('compass-text')!;
  const eventBanner = document.getElementById('event-banner')!;
  const crosshair = document.getElementById('crosshair')!;
  const floatingFeedback = document.getElementById('floating-feedback')!;
  const moveStatePill = document.getElementById('move-state-pill')!;
  const chatterPill = document.getElementById('chatter-pill')!;
  const staminaFill = document.getElementById('stamina-fill')!;
  const contextPrompt = document.getElementById('context-prompt')!;
  const controlsBar = document.getElementById('controls-bar')!;
  const pouchCount = document.getElementById('pouch-count')!;
  const pouchSlots = document.getElementById('pouch-slots')!;
  const stashScore = document.getElementById('stash-score')!;

  const muteBtn = document.getElementById('mute-btn')!;
  const helpBtn = document.getElementById('help-btn')!;
  const startBtn = document.getElementById('start-btn')!;
  const resumeBtn = document.getElementById('resume-btn')!;
  const restartBtn = document.getElementById('restart-btn')!;
  const playAgainBtn = document.getElementById('play-again-btn')!;
  const backTitleBtn = document.getElementById('back-title-btn')!;

  // 1. Initialize Three.js WebGPU Renderer (uses native WebGPU on supported browsers, seamless WebGL2 fallback otherwise)
  const renderer = new THREE.WebGPURenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  mount.appendChild(renderer.domElement);

  await renderer.init();

  const isWebGPU = Boolean((renderer.backend as { isWebGPUBackend?: boolean })?.isWebGPUBackend);
  if (isWebGPU) {
    rendererLabel.textContent = 'WebGPU Active';
    titleGpuPill.textContent = 'WebGPU Active';
  } else {
    rendererBadge.classList.add('fallback');
    rendererLabel.textContent = 'WebGL2 Fallback';
    titleGpuPill.textContent = 'WebGL2 Fallback';
  }

  // 2. Scene, Sunlit Crisp Autumn Lighting & Golden-Hour Atmosphere
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0xe6dcc8, 0.0046);

  const camera = new THREE.PerspectiveCamera(74, window.innerWidth / window.innerHeight, 0.06, 280);
  scene.add(camera);

  const ambientLight = new THREE.AmbientLight(0xfff0d6, 0.62);
  scene.add(ambientLight);

  const hemiLight = new THREE.HemisphereLight(0xd2ebff, 0x8f7349, 1.35);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xffe8be, 2.7);
  sunLight.position.set(34, 40, 42);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.width = 2048;
  sunLight.shadow.mapSize.height = 2048;
  sunLight.shadow.camera.near = 6;
  sunLight.shadow.camera.far = 125;
  const shadowExtent = 44;
  sunLight.shadow.camera.left = -shadowExtent;
  sunLight.shadow.camera.right = shadowExtent;
  sunLight.shadow.camera.top = shadowExtent;
  sunLight.shadow.camera.bottom = -shadowExtent;
  sunLight.shadow.bias = -0.0005;
  scene.add(sunLight);

  // Subtle warm fill light from the house porch side
  const porchGlow = new THREE.PointLight(0xffbe66, 2.2, 16, 1.4);
  porchGlow.position.set(0, 3.0, -16.5);
  scene.add(porchGlow);

  // 3. Build WebGPU TSL Materials, Rural Backyard World, Audio, Particles, Player, Nuts & Rivals
  const mats = createGameMaterials();
  const world = buildRuralBackyardWorld(scene, mats);
  const audio = new SoundEngine();
  const particles = new ParticleSystem(scene);
  const player = new SquirrelPlayer(camera, world, mats, audio, particles, renderer.domElement);
  const nutManager = new NutManager(scene, world, mats);
  const rivalManager = new RivalManager(scene, world, nutManager, particles);

  // 4. Game State & Statistics
  let phase: GamePhase = 'title';
  let roundDuration = 180;
  let timeRemaining = roundDuration;
  let lastUrgentSecond = 11;
  let controlsVisible = true;
  let bannerOverride: { text: string; timer: number } | null = null;
  let stats: GameStats = createEmptyStats();

  function createEmptyStats(): GameStats {
    return {
      collectedByKind: { acorn: 0, hazelnut: 0, walnut: 0, golden: 0 },
      stashedByKind: { acorn: 0, hazelnut: 0, walnut: 0, golden: 0 },
      biggestSingleStash: 0,
      rivalsSpooked: 0,
      treesClimbed: new Set<string>(),
    };
  }

  function showFloatingText(text: string) {
    const el = document.createElement('div');
    el.className = 'float-msg';
    el.textContent = text;
    floatingFeedback.appendChild(el);
    window.setTimeout(() => el.remove(), 1100);
  }

  function flashBanner(text: string, duration = 3.2) {
    bannerOverride = { text, timer: duration };
  }

  // Wire callbacks
  player.onTreeClimbed = (treeId) => {
    stats.treesClimbed.add(treeId);
  };

  player.onChatter = (origin) => {
    const res = rivalManager.handlePlayerChatter(origin);
    if (res.spookedCount > 0) {
      stats.rivalsSpooked += res.spookedCount;
      showFloatingText(res.droppedNut ? 'Spooked! Nut Dropped!' : 'Rival Spooked!');
      flashBanner(
        res.droppedNut
          ? 'Nice chatter! You startled a rival into dropping a nut!'
          : 'You startled a rival squirrel!',
        2.6
      );
    }
  };

  nutManager.onGoldenSpawned = () => {
    audio.playGoldenSpawn();
  };

  // Start / Restart / Pause / Resume Flow
  function requestLock() {
    if (typeof renderer.domElement.requestPointerLock === 'function') {
      try {
        const res = renderer.domElement.requestPointerLock() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') {
          res.catch(() => {
            // Pointer lock unavailable (e.g. embedded/headless view); drag-look & arrow keys remain active
          });
        }
      } catch {
        // Fallback drag-look / arrow keys remain usable
      }
    }
  }

  function startNewRound() {
    audio.unlock();
    stats = createEmptyStats();
    timeRemaining = roundDuration;
    lastUrgentSecond = 11;
    bannerOverride = null;

    player.reset();
    nutManager.reset();
    rivalManager.reset();

    phase = 'playing';
    titleScreen.classList.add('hidden');
    pauseScreen.classList.add('hidden');
    resultsScreen.classList.add('hidden');
    hud.classList.remove('hidden');

    requestLock();
    flashBanner('Forage nuts, climb your Grand Home Oak, and stash them in your nest!', 4.2);
  }

  function pauseRound() {
    if (phase !== 'playing') return;
    phase = 'paused';
    pauseScreen.classList.remove('hidden');
    if (document.pointerLockElement === renderer.domElement) {
      document.exitPointerLock?.();
    }
  }

  function resumeRound() {
    if (phase !== 'paused') return;
    audio.unlock();
    phase = 'playing';
    pauseScreen.classList.add('hidden');
    requestLock();
  }

  function finishRound() {
    phase = 'results';
    if (document.pointerLockElement === renderer.domElement) {
      document.exitPointerLock?.();
    }

    const playerScore: CompetitorScore = {
      id: 'player',
      name: 'You',
      color: '#f5c14d',
      isPlayer: true,
      stashedPoints: player.stashedPoints,
      stashedCount: player.stashedCount,
      carryingCount: player.carrying.length,
      carryingPoints: player.getCarryingPoints(),
    };
    const standings = rivalManager.getScores(playerScore);
    const rank = standings.findIndex((s) => s.isPlayer) + 1;
    const won = rank === 1;
    audio.playRoundFinish(won);

    const badge = document.getElementById('results-badge')!;
    const title = document.getElementById('results-title')!;
    const subtitle = document.getElementById('results-subtitle')!;
    const standingsEl = document.getElementById('results-standings')!;
    const breakdownEl = document.getElementById('results-breakdown')!;

    badge.textContent = won ? 'AUTUMN CHAMPION' : `FINISHED #${rank}`;
    title.textContent = won
      ? 'Your Nest Is Overflowing!'
      : `${standings[0].name} Won the Hoard!`;
    subtitle.textContent = won
      ? `You out-foraged every rival squirrel with ${player.stashedPoints} pts stashed away for winter!`
      : `You stashed ${player.stashedPoints} pts — just ${Math.max(1, standings[0].stashedPoints - player.stashedPoints)} pts behind ${standings[0].name}.`;

    const medals = ['🥇', '🥈', '🥉', '4️⃣'];
    standingsEl.innerHTML = standings
      .map(
        (s, idx) => `
        <div class="result-row ${s.isPlayer ? 'is-player' : ''}">
          <span>${medals[idx] ?? idx + 1} <strong style="color:${s.color}">${s.name}</strong></span>
          <span>${s.stashedCount} nuts · <strong>${s.stashedPoints} pts</strong></span>
        </div>`
      )
      .join('');

    breakdownEl.innerHTML = `
      <div class="stat-tile"><span>Acorns Stashed</span><strong>${stats.stashedByKind.acorn}</strong></div>
      <div class="stat-tile"><span>Hazelnuts</span><strong>${stats.stashedByKind.hazelnut}</strong></div>
      <div class="stat-tile"><span>Black Walnuts</span><strong>${stats.stashedByKind.walnut}</strong></div>
      <div class="stat-tile"><span>Golden Acorns</span><strong>${stats.stashedByKind.golden}</strong></div>
      <div class="stat-tile"><span>Best Single Stash</span><strong>+${stats.biggestSingleStash} pts</strong></div>
      <div class="stat-tile"><span>Rivals Spooked</span><strong>${stats.rivalsSpooked}</strong></div>
    `;

    hud.classList.add('hidden');
    resultsScreen.classList.remove('hidden');
  }

  // UI Event Listeners
  document.querySelectorAll<HTMLButtonElement>('.dur-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.dur-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      roundDuration = Number(btn.dataset.seconds) || 180;
    });
  });

  startBtn.addEventListener('click', startNewRound);
  resumeBtn.addEventListener('click', resumeRound);
  restartBtn.addEventListener('click', startNewRound);
  playAgainBtn.addEventListener('click', startNewRound);
  backTitleBtn.addEventListener('click', () => {
    phase = 'title';
    resultsScreen.classList.add('hidden');
    titleScreen.classList.remove('hidden');
  });

  muteBtn.addEventListener('click', () => {
    audio.unlock();
    const muted = audio.toggleMute();
    muteBtn.textContent = muted ? '🔇' : '🔊';
  });

  helpBtn.addEventListener('click', () => {
    controlsVisible = !controlsVisible;
    controlsBar.classList.toggle('hidden', !controlsVisible);
  });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyM') {
      audio.unlock();
      const muted = audio.toggleMute();
      muteBtn.textContent = muted ? '🔇' : '🔊';
    } else if (e.code === 'KeyH') {
      controlsVisible = !controlsVisible;
      controlsBar.classList.toggle('hidden', !controlsVisible);
    } else if (e.code === 'Escape' && phase === 'playing') {
      pauseRound();
    }
  });

  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement !== renderer.domElement && phase === 'playing') {
      pauseRound();
    }
  });

  renderer.domElement.addEventListener('click', () => {
    if (phase === 'playing' && document.pointerLockElement !== renderer.domElement) {
      requestLock();
    }
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // 5. Player Nut Pickup & Nest Stashing Logic
  function checkPlayerNutInteractions() {
    const playerCenter = player.position.clone().add(new THREE.Vector3(0, 0.25, 0));
    let nutNearby = false;

    // Auto-collect nuts when scurrying close (generous, tactile feel!)
    if (player.canCarryMore()) {
      for (let i = nutManager.nuts.length - 1; i >= 0; i--) {
        const nut = nutManager.nuts[i];
        const dist = playerCenter.distanceTo(nut.position);
        if (dist < 1.9) nutNearby = true;
        if (dist < 1.05) {
          const grabbed = nutManager.collectNut(nut.id);
          if (grabbed && player.addCarriedNut(grabbed.kind)) {
            stats.collectedByKind[grabbed.kind]++;
            audio.playNutPickup(player.carrying.length, grabbed.kind === 'golden');
            particles.emitNutSparkle(grabbed.position, grabbed.kind === 'golden');
            showFloatingText(
              `+${grabbed.points} ${NUT_SPECS[grabbed.kind].label}${grabbed.kind === 'golden' ? '!' : ''}`
            );
            if (!player.canCarryMore()) break;
          }
        }
      }
    }

    // Stash carried nuts when reaching your cozy nest up in the Grand Home Oak!
    const nest = world.playerNest;
    const distToNest = playerCenter.distanceTo(nest.position);
    if (distToNest < nest.radius + 1.2 && player.carrying.length > 0) {
      const deposited = player.clearCarriedNuts();
      const haulPoints = deposited.reduce((sum, k) => sum + NUT_SPECS[k].points, 0);
      player.stashedCount += deposited.length;
      player.stashedPoints += haulPoints;
      if (haulPoints > stats.biggestSingleStash) {
        stats.biggestSingleStash = haulPoints;
      }

      for (const kind of deposited) {
        stats.stashedByKind[kind]++;
        nutManager.addVisualStashToNest(nest, kind);
      }

      const fullCombo = deposited.length >= 4;
      if (fullCombo) {
        player.triggerZoomies(3.6);
        flashBanner(`FULL-CHEEK STASH (+${haulPoints} pts)! Zoomies Speed Boost!`, 3.0);
      }

      audio.playStashDeposit(deposited.length, fullCombo);
      particles.emitNutSparkle(nest.position.clone().add(new THREE.Vector3(0, 0.4, 0)), true);
      showFloatingText(`STASHED +${haulPoints} pts!`);
    }

    crosshair.classList.toggle('active', nutNearby || (distToNest < nest.radius + 2.2 && player.carrying.length > 0));
  }

  // 6. HUD Synchronization (throttled text rebuilds for silky FPS)
  let hudTimer = 0;
  function updateHud(dt: number) {
    hudTimer += dt;
    const snap = player.getHudSnapshot();

    // Fast smooth updates (stamina, compass arrow)
    staminaFill.style.width = `${Math.round(snap.stamina * 100)}%`;
    const deg = THREE.MathUtils.radToDeg(snap.nestBearingRad);
    compassArrow.style.transform = `rotate(${deg.toFixed(1)}deg)`;

    if (hudTimer < 0.08) return;
    hudTimer = 0;

    // Timer display
    const secs = Math.max(0, Math.ceil(timeRemaining));
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    timerValue.textContent = `${m}:${s.toString().padStart(2, '0')}`;
    timerBox.classList.toggle('urgent', secs <= 15);

    // Compass text & highlight when carrying nuts
    const elevHint =
      snap.nestElevationDelta > 1.8
        ? ' ↑ UP'
        : snap.nestElevationDelta < -1.8
        ? ' ↓ DOWN'
        : '';
    compassText.textContent = `Your Nest · ${Math.round(snap.nestDistance)}m${elevHint}`;
    nestCompass.classList.toggle('highlight', snap.carrying.length > 0);

    // Event banner (override or Golden Acorn spawn)
    const bannerMsg = bannerOverride ? bannerOverride.text : nutManager.getGoldenAnnouncement();
    if (bannerMsg) {
      eventBanner.textContent = bannerMsg;
      eventBanner.classList.remove('hidden');
    } else {
      eventBanner.classList.add('hidden');
    }

    // Move state pill & chatter readiness
    const stateLabels = {
      ground: 'SCURRYING',
      air: 'LEAPING',
      climbing: 'CLIMBING BARK',
      gliding: 'TAIL GLIDING',
    };
    moveStatePill.textContent = stateLabels[snap.moveState];
    moveStatePill.className = `state-pill ${snap.moveState}`;

    if (snap.chatterCooldown <= 0.05) {
      chatterPill.textContent = 'F / RMB: Chatter Ready';
      chatterPill.className = 'chatter-pill ready';
    } else {
      chatterPill.textContent = `Chatter ${snap.chatterCooldown.toFixed(1)}s`;
      chatterPill.className = 'chatter-pill';
    }

    // Context prompt
    if (snap.activePrompt) {
      contextPrompt.textContent = snap.activePrompt;
      contextPrompt.classList.remove('hidden');
    } else {
      contextPrompt.classList.add('hidden');
    }

    // Cheek Pouch visual slots
    pouchCount.textContent = `${snap.carrying.length} / ${snap.maxCarry}`;
    let slotsHtml = '';
    for (let i = 0; i < snap.maxCarry; i++) {
      const kind = snap.carrying[i];
      if (kind) {
        const pts = NUT_SPECS[kind].points;
        slotsHtml += `<div class="pouch-slot filled ${kind === 'golden' ? 'golden' : ''}">${NUT_EMOJI[kind]}<small>+${pts}</small></div>`;
      } else {
        slotsHtml += `<div class="pouch-slot"></div>`;
      }
    }
    pouchSlots.innerHTML = slotsHtml;
    stashScore.textContent = `${player.stashedPoints} pts`;

    // Live Leaderboard
    const scores = rivalManager.getScores({
      id: 'player',
      name: 'You',
      color: '#f5c14d',
      isPlayer: true,
      stashedPoints: player.stashedPoints,
      stashedCount: player.stashedCount,
      carryingCount: player.carrying.length,
      carryingPoints: player.getCarryingPoints(),
    });
    leaderboardList.innerHTML = scores
      .map(
        (c, idx) => `
        <div class="lb-row ${c.isPlayer ? 'is-player' : ''}">
          <span class="lb-left">
            <span class="lb-dot" style="background:${c.color}"></span>
            <span>${idx === 0 && c.stashedPoints > 0 ? '👑 ' : ''}${c.name}</span>
          </span>
          <span class="lb-score">${c.stashedPoints}</span>
        </div>`
      )
      .join('');
  }

  // 7. Main WebGPU Animation Loop
  let prevTime = performance.now();
  let elapsed = 0;

  // Populate initial world nuts so the title screen scenic flyover looks rich & alive!
  nutManager.reset();

  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const dt = Math.min(0.05, (now - prevTime) / 1000);
    prevTime = now;
    elapsed += dt;

    world.updateAtmosphere(dt, elapsed);
    particles.update(dt);
    nutManager.update(dt, elapsed, phase === 'playing');

    if (phase === 'title' || phase === 'results') {
      player.setViewmodelVisible(false);
      // Gentle scenic golden-hour orbit framing the rural farmhouse, wrap-around porch, Grand Home Oak, and autumn yard!
      const angle = 0.62 + Math.sin(elapsed * 0.16) * 0.58;
      const r = 21.0;
      camera.position.set(
        Math.sin(angle) * r,
        7.0 + Math.sin(elapsed * 0.3) * 0.8,
        14.0 + Math.cos(angle) * 6.5
      );
      camera.lookAt(0.0, 3.6, -13.5);
    } else if (phase === 'playing') {
      player.setViewmodelVisible(true);
      if (bannerOverride) {
        bannerOverride.timer -= dt;
        if (bannerOverride.timer <= 0) bannerOverride = null;
      }

      timeRemaining -= dt;
      const ceilSec = Math.ceil(timeRemaining);
      if (ceilSec <= 10 && ceilSec > 0 && ceilSec < lastUrgentSecond) {
        lastUrgentSecond = ceilSec;
        audio.playCountdownTick(false);
      }

      player.update(dt, true);
      checkPlayerNutInteractions();
      rivalManager.update(dt, true);
      audio.updateAmbience(dt, player.moveState === 'gliding');
      updateHud(dt);

      if (timeRemaining <= 0) {
        timeRemaining = 0;
        audio.playCountdownTick(true);
        finishRound();
      }
    }

    renderer.render(scene, camera);
  });
}

initGame().catch((err) => {
  console.error('Acorn Rush failed to initialize:', err);
  const label = document.getElementById('renderer-label');
  if (label) label.textContent = 'Renderer Error';
});
