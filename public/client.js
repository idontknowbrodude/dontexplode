import * as THREE from "/vendor/three/three.module.js";

const $ = (selector) => document.querySelector(selector);
const screens = { home: $("#home-screen"), customize: $("#customize-screen"), game: $("#game-screen") };
const state = {
  user: null,
  authMode: "login",
  selectedLook: "mint",
  currentScreen: "home",
  gameMode: "solo",
  gameStatus: "lobby",
  pendingGameMode: null,
  gameGeneration: 0,
  map: "maze",
  tutorial: false,
  tutorialStep: 0,
  socket: null,
  scene: null,
  camera: null,
  renderer: null,
  world: null,
  player: null,
  remotePlayers: new Map(),
  multiplayerNpcs: new Map(),
  localAvatar: null,
  npcs: [],
  lights: [],
  keys: new Set(),
  yaw: -Math.PI / 2,
  pitch: 0,
  velocityY: 0,
  velocityX: 0,
  velocityZ: 0,
  verticalOffset: 0,
  headBobPhase: 0,
  headBobOffset: 0,
  lastFootstepBeat: 0,
  landingKick: 0,
  viewmodel: null,
  currentFov: 76,
  onGround: true,
  bombHolder: null,
  timeLeft: 21,
  round: 1,
  lastTick: 0,
  lastUpdate: 0,
  lastBeep: 0,
  audio: null,
  running: false,
  paused: false,
  exploding: false,
  roundResolving: false,
  cameraMode: "first-person",
  mouseFree: false,
  ragdoll: null,
  previousBombHolder: null,
  lastWallHit: 0
};

const MAPS = {
  maze: [
    "#############",
    "#.....#.....#",
    "#.###.#.###.#",
    "#...#...#...#",
    "###.#####.###",
    "#...#...#...#",
    "#.###.#.###.#",
    "#.....#.....#",
    "#.###.###.###",
    "#...#...#...#",
    "###.###.###.#",
    "#...........#",
    "#############"
  ],
  office: [
    "#############",
    "#.....#.....#",
    "#.....#.....#",
    "#...........#",
    "#.##..#..##.#",
    "#.....#.....#",
    "#.....#.....#",
    "#...........#",
    "#.##..#..##.#",
    "#.....#.....#",
    "#.....#.....#",
    "#...........#",
    "#############"
  ]
};

const LOOKS = ["mint", "coral", "violet", "sunshine", "sky"];
const LOOK_COLORS = { mint: 0xb7e269, coral: 0xff806b, violet: 0xb49bff, sunshine: 0xf3d961, sky: 0x79c7ed };

function toast(message) {
  const element = $("#toast");
  element.textContent = message;
  element.classList.remove("hidden");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => element.classList.add("hidden"), 2500);
}

function updateEmoteAnimations(delta, timestamp) {
  const avatars = [...state.remotePlayers.values(), ...state.multiplayerNpcs.values(), ...state.npcs];
  if (state.localAvatar?.visible) avatars.push(state.localAvatar);
  avatars.forEach((avatar) => {
    if (avatar.userData.targetPosition) {
      const target = avatar.userData.targetPosition;
      const distance = Math.hypot(target.x - avatar.position.x, target.y - avatar.position.y, target.z - avatar.position.z);
      avatar.userData.moveTarget = Math.min(1, distance * 1.8);
      const blend = 1 - Math.exp(-13 * delta);
      avatar.position.lerp(target, blend);
      const angleDelta = Math.atan2(
        Math.sin(avatar.userData.targetYaw - avatar.rotation.y),
        Math.cos(avatar.userData.targetYaw - avatar.rotation.y)
      );
      avatar.rotation.y += angleDelta * blend;
    }
    if (avatar.userData.ragdoll) {
      avatar.rotation.z = Math.sin(timestamp * .012 + avatar.position.x) * .38;
      avatar.rotation.x = Math.cos(timestamp * .01 + avatar.position.z) * .3;
      avatar.userData.torso.rotation.x = Math.sin(timestamp * .015) * .3;
      avatar.userData.leftArm.rotation.z = -.8 + Math.sin(timestamp * .016) * .55;
      avatar.userData.rightArm.rotation.z = .8 + Math.cos(timestamp * .014) * .55;
      avatar.userData.leftLeg.rotation.x = -.35 + Math.sin(timestamp * .013) * .35;
      avatar.userData.rightLeg.rotation.x = .35 + Math.cos(timestamp * .017) * .35;
      return;
    }

    const active = avatar.userData.emote === "wave" || avatar.userData.emote === "dance";
    avatar.userData.moveAmount += ((avatar.userData.moveTarget || 0) - avatar.userData.moveAmount) * Math.min(1, delta * 9);
    if (avatar.userData.moveAmount > .03) avatar.userData.gaitPhase += delta * (5.5 + avatar.userData.moveAmount * 7);
    const gait = Math.sin(avatar.userData.gaitPhase) * .55 * avatar.userData.moveAmount;
    if (avatar.userData.leftLeg) avatar.userData.leftLeg.rotation.x = gait;
    if (avatar.userData.rightLeg) avatar.userData.rightLeg.rotation.x = -gait;
    if (avatar.userData.leftArm) avatar.userData.leftArm.rotation.x = -gait * .55;
    if (avatar.userData.rightArm) avatar.userData.rightArm.rotation.x = gait * .55;
    if (avatar.userData.leftArm) avatar.userData.leftArm.rotation.z = active && avatar.userData.emote === "wave"
      ? -.15 + Math.sin(timestamp * .018) * .78
      : -.08;
    if (avatar.userData.rightArm) avatar.userData.rightArm.rotation.z = active && avatar.userData.emote === "dance"
      ? .15 + Math.sin(timestamp * .012) * .8
      : .08;
    if (avatar.userData.torso && active && avatar.userData.emote === "dance") {
      avatar.userData.torso.rotation.z = Math.sin(timestamp * .01) * .1;
    } else if (avatar.userData.torso) avatar.userData.torso.rotation.z = 0;
    if (active && avatar.userData.emote === "dance") avatar.rotation.z = Math.sin(timestamp * .01) * .12;
    else if (!avatar.userData.exploding) avatar.rotation.z = 0;
  });
}

async function api(url, method = "GET", data) {
  const response = await fetch(url, {
    method,
    headers: data ? { "Content-Type": "application/json" } : {},
    body: data ? JSON.stringify(data) : undefined
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Something went wrong. Please try again.");
  return result;
}

function setScreen(name) {
  Object.entries(screens).forEach(([key, element]) => element.classList.toggle("hidden", key !== name));
  state.currentScreen = name;
}

function updateAccountUI() {
  $("#account-label").textContent = state.user ? state.user.email : "PLAY AS GUEST";
  $("#account-button").classList.toggle("hidden", Boolean(state.user));
  $("#logout-button").classList.toggle("hidden", !state.user);
  $("#custom-user").textContent = state.user ? state.user.email : "GUEST LOOK";
  if (state.user?.character && LOOKS.includes(state.user.character)) setLook(state.user.character, false);
}

function setLook(look, markChoice = true) {
  if (!LOOKS.includes(look)) return;
  state.selectedLook = look;
  document.querySelectorAll(".look-option").forEach((option) => option.classList.toggle("selected", option.dataset.look === look));
  const preview = $("#preview-character");
  preview.className = `preview-character look-${look}`;
  if (markChoice) $("#save-look").textContent = "SAVE MY LOOK ↗";
}

function openAuth(mode = "login") {
  setAuthMode(mode);
  $("#auth-modal").classList.remove("hidden");
  $("#email-input").focus();
}

function setAuthMode(mode) {
  state.authMode = mode;
  const register = mode === "register";
  $("#login-tab").classList.toggle("active", !register);
  $("#register-tab").classList.toggle("active", register);
  $("#auth-submit").innerHTML = register ? "MAKE MY ACCOUNT <span>↗</span>" : "LET ME IN <span>↗</span>";
  $("#auth-title").innerHTML = register ? "JOIN THE<br><span>BLAST ZONE.</span>" : "WELCOME<br><span>BACK.</span>";
  $("#auth-description").textContent = register ? "One account. Every free look. A fresh way to panic." : "Log in to find a multiplayer round.";
  $("#password-input").setAttribute("autocomplete", register ? "new-password" : "current-password");
  $("#auth-error").textContent = "";
}

function selectedMap() {
  return $("#map-select").value === "office" ? "office" : "maze";
}

async function startGame(mode, { tutorial = false } = {}) {
  if (mode === "multi" && !state.user) {
    state.pendingGameMode = mode;
    openAuth("register");
    toast("Create a free account to play multiplayer.");
    return;
  }
  state.pendingGameMode = null;
  state.gameMode = mode;
  state.gameStatus = "lobby";
  state.gameGeneration += 1;
  const generation = state.gameGeneration;
  state.map = selectedMap();
  state.tutorial = tutorial;
  state.tutorialStep = 0;
  state.bombHolder = null;
  state.timeLeft = 0;
  state.exploding = false;
  state.roundResolving = false;
  state.cameraMode = "first-person";
  state.mouseFree = false;
  state.ragdoll = null;
  state.lastWallHit = 0;
  state.round = 0;
  state.running = true;
  state.paused = false;
  state.lastTick = 0;
  ensureAudio();
  state.remotePlayers.clear();
  state.multiplayerNpcs.clear();
  $("#map-name").textContent = state.map === "office" ? "OFFICE AFTER HOURS" : "THE BACKROOMS";
  $("#room-label").textContent = mode === "multi" ? "WAITING FOR ROUND" : "SOLO LOBBY";
  $("#round-number").textContent = "--";
  $("#explosion-overlay").classList.add("hidden");
  $("#pause-overlay").classList.add("hidden");
  $("#bomb-hud").classList.add("not-holder");
  $("#mouse-free-hint").classList.add("hidden");
  $("#game-message").textContent = "WAITING FOR THE ROUND TO START";
  $("#lobby-overlay").classList.remove("hidden");
  $("#lobby-start").disabled = false;
  $("#lobby-start").innerHTML = "START ROUND <span>▶</span>";
  $("#lobby-map-label").textContent = state.map === "office" ? "OFFICE AFTER HOURS" : "THE BACKROOMS";
  $("#lobby-description").textContent = mode === "multi"
    ? "Everyone's safe here. Start when your crew is ready."
    : "Take a breath. The bomb hasn't been handed out yet.";
  $("#lobby-hint").textContent = mode === "multi"
    ? "Any player can start the round. The bomb holder is chosen at random."
    : "The bomb holder is chosen at random when you start.";
  $("#lobby-start").classList.toggle("hidden", mode === "multi");
  $("#lobby-leave").textContent = "BACK TO MAIN MENU";
  $("#tutorial-card").classList.add("hidden");
  setScreen("game");
  createWorld();
  state.localAvatar = createAvatar(state.user?.character || "mint", state.user?.email?.split("@")[0] || "YOU");
  state.localAvatar.visible = false;
  state.localAvatar.userData.isLocal = true;
  state.localAvatar.userData.targetPosition = state.localAvatar.position.clone();
  state.localAvatar.userData.targetYaw = state.yaw;
  state.scene.add(state.localAvatar);
  if (mode === "multi") connectMultiplayer();
  else {
    spawnNPCs();
    renderLobbyRoster([
      { id: "self", name: state.user?.email?.split("@")[0] || "YOU", character: state.user?.character || "mint", local: true },
      ...state.npcs.map((npc, index) => ({ id: `npc-${index}`, name: npc.userData.name, character: ["coral", "violet", "sunshine", "sky"][index], npc: true }))
    ]);
  }
  requestAnimationFrame((timestamp) => gameFrame(timestamp, generation));
  $("#game-world").addEventListener("click", requestPointerLock);
}

function requestPointerLock() {
  if (state.running && state.gameStatus === "playing" && !state.paused && !state.mouseFree && document.pointerLockElement !== $("#game-world")) {
    state.mouseFree = false;
    $("#mouse-free-hint").classList.add("hidden");
    ensureAudio();
    $("#game-world").requestPointerLock?.();
  }
}

function renderLobbyRoster(entries = []) {
  const roster = $("#lobby-roster");
  roster.replaceChildren();
  entries.forEach((entry) => {
    const item = document.createElement("div");
    item.className = "lobby-roster-item";
    const dot = document.createElement("i");
    dot.style.backgroundColor = `#${(LOOK_COLORS[entry.character] || LOOK_COLORS.mint).toString(16).padStart(6, "0")}`;
    dot.setAttribute("aria-hidden", "true");
    const name = document.createElement("b");
    name.textContent = entry.name || "PLAYER";
    const type = document.createElement("small");
    type.textContent = entry.local ? "YOU" : entry.npc ? "NPC" : "PLAYER";
    item.append(dot, name, type);
    roster.append(item);
  });
  $("#lobby-player-count").textContent = `${entries.length} ${entries.length === 1 ? "PLAYER" : "PLAYERS"}`;
}

function beginRound() {
  if (state.gameStatus !== "lobby") return;
  if (state.gameMode === "multi") {
    $("#lobby-start").disabled = true;
    $("#lobby-start").textContent = "STARTING...";
    state.socket?.emit("game:start");
    return;
  }
  state.round += 1;
  state.gameStatus = "playing";
  state.timeLeft = 19 + Math.random() * 8;
  const possibleHolders = ["self", ...state.npcs.map((_, index) => `npc-${index}`)];
  state.bombHolder = possibleHolders[Math.floor(Math.random() * possibleHolders.length)];
  $("#round-number").textContent = String(state.round).padStart(2, "0");
  $("#lobby-overlay").classList.add("hidden");
  $("#game-message").textContent = "CLICK TO LOCK IN · THEN DON'T GET BOOMED";
  updateBombUI();
  if (state.tutorial) showTutorialStep();
  ensureAudio();
}

function ensureAudio() {
  if (!state.audio) state.audio = new (window.AudioContext || window.webkitAudioContext)();
  if (state.audio.state === "suspended") state.audio.resume();
}

function connectMultiplayer() {
  if (!window.io) {
    toast("Multiplayer could not connect. Please refresh and try again.");
    return;
  }
  const socket = window.io({ autoConnect: true });
  state.socket = socket;
  socket.on("connect", () => {
    socket.emit("queue:join", { map: state.map }, (result) => {
      $("#room-label").textContent = `ROOM ${result.roomId}`;
      $("#game-message").textContent = "WAITING IN THE LOBBY. NO ONE HAS THE BOMB YET.";
    });
  });
  socket.on("connect_error", () => {
    $("#game-message").textContent = "COULDN'T JOIN. CHECK YOUR CONNECTION AND LOG IN AGAIN.";
  });
  socket.on("game:joined", ({ roomId, spawn }) => {
    $("#room-label").textContent = `ROOM ${roomId}`;
    if (spawn && state.camera) {
      state.camera.position.set(spawn.x, 1.63, spawn.z);
      state.localAvatar?.position.set(spawn.x, 0, spawn.z);
      if (state.localAvatar?.userData.targetPosition) state.localAvatar.userData.targetPosition.set(spawn.x, 0, spawn.z);
    }
  });
  socket.on("game:state", (gameState) => {
    state.timeLeft = gameState.secondsLeft;
    state.gameStatus = gameState.status || state.gameStatus;
    state.round = gameState.round || 0;
    $("#round-number").textContent = String(state.round).padStart(2, "0");
    state.previousBombHolder = state.bombHolder;
    state.bombHolder = gameState.holderId === socket.id ? "self" : gameState.holderId;
    if (state.gameStatus === "playing") {
      $("#lobby-overlay").classList.add("hidden");
      $("#game-message").textContent = document.pointerLockElement === $("#game-world")
        ? "FIND THE BOMB HOLDER. GET CLOSE TO PASS IT."
        : state.mouseFree ? "PRESS V TO LOCK YOUR MOUSE" : "CLICK THE GAME TO LOCK YOUR MOUSE AND PLAY";
    } else {
      $("#lobby-overlay").classList.remove("hidden");
      $("#lobby-start").classList.toggle("hidden", state.gameMode === "multi" && !gameState.players?.some((player) => player.id === socket.id));
      $("#lobby-start").disabled = false;
      $("#lobby-start").innerHTML = "START ROUND <span>▶</span>";
      $("#game-message").textContent = "WAITING IN THE LOBBY. NO ONE HAS THE BOMB YET.";
    }
    updateBombUI();
    updateRemotePlayers(gameState.players, gameState.npcs);
    const lobbyEntries = [
      ...(gameState.players || []).map((player) => ({
        ...player,
        local: player.id === socket.id
      })),
      ...(gameState.npcs || []).map((npc) => ({ ...npc, npc: true }))
    ];
    if (state.gameStatus === "lobby") renderLobbyRoster(lobbyEntries);
  });
  socket.on("game:pass", ({ holderId }) => {
    const newHolder = holderId === socket.id ? "self" : holderId;
    state.bombHolder = newHolder;
    updateBombUI();
    toast(newHolder === "self" ? "OH NO, YOU'VE GOT THE BOOM!" : "NICE PASS. YOU'RE IN THE CLEAR (FOR NOW).");
    beep(700, 0.08);
  });
  socket.on("game:round", ({ round, holderId }) => {
    state.round = round;
    state.gameStatus = "playing";
    state.bombHolder = holderId === socket.id ? "self" : holderId;
    $("#lobby-overlay").classList.add("hidden");
    $("#round-number").textContent = String(round).padStart(2, "0");
    $("#game-message").textContent = "CLICK THE GAME TO LOCK YOUR MOUSE AND PLAY";
    if (state.tutorial) showTutorialStep();
  });
  socket.on("game:ragdoll", ({ entityId }) => {
    const avatar = entityId === socket.id ? state.localAvatar : state.remotePlayers.get(entityId) || state.multiplayerNpcs.get(entityId);
    if (avatar) beginRagdoll(avatar, entityId === socket.id);
  });
  socket.on("game:ragdoll-end", ({ entityId, spawn }) => {
    if (entityId === socket.id) finishLocalRagdoll(spawn);
  });
}

function createWorld() {
  const host = $("#game-world");
  host.replaceChildren();
  state.scene = new THREE.Scene();
  state.scene.background = new THREE.Color(state.map === "office" ? 0x958c76 : 0xa5ad91);
  state.scene.fog = new THREE.Fog(state.map === "office" ? 0x958c76 : 0xa5ad91, 24, 72);
  state.camera = new THREE.PerspectiveCamera(state.currentFov, window.innerWidth / window.innerHeight, 0.1, 110);
  state.camera.rotation.order = "YXZ";
  state.scene.add(state.camera);
  state.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "low-power" });
  state.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.8));
  state.renderer.setSize(window.innerWidth, window.innerHeight);
  state.renderer.shadowMap.enabled = true;
  state.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  state.renderer.toneMapping = THREE.ACESFilmicToneMapping;
  state.renderer.toneMappingExposure = 1.1;
  host.appendChild(state.renderer.domElement);
  state.scene.add(new THREE.HemisphereLight(0xe4e9dc, 0x646358, 1.45));
  const lamp = new THREE.DirectionalLight(0xffefd4, 1.3);
  lamp.position.set(-5, 14, 2);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(1024, 1024);
  state.scene.add(lamp);
  buildMap();
  state.player = state.camera;
  state.player.position.set(-20, 1.63, -20);
  state.yaw = -Math.PI / 2;
  state.pitch = 0;
  state.camera.rotation.set(0, state.yaw, 0);
  state.velocityY = 0;
  state.velocityX = 0;
  state.velocityZ = 0;
  state.verticalOffset = 0;
  state.headBobPhase = 0;
  state.headBobOffset = 0;
  state.lastFootstepBeat = 0;
  state.landingKick = 0;
  state.currentFov = 76;
  state.onGround = true;
  state.npcs = [];
  state.lights = [];
  state.remotePlayers.clear();
  buildHeldBomb();
}

function makeSurfaceTexture(kind, isOffice, repeat = 1) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const context = canvas.getContext("2d");
  const base = kind === "floor"
    ? (isOffice ? "#56544c" : "#6e7063")
    : (isOffice ? "#b9ad91" : "#c4c49f");
  context.fillStyle = base;
  context.fillRect(0, 0, 512, 512);

  if (kind === "wall") {
    for (let x = 0; x < 512; x += 128) {
      context.fillStyle = "rgba(255,255,255,.07)";
      context.fillRect(x + 2, 0, 2, 512);
      context.fillStyle = "rgba(54,48,37,.11)";
      context.fillRect(x + 126, 0, 2, 512);
      if (isOffice) {
        context.fillStyle = "rgba(82,71,55,.07)";
        context.fillRect(x + 5, 65, 118, 3);
      }
    }
    context.fillStyle = isOffice ? "rgba(95,83,63,.10)" : "rgba(75,73,50,.12)";
    context.fillRect(0, 0, 512, 9);
    context.fillRect(0, 503, 512, 9);
    for (let i = 0; i < 30; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      const width = 8 + Math.random() * 34;
      const height = 3 + Math.random() * 13;
      context.fillStyle = isOffice ? "rgba(95,76,51,.035)" : "rgba(72,73,48,.055)";
      context.beginPath();
      context.ellipse(x, y, width, height, Math.random() * 2, 0, Math.PI * 2);
      context.fill();
    }
    for (let i = 0; i < 5000; i++) {
      const shade = Math.random() > .5 ? 255 : 30;
      context.fillStyle = `rgba(${shade},${shade},${shade},${Math.random() * .035})`;
      context.fillRect(Math.random() * 512, Math.random() * 512, 1, 1);
    }
  } else {
    const tile = isOffice ? 128 : 64;
    for (let y = 0; y < 512; y += tile) {
      for (let x = 0; x < 512; x += tile) {
        const shade = Math.floor(Math.random() * 16) - 8;
        const tint = isOffice ? `rgb(${86 + shade},${83 + shade},${75 + shade})` : `rgb(${110 + shade},${112 + shade},${99 + shade})`;
        context.fillStyle = tint;
        context.fillRect(x + 2, y + 2, tile - 4, tile - 4);
        context.fillStyle = "rgba(22,22,18,.18)";
        context.fillRect(x, y, tile, 2);
        context.fillRect(x, y, 2, tile);
        context.fillStyle = "rgba(255,255,255,.045)";
        context.fillRect(x + 3, y + 3, tile - 6, 1);
      }
    }
    for (let i = 0; i < 9000; i++) {
      const shade = Math.random() > .5 ? 255 : 20;
      context.fillStyle = `rgba(${shade},${shade},${shade},${Math.random() * .04})`;
      context.fillRect(Math.random() * 512, Math.random() * 512, 1, 1);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeat, repeat);
  texture.anisotropy = 4;
  return texture;
}

function buildMap() {
  const rows = MAPS[state.map];
  const cell = 4;
  const offset = rows.length * cell / 2;
  const isOffice = state.map === "office";
  const floorTexture = makeSurfaceTexture("floor", isOffice, rows.length);
  const wallTexture = makeSurfaceTexture("wall", isOffice);
  const ceilingTexture = makeSurfaceTexture("floor", isOffice, rows.length);
  const floorMaterial = new THREE.MeshStandardMaterial({ map: floorTexture, roughness: 1, bumpMap: floorTexture, bumpScale: .055 });
  const wallMaterial = new THREE.MeshStandardMaterial({ map: wallTexture, roughness: .95, bumpMap: wallTexture, bumpScale: .035 });
  const ceilingMaterial = new THREE.MeshStandardMaterial({ map: ceilingTexture, color: isOffice ? 0xbdb7a7 : 0xc6c7af, roughness: 1 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(rows.length * cell, rows.length * cell), floorMaterial);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.02;
  floor.receiveShadow = true;
  state.scene.add(floor);
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(rows.length * cell, rows.length * cell), ceilingMaterial);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = 4.2;
  state.scene.add(ceiling);
  state.world = { walls: [], open: [], obstacles: [] };
  const geometry = new THREE.BoxGeometry(cell, 4.2, cell);
  const baseboardMaterial = new THREE.MeshStandardMaterial({ color: isOffice ? 0x73654d : 0x918b68, roughness: .76 });
  const trimGeometry = new THREE.BoxGeometry(cell + .015, .18, cell + .015);
  const topTrimGeometry = new THREE.BoxGeometry(cell + .015, .1, cell + .015);
  const wallPositions = [];
  rows.forEach((row, rz) => [...row].forEach((tile, cx) => {
    const x = cx * cell - offset + cell / 2;
    const z = rz * cell - offset + cell / 2;
    if (tile === "#") {
      wallPositions.push({ x, z });
      state.world.walls.push({ x, z });
    } else {
      state.world.open.push({ x, z });
      if (state.map === "office" && (cx + rz) % 4 === 1) {
        addOfficeDesk(x, z);
      }
    }
  }));
  const transform = new THREE.Object3D();
  const wallInstances = new THREE.InstancedMesh(geometry, wallMaterial, wallPositions.length);
  const baseboardInstances = new THREE.InstancedMesh(trimGeometry, baseboardMaterial, wallPositions.length);
  const topTrimInstances = new THREE.InstancedMesh(topTrimGeometry, baseboardMaterial, wallPositions.length);
  wallPositions.forEach(({ x, z }, index) => {
    transform.position.set(x, 2.1, z);
    transform.updateMatrix();
    wallInstances.setMatrixAt(index, transform.matrix);
    transform.position.set(x, .18, z);
    transform.updateMatrix();
    baseboardInstances.setMatrixAt(index, transform.matrix);
    transform.position.set(x, 4.01, z);
    transform.updateMatrix();
    topTrimInstances.setMatrixAt(index, transform.matrix);
  });
  wallInstances.instanceMatrix.needsUpdate = true;
  baseboardInstances.instanceMatrix.needsUpdate = true;
  topTrimInstances.instanceMatrix.needsUpdate = true;
  wallInstances.computeBoundingSphere();
  baseboardInstances.computeBoundingSphere();
  topTrimInstances.computeBoundingSphere();
  wallInstances.castShadow = true;
  wallInstances.receiveShadow = true;
  state.scene.add(wallInstances, baseboardInstances, topTrimInstances);
  addCeilingLights(isOffice);
}

function addOfficeDesk(cellX, cellZ) {
  const wood = new THREE.MeshStandardMaterial({ color: 0x705238, roughness: .8 });
  const darkWood = new THREE.MeshStandardMaterial({ color: 0x493b2d, roughness: .82 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x555957, metalness: .55, roughness: .45 });
  const group = new THREE.Group();
  const x = cellX + .45;
  const z = cellZ + .2;
  const top = new THREE.Mesh(new THREE.BoxGeometry(1.7, .1, 1.05), wood);
  top.position.set(x, .78, z);
  group.add(top);
  for (const dx of [-.7, .7]) {
    for (const dz of [-.4, .4]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(.075, .74, .075), metal);
      leg.position.set(x + dx, .37, z + dz);
      group.add(leg);
    }
  }
  const drawer = new THREE.Mesh(new THREE.BoxGeometry(.58, .22, .82), darkWood);
  drawer.position.set(x - .42, .62, z);
  group.add(drawer);
  const monitor = new THREE.Mesh(new THREE.BoxGeometry(.7, .43, .06), new THREE.MeshStandardMaterial({ color: 0x252928, roughness: .5 }));
  monitor.position.set(x, 1.08, z - .31);
  group.add(monitor);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(.61, .34), new THREE.MeshBasicMaterial({ color: 0x78918c }));
  screen.position.set(x, 1.08, z - .344);
  group.add(screen);
  const stand = new THREE.Mesh(new THREE.BoxGeometry(.09, .17, .08), metal);
  stand.position.set(x, .91, z - .27);
  group.add(stand);
  const keyboard = new THREE.Mesh(new THREE.BoxGeometry(.58, .035, .2), new THREE.MeshStandardMaterial({ color: 0x292b2a, roughness: .7 }));
  keyboard.position.set(x, .85, z + .18);
  group.add(keyboard);
  const chairSeat = new THREE.Mesh(new THREE.BoxGeometry(.52, .12, .5), new THREE.MeshStandardMaterial({ color: 0x353a38, roughness: .9 }));
  chairSeat.position.set(x, .52, z + 1.02);
  group.add(chairSeat);
  const chairBack = new THREE.Mesh(new THREE.BoxGeometry(.5, .62, .1), chairSeat.material);
  chairBack.position.set(x, .87, z + 1.25);
  group.add(chairBack);
  const chairStem = new THREE.Mesh(new THREE.CylinderGeometry(.035, .04, .42, 8), metal);
  chairStem.position.set(x, .25, z + 1.02);
  group.add(chairStem);
  group.traverse((part) => {
    if (part.isMesh) {
      part.castShadow = true;
      part.receiveShadow = true;
    }
  });
  state.scene.add(group);
  state.world.obstacles.push({ x, z, halfX: .9, halfZ: .6 });
}

function addCeilingLights(isOffice) {
  const fixtureMaterial = new THREE.MeshStandardMaterial({
    color: isOffice ? 0xf2e5c4 : 0xe7e6c6,
    emissive: isOffice ? 0xffe6ae : 0xf2edae,
    emissiveIntensity: isOffice ? 1.1 : .85
  });
  for (let x = -20; x <= 20; x += 12) {
    for (let z = -20; z <= 20; z += 12) {
      const fixture = new THREE.Mesh(new THREE.BoxGeometry(1.65, .07, .58), fixtureMaterial);
      fixture.position.set(x, 4.12, z);
      state.scene.add(fixture);
      const diffuser = new THREE.Mesh(new THREE.PlaneGeometry(1.46, .42), new THREE.MeshBasicMaterial({ color: 0xfff5d2 }));
      diffuser.rotation.x = Math.PI / 2;
      diffuser.position.set(x, 4.075, z);
      state.scene.add(diffuser);
      const light = new THREE.PointLight(isOffice ? 2.1 : 1.15, 13, isOffice ? 15 : 12, 1.7);
      light.position.set(x, 3.92, z);
      state.scene.add(light);
      state.lights.push({ light, intensity: light.intensity, phase: Math.random() * Math.PI * 2, flicker: Math.random() > .78 });
    }
  }
}

function buildHeldBomb() {
  const group = new THREE.Group();
  const sleeveMaterial = new THREE.MeshStandardMaterial({ color: LOOK_COLORS[state.user?.character] || LOOK_COLORS.mint, roughness: .8 });
  const skinMaterial = new THREE.MeshStandardMaterial({ color: 0xc98d68, roughness: .82 });
  [-1, 1].forEach((side) => {
    const sleeve = new THREE.Mesh(new THREE.CapsuleGeometry(.085, .34, 4, 8), sleeveMaterial);
    sleeve.position.set(side * .29, -.51, -.55);
    sleeve.rotation.x = -.35;
    sleeve.rotation.z = side * -.16;
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(.087, .09, .07, 12), sleeveMaterial);
    cuff.position.set(side * .235, -.34, -.73);
    cuff.rotation.x = -.34;
    cuff.rotation.z = side * -.12;
    const hand = new THREE.Mesh(new THREE.SphereGeometry(.105, 12, 10), skinMaterial);
    hand.position.set(side * .2, -.31, -.81);
    hand.scale.set(.9, .8, 1.15);
    group.add(sleeve, cuff, hand);
    for (let finger = 0; finger < 4; finger++) {
      const offset = (finger - 1.5) * .047;
      const segment = new THREE.Mesh(new THREE.CapsuleGeometry(.022, .075, 3, 6), skinMaterial);
      segment.position.set(side * .2 + offset, -.37, -.91 - (finger === 1 || finger === 2 ? .015 : 0));
      segment.rotation.x = -.3;
      group.add(segment);
    }
    const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(.025, .07, 3, 6), skinMaterial);
    thumb.position.set(side * .31, -.31, -.88);
    thumb.rotation.set(-.7, 0, side * -.7);
    group.add(thumb);
  });
  const shell = new THREE.Mesh(new THREE.SphereGeometry(.18, 20, 16), new THREE.MeshStandardMaterial({ color: 0x303235, metalness: .62, roughness: .3 }));
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(.043, .055, .08, 12), new THREE.MeshStandardMaterial({ color: 0xd8d1b3, metalness: .45, roughness: .4 }));
  cap.position.y = .19;
  const led = new THREE.Mesh(new THREE.SphereGeometry(.035, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff4b3b }));
  led.position.set(0, .04, -.16);
  group.add(shell, cap, led);
  shell.position.set(.12, -.32, -.91);
  cap.position.add(shell.position);
  led.position.add(shell.position);
  group.rotation.set(.03, 0, 0);
  group.userData.led = led;
  group.position.set(0, 0, 0);
  state.viewmodel = group;
  state.camera.add(group);
  state.bombMesh = group;
}

function spawnNPCs() {
  const open = state.world.open.filter((cell) => Math.hypot(cell.x + 20, cell.z + 20) > 5);
  const chosen = [];
  for (let i = 0; i < 4; i++) {
    const candidates = open.filter((cell) => chosen.every((other) => Math.hypot(cell.x - other.x, cell.z - other.z) > 4));
    const cell = candidates[Math.floor(Math.random() * candidates.length)] || open[i];
    if (!cell) continue;
    chosen.push(cell);
    const npc = createAvatar(["coral", "violet", "sunshine", "sky"][i], ["BOT BEAN", "MAYHEM", "WIGGLES", "BEEP"][i]);
    npc.position.set(cell.x, 0, cell.z);
    npc.userData.direction = 0;
    npc.userData.nextWanderAt = 0;
    npc.userData.nextPathAt = 0;
    npc.userData.nextChatterAt = performance.now() + 2500 + Math.random() * 4500;
    npc.userData.pathTarget = null;
    npc.userData.vx = 0;
    npc.userData.vz = 0;
    npc.userData.isNpc = true;
    npc.userData.name = ["BOT BEAN", "MAYHEM", "WIGGLES", "BEEP"][i];
    npc.userData.spawnX = cell.x;
    npc.userData.spawnZ = cell.z;
    state.scene.add(npc);
    state.npcs.push(npc);
  }
}

const SOLO_NPC_LINES = [
  "I have a plan. It is mostly running.",
  "This maze has terrible vibes.",
  "I was promised snacks in the lobby.",
  "If I stand still, maybe the bomb forgets me.",
  "My knees are mostly decorative.",
  "That was not the exit. Again."
];

function localWalkable(row, column) {
  const map = MAPS[state.map];
  if (row < 0 || column < 0 || row >= map.length || column >= map[row].length || map[row][column] === "#") return false;
  return state.map !== "office" || (row + column) % 4 !== 1;
}

function findLocalWaypoint(x, z, targetX, targetZ) {
  const map = MAPS[state.map];
  const toCell = (value) => Math.max(0, Math.min(map.length - 1, Math.floor((value + 26) / 4)));
  const nearestOpen = (row, column) => {
    let best = null;
    let distance = Infinity;
    for (let r = 0; r < map.length; r++) {
      for (let c = 0; c < map[r].length; c++) {
        if (!localWalkable(r, c)) continue;
        const score = (r - row) ** 2 + (c - column) ** 2;
        if (score < distance) {
          best = { row: r, column: c };
          distance = score;
        }
      }
    }
    return best;
  };
  let start = { row: toCell(z), column: toCell(x) };
  let goal = { row: toCell(targetZ), column: toCell(targetX) };
  if (!localWalkable(start.row, start.column)) start = nearestOpen(start.row, start.column);
  if (!localWalkable(goal.row, goal.column)) goal = nearestOpen(goal.row, goal.column);
  const key = (cell) => `${cell.row},${cell.column}`;
  const startKey = key(start);
  const goalKey = key(goal);
  if (startKey === goalKey) return { x: targetX, z: targetZ };
  const queue = [start];
  const previous = new Map([[startKey, null]]);
  for (let cursor = 0; cursor < queue.length && !previous.has(goalKey); cursor++) {
    const current = queue[cursor];
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const next = { row: current.row + dr, column: current.column + dc };
      const nextKey = key(next);
      if (!localWalkable(next.row, next.column) || previous.has(nextKey)) continue;
      previous.set(nextKey, key(current));
      queue.push(next);
    }
  }
  if (!previous.has(goalKey)) return { x, z };
  let step = goal;
  while (previous.get(key(step)) !== startKey && previous.get(key(step)) !== null) {
    const [row, column] = previous.get(key(step)).split(",").map(Number);
    step = { row, column };
  }
  return { x: step.column * 4 - 24, z: step.row * 4 - 24 };
}

function createAvatar(color, name) {
  const group = new THREE.Group();
  const clothing = new THREE.MeshStandardMaterial({ color: LOOK_COLORS[color] || LOOK_COLORS.mint, roughness: .78 });
  const pants = new THREE.MeshStandardMaterial({ color: 0x343b40, roughness: .92 });
  const shoeMaterial = new THREE.MeshStandardMaterial({ color: 0x292c2e, roughness: .84 });
  const skinTones = [0xe8b995, 0xc98d68, 0x9d694d, 0xf0c9a1];
  const hairTones = [0x31271f, 0x49352c, 0x202225, 0x67503b];
  const seed = [...String(name)].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  const skin = new THREE.MeshStandardMaterial({ color: skinTones[seed % skinTones.length], roughness: .82 });
  const hair = new THREE.MeshStandardMaterial({ color: hairTones[seed % hairTones.length], roughness: .94 });

  const pelvis = new THREE.Mesh(new THREE.BoxGeometry(.46, .28, .3), pants);
  pelvis.position.y = .72;
  group.add(pelvis);
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(.29, .46, 5, 10), clothing);
  torso.position.y = 1.16;
  torso.castShadow = true;
  group.add(torso);
  group.userData.torso = torso;
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(.13, .16, .12, 12), new THREE.MeshStandardMaterial({ color: 0xd8d1b3, roughness: .85 }));
  collar.position.y = 1.48;
  group.add(collar);
  const pocket = new THREE.Mesh(new THREE.BoxGeometry(.12, .14, .025), new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: .24 }));
  pocket.position.set(.16, 1.24, -.282);
  group.add(pocket);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(.095, .11, .16, 12), skin);
  neck.position.y = 1.55;
  group.add(neck);
  const head = new THREE.Mesh(new THREE.SphereGeometry(.245, 20, 16), skin);
  head.position.set(0, 1.82, -.015);
  head.scale.set(.91, 1.08, .92);
  head.castShadow = true;
  group.add(head);
  const hairCap = new THREE.Mesh(new THREE.SphereGeometry(.25, 16, 12, 0, Math.PI * 2, 0, Math.PI * .54), hair);
  hairCap.position.set(0, 1.88, 0);
  group.add(hairCap);
  const fringe = new THREE.Mesh(new THREE.SphereGeometry(.12, 12, 8), hair);
  fringe.scale.set(1.7, .45, .55);
  fringe.position.set(0, 1.82, -.205);
  group.add(fringe);

  const white = new THREE.MeshStandardMaterial({ color: 0xfffdf5, roughness: .3 });
  const pupilMaterial = new THREE.MeshStandardMaterial({ color: 0x202327, roughness: .35 });
  const browMaterial = new THREE.MeshStandardMaterial({ color: hairTones[seed % hairTones.length], roughness: .8 });
  [-.092, .092].forEach((x) => {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(.082, 14, 12), white);
    eye.position.set(x, 1.84, -.222);
    eye.scale.set(.9, 1.08, .75);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(.038, 12, 10), pupilMaterial);
    pupil.position.set(x + (x < 0 ? .012 : -.012), 1.84, -.282);
    const brow = new THREE.Mesh(new THREE.CapsuleGeometry(.016, .075, 3, 6), browMaterial);
    brow.position.set(x, 1.95, -.22);
    brow.rotation.z = x < 0 ? -.14 : .14;
    group.add(eye, pupil, brow);
  });
  const nose = new THREE.Mesh(new THREE.SphereGeometry(.045, 10, 8), skin);
  nose.scale.set(.72, .82, .9);
  nose.position.set(0, 1.77, -.257);
  group.add(nose);
  const mouth = new THREE.Mesh(new THREE.CapsuleGeometry(.012, .075, 3, 6), new THREE.MeshStandardMaterial({ color: 0x70483b }));
  mouth.position.set(0, 1.705, -.237);
  mouth.rotation.z = Math.PI / 2;
  group.add(mouth);
  [-.235, .235].forEach((x) => {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(.07, 10, 8), skin);
    ear.position.set(x, 1.81, -.015);
    ear.scale.set(.48, .82, .62);
    group.add(ear);
  });

  const makeArm = (side) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * .34, 1.4, 0);
    const sleeve = new THREE.Mesh(new THREE.CapsuleGeometry(.095, .34, 4, 8), clothing);
    sleeve.position.y = -.22;
    const hand = new THREE.Mesh(new THREE.SphereGeometry(.085, 10, 8), skin);
    hand.position.set(0, -.49, -.025);
    pivot.add(sleeve, hand);
    sleeve.castShadow = true;
    hand.castShadow = true;
    group.add(pivot);
    return pivot;
  };
  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);
  const makeLeg = (side) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * .145, .72, 0);
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(.12, .34, 4, 8), pants);
    leg.position.y = -.22;
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(.24, .12, .36), shoeMaterial);
    shoe.position.set(0, -.51, -.06);
    pivot.add(leg, shoe);
    group.add(pivot);
    return pivot;
  };
  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);
  group.userData.leftArm = leftArm;
  group.userData.rightArm = rightArm;
  group.userData.leftLeg = leftLeg;
  group.userData.rightLeg = rightLeg;
  group.userData.gaitPhase = Math.random() * Math.PI * 2;
  group.userData.moveAmount = 0;

  const bombProp = new THREE.Group();
  const bombShell = new THREE.Mesh(new THREE.SphereGeometry(.13, 12, 10), new THREE.MeshStandardMaterial({ color: 0x303235, metalness: .55, roughness: .35 }));
  const bombLight = new THREE.Mesh(new THREE.SphereGeometry(.035, 8, 8), new THREE.MeshBasicMaterial({ color: 0xff493d }));
  bombLight.position.set(0, .04, -.12);
  bombProp.add(bombShell, bombLight);
  bombProp.position.set(.42, .88, -.24);
  bombProp.visible = false;
  group.add(bombProp);
  group.userData.bombProp = bombProp;
  group.userData.bombLed = bombLight;
  const badge = makeNameBadge(name);
  badge.position.set(0, 2.22, 0);
  group.add(badge);
  const speechCanvas = document.createElement("canvas");
  speechCanvas.width = 512;
  speechCanvas.height = 144;
  const speechTexture = new THREE.CanvasTexture(speechCanvas);
  const speechBubble = new THREE.Sprite(new THREE.SpriteMaterial({ map: speechTexture, transparent: true }));
  speechBubble.scale.set(2.35, .66, 1);
  speechBubble.position.set(0, 2.72, 0);
  speechBubble.visible = false;
  group.add(speechBubble);
  group.userData.speechCanvas = speechCanvas;
  group.userData.speechTexture = speechTexture;
  group.userData.speechBubble = speechBubble;
  group.userData.speech = null;
  group.traverse((part) => {
    if (part.isMesh) {
      part.castShadow = true;
      part.receiveShadow = true;
    }
  });
  return group;
}

function updateAvatarSpeech(avatar, text) {
  if (!avatar?.userData.speechBubble || !text || avatar.userData.speech === text) return;
  const canvas = avatar.userData.speechCanvas;
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "rgba(255,255,255,.94)";
  context.beginPath();
  context.roundRect(8, 8, 496, 116, 28);
  context.fill();
  context.fillStyle = "#242522";
  context.font = "bold 28px sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(String(text).slice(0, 54), 256, 66, 460);
  avatar.userData.speechTexture.needsUpdate = true;
  avatar.userData.speech = text;
  avatar.userData.speechBubble.visible = true;
  clearTimeout(avatar.userData.speechTimeout);
  avatar.userData.speechTimeout = setTimeout(() => {
    if (avatar.userData.speech === text) {
      avatar.userData.speech = null;
      avatar.userData.speechBubble.visible = false;
    }
  }, 3500);
}

function makeNameBadge(name) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 64;
  const context = canvas.getContext("2d");
  context.fillStyle = "rgba(15,16,16,.72)";
  context.fillRect(0, 0, 256, 64);
  context.fillStyle = "#f0eee7";
  context.font = "22px monospace";
  context.textAlign = "center";
  context.fillText(String(name).slice(0, 18).toUpperCase(), 128, 41);
  const texture = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true }));
  sprite.scale.set(1.5, .38, 1);
  return sprite;
}

function updateRemotePlayers(players = [], npcs = []) {
  if (!state.scene) return;
  const active = new Set();
  players.forEach((remote) => {
    if (remote.id === state.socket?.id) {
      if (state.localAvatar && remote.ragdoll) {
        state.localAvatar.userData.targetPosition.set(remote.x, remote.y || 0, remote.z);
        state.localAvatar.userData.targetYaw = remote.yaw;
      }
      return;
    }
    active.add(remote.id);
    let avatar = state.remotePlayers.get(remote.id);
    if (!avatar) {
      avatar = createAvatar(remote.character, remote.name);
      avatar.position.set(remote.x, remote.y || 0, remote.z);
      avatar.userData.targetPosition = new THREE.Vector3(remote.x, remote.y || 0, remote.z);
      avatar.userData.targetYaw = remote.yaw;
      state.scene.add(avatar);
      state.remotePlayers.set(remote.id, avatar);
    }
    avatar.userData.targetPosition.set(remote.x, remote.y || 0, remote.z);
    avatar.userData.targetYaw = remote.yaw;
    avatar.userData.emote = remote.emote;
    avatar.userData.ragdoll = remote.ragdoll;
    avatar.userData.bombProp.visible = state.bombHolder === remote.id;
    updateAvatarSpeech(avatar, remote.speech);
  });
  for (const [id, avatar] of state.remotePlayers) {
    if (!active.has(id)) {
      state.scene.remove(avatar);
      state.remotePlayers.delete(id);
    }
  }
  const activeNpcs = new Set();
  npcs.forEach((npc) => {
    activeNpcs.add(npc.id);
    let avatar = state.multiplayerNpcs.get(npc.id);
    if (!avatar) {
      avatar = createAvatar(npc.character, npc.name);
      avatar.position.set(npc.x, npc.y || 0, npc.z);
      avatar.userData.targetPosition = new THREE.Vector3(npc.x, npc.y || 0, npc.z);
      avatar.userData.targetYaw = npc.yaw;
      avatar.userData.isNpc = true;
      state.scene.add(avatar);
      state.multiplayerNpcs.set(npc.id, avatar);
    }
    avatar.userData.targetPosition.set(npc.x, npc.y || 0, npc.z);
    avatar.userData.targetYaw = npc.yaw;
    avatar.userData.ragdoll = npc.ragdoll;
    avatar.userData.bombProp.visible = state.bombHolder === npc.id;
    updateAvatarSpeech(avatar, npc.speech);
  });
  for (const [id, avatar] of state.multiplayerNpcs) {
    if (!activeNpcs.has(id)) {
      state.scene.remove(avatar);
      state.multiplayerNpcs.delete(id);
    }
  }
}

function wallAt(x, z, radius = .32) {
  const cell = 4;
  const offset = MAPS[state.map].length * cell / 2;
  const rows = MAPS[state.map];
  const minColumn = Math.floor((x - radius + offset) / cell);
  const maxColumn = Math.floor((x + radius + offset) / cell);
  const minRow = Math.floor((z - radius + offset) / cell);
  const maxRow = Math.floor((z + radius + offset) / cell);
  for (let row = minRow; row <= maxRow; row++) {
    for (let column = minColumn; column <= maxColumn; column++) {
      if (row < 0 || column < 0 || row >= rows.length || column >= rows[row].length) return true;
      if (rows[row][column] !== "#") continue;
      const wallX = column * cell - offset + cell / 2;
      const wallZ = row * cell - offset + cell / 2;
      const nearestX = THREE.MathUtils.clamp(x, wallX - cell / 2, wallX + cell / 2);
      const nearestZ = THREE.MathUtils.clamp(z, wallZ - cell / 2, wallZ + cell / 2);
      if ((x - nearestX) ** 2 + (z - nearestZ) ** 2 < radius ** 2) return true;
    }
  }
  return state.world.obstacles.some((obstacle) => {
    const nearestX = THREE.MathUtils.clamp(x, obstacle.x - obstacle.halfX, obstacle.x + obstacle.halfX);
    const nearestZ = THREE.MathUtils.clamp(z, obstacle.z - obstacle.halfZ, obstacle.z + obstacle.halfZ);
    return (x - nearestX) ** 2 + (z - nearestZ) ** 2 < radius ** 2;
  });
}

function triggerJump() {
  if (!state.onGround || !state.running || state.paused || state.gameStatus !== "playing" || state.cameraMode !== "first-person" || state.roundResolving) return;
  state.velocityY = 6.7;
  state.onGround = false;
}

function updateMovement(delta) {
  if (state.gameStatus !== "playing" || state.cameraMode !== "first-person" || state.roundResolving) return;
  const forward = Number(state.keys.has("KeyW") || state.keys.has("ArrowUp")) - Number(state.keys.has("KeyS") || state.keys.has("ArrowDown"));
  const side = Number(state.keys.has("KeyD") || state.keys.has("ArrowRight")) - Number(state.keys.has("KeyA") || state.keys.has("ArrowLeft"));
  const magnitude = Math.hypot(forward, side) || 1;
  const hasInput = forward !== 0 || side !== 0;
  const sprinting = state.keys.has("ShiftLeft") || state.keys.has("ShiftRight");
  const speed = sprinting ? 8.1 : 5.7;
  const desiredX = (-Math.sin(state.yaw) * forward + Math.cos(state.yaw) * side) / magnitude * speed;
  const desiredZ = (-Math.cos(state.yaw) * forward - Math.sin(state.yaw) * side) / magnitude * speed;
  if (hasInput) {
    const acceleration = state.onGround ? 26 : 8;
    state.velocityX += THREE.MathUtils.clamp(desiredX - state.velocityX, -acceleration * delta, acceleration * delta);
    state.velocityZ += THREE.MathUtils.clamp(desiredZ - state.velocityZ, -acceleration * delta, acceleration * delta);
  } else {
    const drag = state.onGround ? 12 : .45;
    state.velocityX *= Math.exp(-drag * delta);
    state.velocityZ *= Math.exp(-drag * delta);
  }

  const moveX = state.velocityX * delta;
  const moveZ = state.velocityZ * delta;
  const steps = Math.max(1, Math.ceil(Math.hypot(moveX, moveZ) / .14));
  const stepX = moveX / steps;
  const stepZ = moveZ / steps;
  let hitWall = false;
  for (let step = 0; step < steps; step++) {
    const x = state.camera.position.x;
    const z = state.camera.position.z;
    if (!wallAt(x + stepX, z + stepZ)) {
      state.camera.position.x = x + stepX;
      state.camera.position.z = z + stepZ;
      continue;
    }
    hitWall = true;
    if (!wallAt(x + stepX, z)) state.camera.position.x = x + stepX;
    else state.velocityX = 0;
    if (!wallAt(state.camera.position.x, z + stepZ)) state.camera.position.z = z + stepZ;
    else state.velocityZ = 0;
  }
  if (hitWall && performance.now() - state.lastWallHit > 1300) {
    state.lastWallHit = performance.now();
    if (state.gameMode === "solo" && state.bombHolder === "self") explodeSolo();
    if (state.gameMode === "multi" && state.bombHolder === state.socket?.id) {
      state.socket.emit("player:wall-hit", { x: state.camera.position.x, z: state.camera.position.z });
    }
  }

  const wasAirborne = !state.onGround;
  state.velocityY -= 17 * delta;
  state.verticalOffset += state.velocityY * delta;
  if (state.verticalOffset <= 0) {
    if (wasAirborne) state.landingKick = .075;
    state.verticalOffset = 0;
    state.velocityY = 0;
    state.onGround = true;
  }
  const horizontalSpeed = Math.hypot(state.velocityX, state.velocityZ);
  const stride = THREE.MathUtils.clamp(horizontalSpeed / 5.7, 0, 1.35);
  if (state.onGround && horizontalSpeed > .2) state.headBobPhase += delta * (sprinting ? 13 : 10) * stride;
  const footstepBeat = Math.floor(state.headBobPhase / Math.PI);
  if (state.onGround && horizontalSpeed > 1.2 && footstepBeat !== state.lastFootstepBeat) {
    state.lastFootstepBeat = footstepBeat;
    playFootstep(sprinting);
  }
  const bobTarget = state.onGround ? Math.sin(state.headBobPhase * 2) * .026 * stride : 0;
  state.headBobOffset += (bobTarget - state.headBobOffset) * Math.min(1, delta * 12);
  state.landingKick *= Math.exp(-12 * delta);
  state.camera.position.y = 1.63 + state.verticalOffset + state.headBobOffset - state.landingKick;
  const targetFov = 76 + (sprinting && horizontalSpeed > 2 ? 5 : horizontalSpeed > 1 ? 1.5 : 0);
  state.currentFov += (targetFov - state.currentFov) * Math.min(1, delta * 3.5);
  if (Math.abs(state.camera.fov - state.currentFov) > .05) {
    state.camera.fov = state.currentFov;
    state.camera.updateProjectionMatrix();
  }
  if (state.viewmodel) {
    const sway = THREE.MathUtils.clamp(horizontalSpeed / 8, 0, 1);
    state.viewmodel.position.x = Math.sin(state.headBobPhase) * .014 * sway;
    state.viewmodel.position.y = Math.abs(Math.cos(state.headBobPhase * 2)) * .012 * sway;
    state.viewmodel.rotation.z = -side * .035 * sway;
  }
}

function updateNPCs(delta, now) {
  if (state.gameMode !== "solo") return;
  const player = state.camera.position;
  const playerEntity = { id: "self", x: player.x, z: player.z };
  const entities = [playerEntity, ...state.npcs.map((npc, index) => ({ id: `npc-${index}`, x: npc.position.x, z: npc.position.z, npc }))];
  const holder = entities.find((entity) => entity.id === state.bombHolder);
  state.npcs.forEach((npc, index) => {
    if (npc.userData.ragdoll) return;
    if (now >= npc.userData.nextChatterAt) {
      updateAvatarSpeech(npc, SOLO_NPC_LINES[Math.floor(Math.random() * SOLO_NPC_LINES.length)]);
      npc.userData.nextChatterAt = now + 7000 + Math.random() * 9000;
    }
    if (state.gameStatus !== "playing" || state.roundResolving) {
      npc.userData.moveTarget = 0;
      return;
    }

    let targetX;
    let targetZ;
    let intent = "wander";
    if (state.bombHolder === `npc-${index}`) {
      const target = entities
        .filter((entity) => entity.id !== `npc-${index}` && !entity.npc?.userData.ragdoll)
        .sort((a, b) => Math.hypot(a.x - npc.position.x, a.z - npc.position.z) - Math.hypot(b.x - npc.position.x, b.z - npc.position.z))[0];
      if (target) {
        targetX = target.x;
        targetZ = target.z;
        intent = "chase";
      }
    } else if (holder && Math.hypot(holder.x - npc.position.x, holder.z - npc.position.z) < 14) {
      const awayX = npc.position.x - holder.x;
      const awayZ = npc.position.z - holder.z;
      const length = Math.hypot(awayX, awayZ) || 1;
      targetX = npc.position.x + awayX / length * 9;
      targetZ = npc.position.z + awayZ / length * 9;
      intent = "flee";
    } else if (!npc.userData.pathTarget || now >= npc.userData.nextWanderAt) {
      const destination = state.world.open[Math.floor(Math.random() * state.world.open.length)];
      if (destination) {
        targetX = destination.x;
        targetZ = destination.z;
      }
      npc.userData.nextWanderAt = now + 3500 + Math.random() * 3500;
      intent = "wander";
    }

    if (Number.isFinite(targetX) && (npc.userData.intent !== intent || now >= npc.userData.nextPathAt)) {
      npc.userData.intent = intent;
      npc.userData.pathTarget = findLocalWaypoint(npc.position.x, npc.position.z, targetX, targetZ);
      npc.userData.nextPathAt = now + 550;
    }
    const waypoint = npc.userData.pathTarget;
    if (!waypoint) {
      npc.userData.moveTarget = 0;
      return;
    }
    const dx = waypoint.x - npc.position.x;
    const dz = waypoint.z - npc.position.z;
    const distance = Math.hypot(dx, dz);
    if (distance < .42) {
      npc.userData.pathTarget = null;
      npc.userData.nextPathAt = 0;
      return;
    }
    const speed = npc.userData.intent === "chase" ? 6.7 : npc.userData.intent === "flee" ? 6.2 : 2.2;
    const vx = dx / distance * speed;
    const vz = dz / distance * speed;
    const acceleration = 13 * delta;
    npc.userData.vx += THREE.MathUtils.clamp(vx - npc.userData.vx, -acceleration, acceleration);
    npc.userData.vz += THREE.MathUtils.clamp(vz - npc.userData.vz, -acceleration, acceleration);
    const nextX = npc.position.x + npc.userData.vx * delta;
    const nextZ = npc.position.z + npc.userData.vz * delta;
    if (wallAt(nextX, nextZ, .35)) {
      if (state.bombHolder === `npc-${index}`) explodeSolo();
      npc.userData.vx = 0;
      npc.userData.vz = 0;
      npc.userData.nextPathAt = 0;
      npc.userData.pathTarget = null;
      return;
    }
    npc.position.x = nextX;
    npc.position.z = nextZ;
    npc.rotation.y = Math.atan2(-npc.userData.vx, -npc.userData.vz);
    npc.userData.moveTarget = .7;
  });

  if (state.gameStatus !== "playing" || state.roundResolving || now - (state.lastPassAt || 0) < 850) return;
  const carrier = entities.find((entity) => entity.id === state.bombHolder);
  if (!carrier) return;
  const target = entities
    .filter((entity) => entity.id !== carrier.id && !entity.npc?.userData.ragdoll)
    .sort((a, b) => Math.hypot(a.x - carrier.x, a.z - carrier.z) - Math.hypot(b.x - carrier.x, b.z - carrier.z))[0];
  if (!target || Math.hypot(target.x - carrier.x, target.z - carrier.z) > 1.35) return;
  state.lastPassAt = now;
  state.bombHolder = target.id;
  state.timeLeft = Math.max(4, state.timeLeft - 2.5);
  if (target.id === "self") toast("YOU SNATCHED THE BOOM. DIVE!");
  else if (carrier.id === "self") toast(`${target.npc?.userData.name || "A BOT"} TOOK THE BOOM. CHASE THEM!`);
  updateBombUI();
}

function updateBombUI() {
  const isHolder = state.bombHolder === "self" || state.bombHolder === state.socket?.id;
  $("#bomb-hud").classList.toggle("not-holder", !isHolder);
  if (state.viewmodel) state.viewmodel.visible = isHolder && state.cameraMode === "first-person";
  if (state.bombMesh) state.bombMesh.visible = isHolder && state.cameraMode === "first-person";
  if (state.localAvatar?.userData.bombProp) state.localAvatar.userData.bombProp.visible = isHolder && state.cameraMode === "third-person";
  state.npcs.forEach((npc, index) => {
    if (npc.userData.bombProp) npc.userData.bombProp.visible = state.bombHolder === `npc-${index}`;
  });
  for (const [id, avatar] of state.remotePlayers) {
    if (avatar.userData.bombProp) avatar.userData.bombProp.visible = state.bombHolder === id;
  }
  for (const [id, avatar] of state.multiplayerNpcs) {
    if (avatar.userData.bombProp) avatar.userData.bombProp.visible = state.bombHolder === id;
  }
  if (state.gameStatus === "playing") {
    $("#game-message").textContent = isHolder ? "PASS IT TO A PLAYER. DON'T HUG A WALL." : "GET CLOSE TO THE BOMB HOLDER TO PASS IT.";
  }
}

function wallDistance() {
  const origin = state.camera.position.clone();
  const direction = new THREE.Vector3(-Math.sin(state.yaw), 0, -Math.cos(state.yaw));
  const ray = new THREE.Raycaster(origin, direction, 0, 8);
  const hits = ray.intersectObjects(state.scene.children.filter((object) => object.isMesh && object.geometry.type === "BoxGeometry"), false);
  return hits.length ? hits[0].distance : 8;
}

function beep(frequency, duration) {
  ensureAudio();
  const oscillator = state.audio.createOscillator();
  const gain = state.audio.createGain();
  oscillator.type = "sine";
  oscillator.frequency.value = frequency;
  gain.gain.setValueAtTime(.055, state.audio.currentTime);
  gain.gain.exponentialRampToValueAtTime(.001, state.audio.currentTime + duration);
  oscillator.connect(gain);
  gain.connect(state.audio.destination);
  oscillator.start();
  oscillator.stop(state.audio.currentTime + duration);
}

function playFootstep(sprinting) {
  if (!state.audio || state.audio.state !== "running") return;
  const oscillator = state.audio.createOscillator();
  const gain = state.audio.createGain();
  const now = state.audio.currentTime;
  oscillator.type = "triangle";
  oscillator.frequency.setValueAtTime(sprinting ? 92 : 72, now);
  oscillator.frequency.exponentialRampToValueAtTime(38, now + .085);
  gain.gain.setValueAtTime(sprinting ? .025 : .016, now);
  gain.gain.exponentialRampToValueAtTime(.001, now + .09);
  oscillator.connect(gain);
  gain.connect(state.audio.destination);
  oscillator.start(now);
  oscillator.stop(now + .095);
}

function updateBomb(delta, now) {
  if (state.gameStatus === "playing" && state.gameMode === "solo" && !state.roundResolving) {
    state.timeLeft -= delta;
    if (state.timeLeft <= 0) {
      explodeSolo();
    }
  }
  if (state.gameStatus !== "playing") {
    $("#timer-value").textContent = "00";
    return;
  }
  const proximity = wallDistance();
  const speedFactor = proximity < 4 ? (4 - proximity) * .12 : 0;
  const interval = Math.max(.19, .9 - Math.max(0, 20 - state.timeLeft) * .032 - speedFactor);
  $(".bomb-light").style.animationDuration = `${interval}s`;
  if (now - state.lastBeep > interval * 1000) {
    state.lastBeep = now;
    if (state.bombHolder) beep(520 + speedFactor * 160, .09);
  }
  $("#timer-value").textContent = String(Math.max(0, Math.ceil(state.timeLeft))).padStart(2, "0");
  if (state.bombMesh) {
    const led = state.bombMesh.userData.led;
    if (led) led.material.color.setHex(Math.floor(now / (interval * 500)) % 2 ? 0xff3d35 : 0x7d1d1b);
  }
  const ledColor = Math.floor(now / (interval * 500)) % 2 ? 0xff3d35 : 0x7d1d1b;
  [...state.npcs, ...state.remotePlayers.values(), ...state.multiplayerNpcs.values()].forEach((avatar) => {
    if (avatar.userData.bombLed) avatar.userData.bombLed.material.color.setHex(ledColor);
  });
}

function gameFrame(timestamp, generation) {
  if (!state.running || state.currentScreen !== "game" || generation !== state.gameGeneration) return;
  requestAnimationFrame((nextTimestamp) => gameFrame(nextTimestamp, generation));
  const delta = Math.min(.05, (timestamp - (state.lastTick || timestamp)) / 1000);
  state.lastTick = timestamp;
  if (!state.paused) {
    updateMovement(delta);
    updateNPCs(delta, timestamp);
    updateBomb(delta, timestamp);
    updateRagdolls(delta, timestamp);
    updateThirdPersonCamera(delta);
    updateEmoteAnimations(delta, timestamp);
    state.lights.forEach(({ light, intensity, phase, flicker }) => {
      const shimmer = flicker ? Math.sin(timestamp * .0032 + phase) * .045 : Math.sin(timestamp * .001 + phase) * .012;
      light.intensity = intensity * (1 + shimmer);
    });
    if (state.gameMode === "multi" && state.gameStatus === "playing" && state.cameraMode === "first-person" && state.socket?.connected && timestamp - state.lastUpdate > 90) {
      state.lastUpdate = timestamp;
      state.socket.emit("player:update", {
        x: state.camera.position.x,
        z: state.camera.position.z,
        yaw: state.yaw,
        emote: state.currentEmote || ""
      });
    }
  }
  state.renderer.render(state.scene, state.camera);
}

function playExplosionSound() {
  if (state.audio) {
    const duration = .3;
    const oscillator = state.audio.createOscillator();
    const gain = state.audio.createGain();
    oscillator.type = "sawtooth";
    oscillator.frequency.setValueAtTime(110, state.audio.currentTime);
    oscillator.frequency.exponentialRampToValueAtTime(38, state.audio.currentTime + duration);
    gain.gain.setValueAtTime(.17, state.audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(.001, state.audio.currentTime + duration);
    oscillator.connect(gain);
    gain.connect(state.audio.destination);
    oscillator.start();
    oscillator.stop(state.audio.currentTime + duration);
  }
}

function explodeSolo() {
  if (state.gameMode !== "solo" || state.roundResolving || state.gameStatus !== "playing") return;
  const holder = state.bombHolder === "self"
    ? state.localAvatar
    : state.npcs[Number(String(state.bombHolder).replace("npc-", ""))];
  if (!holder) return;
  state.roundResolving = true;
  state.exploding = true;
  state.bombHolder = null;
  updateBombUI();
  const localDeath = holder === state.localAvatar;
  $("#explosion-overlay p").textContent = localDeath ? "YOU GOT BOOMED" : `${holder.userData.name || "BOT"} GOT BOOMED`;
  $("#explosion-overlay span").textContent = localDeath ? "Cartoon physics. Zero hard feelings." : "That was a very dramatic handoff.";
  $("#explosion-overlay").classList.remove("hidden");
  playExplosionSound();
  beginRagdoll(holder, holder === state.localAvatar, false);
  setTimeout(() => {
    if (!state.running || state.gameMode !== "solo") return;
    finishSoloRagdoll();
  }, 2300);
}

function beginRagdoll(avatar, isLocal, authoritative = state.gameMode === "multi") {
  if (!avatar || avatar.userData.ragdoll) return;
  avatar.userData.ragdoll = true;
  avatar.userData.moveTarget = 0;
  avatar.userData.ragdollPhysics = authoritative ? null : {
    vx: Math.sin(avatar === state.localAvatar ? state.yaw : avatar.rotation.y) * 6.2,
    vy: 7.1,
    vz: Math.cos(avatar === state.localAvatar ? state.yaw : avatar.rotation.y) * 6.2
  };
  if (isLocal) {
    state.cameraMode = "third-person";
    state.ragdoll = { authoritative };
    $("#explosion-overlay p").textContent = "YOU GOT BOOMED";
    $("#explosion-overlay span").textContent = "Cartoon physics. Zero hard feelings.";
    $("#explosion-overlay").classList.remove("hidden");
    state.localAvatar.visible = true;
    state.localAvatar.position.set(state.camera.position.x, 0, state.camera.position.z);
    state.localAvatar.userData.targetPosition = authoritative ? state.localAvatar.position.clone() : null;
    state.localAvatar.rotation.y = state.yaw;
    state.viewmodel.visible = false;
    if (document.pointerLockElement === $("#game-world")) document.exitPointerLock?.();
    $("#explosion-overlay").classList.add("ragdoll-active");
    if (authoritative) playExplosionSound();
  }
}

function updateRagdolls(delta) {
  if (!state.scene) return;
  const avatars = [...state.npcs, ...state.remotePlayers.values(), ...state.multiplayerNpcs.values()];
  if (state.localAvatar?.userData.ragdoll) avatars.push(state.localAvatar);
  avatars.forEach((avatar) => {
    const physics = avatar.userData.ragdollPhysics;
    if (!avatar.userData.ragdoll || !physics) return;
    avatar.position.x += physics.vx * delta;
    avatar.position.z += physics.vz * delta;
    avatar.position.y += physics.vy * delta;
    physics.vy -= 17 * delta;
    physics.vx *= Math.exp(-.6 * delta);
    physics.vz *= Math.exp(-.6 * delta);
    if (avatar.position.y < 0) {
      avatar.position.y = 0;
      physics.vy = Math.max(0, physics.vy * -.16);
    }
  });
}

function updateThirdPersonCamera(delta) {
  if (state.cameraMode !== "third-person" || !state.localAvatar) return;
  const avatar = state.localAvatar;
  const desired = new THREE.Vector3(
    avatar.position.x + Math.sin(state.yaw) * 3.2,
    avatar.position.y + 2.45,
    avatar.position.z + Math.cos(state.yaw) * 3.2
  );
  state.camera.position.lerp(desired, 1 - Math.exp(-7 * delta));
  state.camera.lookAt(avatar.position.x, avatar.position.y + .85, avatar.position.z);
}

function finishSoloRagdoll() {
  const localWasRagdoll = state.localAvatar.userData.ragdoll;
  const spawn = { x: -20, z: -20 };
  state.localAvatar.userData.ragdoll = false;
  state.localAvatar.userData.ragdollPhysics = null;
  state.localAvatar.rotation.set(0, 0, 0);
  state.localAvatar.visible = false;
  state.localAvatar.position.set(spawn.x, 0, spawn.z);
  state.localAvatar.userData.targetPosition = state.localAvatar.position.clone();
  state.npcs.forEach((npc) => {
    if (!npc.userData.ragdoll) return;
    npc.userData.ragdoll = false;
    npc.userData.ragdollPhysics = null;
    npc.rotation.set(0, 0, 0);
    npc.position.set(npc.userData.spawnX ?? npc.position.x, 0, npc.userData.spawnZ ?? npc.position.z);
  });
  if (localWasRagdoll) {
    state.camera.position.set(spawn.x, 1.63, spawn.z);
    state.camera.rotation.set(state.pitch, state.yaw, 0);
    state.cameraMode = "first-person";
  }
  state.ragdoll = null;
  state.exploding = false;
  state.roundResolving = false;
  $("#explosion-overlay").classList.add("hidden");
  $("#explosion-overlay").classList.remove("ragdoll-active");
  $("#explosion-overlay p").textContent = "YOU GOT BOOMED";
  $("#explosion-overlay span").textContent = "Cartoon physics. Zero hard feelings.";
  state.round += 1;
  const possibleHolders = ["self", ...state.npcs.map((_, index) => `npc-${index}`)];
  state.bombHolder = possibleHolders[Math.floor(Math.random() * possibleHolders.length)];
  state.timeLeft = 19 + Math.random() * 8;
  $("#round-number").textContent = String(state.round).padStart(2, "0");
  updateBombUI();
}

function finishLocalRagdoll(spawn) {
  if (state.gameMode === "solo") {
    finishSoloRagdoll();
    return;
  }
  const safeSpawn = spawn || { x: state.camera.position.x, z: state.camera.position.z };
  state.localAvatar.userData.ragdoll = false;
  state.localAvatar.userData.ragdollPhysics = null;
  state.localAvatar.rotation.set(0, state.yaw, 0);
  state.localAvatar.visible = false;
  state.localAvatar.position.set(safeSpawn.x, 0, safeSpawn.z);
  state.camera.position.set(safeSpawn.x, 1.63, safeSpawn.z);
  state.camera.rotation.set(state.pitch, state.yaw, 0);
  state.cameraMode = "first-person";
  state.ragdoll = null;
  state.exploding = false;
  $("#explosion-overlay").classList.add("hidden");
  $("#explosion-overlay").classList.remove("ragdoll-active");
  updateBombUI();
}

function showTutorialStep() {
  const card = $("#tutorial-card");
  const steps = [
    ["YOUR CRASH COURSE · 1/3", "Meet your new problem.", "The red blinking bomb is in your hands. That little beep? It's a countdown, and it gets faster as the boom gets closer."],
    ["YOUR CRASH COURSE · 2/3", "Run. Jump. Don't wall-hug.", "Use WASD to move, your mouse to look, and Space to jump. If you hit a wall while holding the bomb, you go flying — in a very silly, very safe way."],
    ["YOUR CRASH COURSE · 3/3", "Pass it. Breathe. Repeat.", "Run into a bot (or player) to pass the bomb. The Backrooms and Office are free to explore. That's it. Go make questionable choices."]
  ];
  const [step, title, copy] = steps[state.tutorialStep];
  card.querySelector(".tutorial-step").textContent = step;
  card.querySelector("h3").textContent = title;
  card.querySelector("p").textContent = copy;
  $("#tutorial-next").innerHTML = state.tutorialStep === 2 ? "LET'S GO <span>→</span>" : "GOT IT <span>→</span>";
  card.classList.remove("hidden");
}

function playEmote(emote) {
  const names = { wave: "👋  LITTLE WAVE", dance: "✦  QUESTIONABLE DANCE" };
  const toastElement = $("#emote-toast");
  toastElement.textContent = names[emote] || emote.toUpperCase();
  toastElement.classList.remove("hidden");
  state.currentEmote = emote;
  if (state.camera) {
    const camera = state.camera;
    const startRotation = state.camera.rotation.z;
    const duration = emote === "dance" ? 850 : 500;
    const started = performance.now();
    const animate = () => {
      if (!state.running || state.paused || performance.now() - started > duration) {
        camera.rotation.z = startRotation;
        return;
      }
      const progress = (performance.now() - started) / duration;
      camera.rotation.z = Math.sin(progress * Math.PI * (emote === "dance" ? 6 : 2)) * (emote === "dance" ? .13 : .055);
      requestAnimationFrame(animate);
    };
    requestAnimationFrame(animate);
  }
  if (state.gameMode === "multi") state.socket?.emit("player:update", { x: state.camera.position.x, z: state.camera.position.z, yaw: state.yaw, emote });
  clearTimeout(playEmote.timer);
  playEmote.timer = setTimeout(() => {
    toastElement.classList.add("hidden");
    state.currentEmote = "";
  }, emote === "dance" ? 2400 : 1300);
}

function leaveGame() {
  state.running = false;
  state.gameStatus = "lobby";
  state.gameGeneration += 1;
  state.paused = false;
  document.exitPointerLock?.();
  $("#game-world").removeEventListener("click", requestPointerLock);
  if (state.socket) {
    state.socket.disconnect();
    state.socket = null;
  }
  if (state.renderer) {
    state.renderer.dispose();
    state.renderer = null;
  }
  if (state.audio) {
    state.audio.close().catch(() => {});
    state.audio = null;
  }
  setScreen("home");
}

function showPause() {
  state.paused = true;
  $("#pause-overlay").classList.remove("hidden");
}

document.addEventListener("pointerlockchange", () => {
  if (document.pointerLockElement === $("#game-world")) {
    state.mouseFree = false;
    $("#mouse-free-hint").classList.add("hidden");
    return;
  }
  if (state.running && state.gameStatus === "playing" && state.cameraMode === "first-person" && !state.paused && !state.mouseFree) showPause();
});
document.addEventListener("mousemove", (event) => {
  if (!state.running || state.paused || state.cameraMode !== "first-person" || document.pointerLockElement !== $("#game-world")) return;
  state.yaw -= event.movementX * .0022;
  state.pitch -= event.movementY * .0022;
  state.pitch = Math.max(-1.35, Math.min(1.35, state.pitch));
  state.camera.rotation.set(state.pitch, state.yaw, 0);
});
document.addEventListener("keydown", (event) => {
  if (state.running && ["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.code)) event.preventDefault();
  if (event.code === "KeyV" && state.running && state.gameStatus === "playing" && state.cameraMode === "first-person" && !event.repeat) {
    if (document.pointerLockElement === $("#game-world")) {
      state.mouseFree = true;
      $("#mouse-free-hint").classList.remove("hidden");
      document.exitPointerLock?.();
    } else {
      state.mouseFree = false;
      $("#mouse-free-hint").classList.add("hidden");
      requestPointerLock();
    }
    return;
  }
  if (event.code === "Escape" && state.running && state.gameStatus === "playing" && !state.paused) {
    showPause();
    return;
  }
  if (!state.running) return;
  state.keys.add(event.code);
  if (event.code === "Space" && !event.repeat) triggerJump();
  if (event.code === "Digit1" && !event.repeat) playEmote("wave");
  if (event.code === "Digit2" && !event.repeat) playEmote("dance");
});
document.addEventListener("keyup", (event) => state.keys.delete(event.code));
window.addEventListener("blur", () => state.keys.clear());
window.addEventListener("resize", () => {
  if (!state.renderer || !state.camera) return;
  state.camera.aspect = window.innerWidth / window.innerHeight;
  state.camera.updateProjectionMatrix();
  state.renderer.setSize(window.innerWidth, window.innerHeight);
});

$("#solo-button").addEventListener("click", () => startGame("solo"));
$("#multi-button").addEventListener("click", () => startGame("multi"));
$("#tutorial-open").addEventListener("click", () => startGame("solo", { tutorial: true }));
$("#account-button").addEventListener("click", () => openAuth("login"));
$("#logout-button").addEventListener("click", async () => {
  try {
    await api("/api/logout", "POST");
    state.user = null;
    updateAccountUI();
    toast("Logged out. See you in the blast zone.");
  } catch (error) { toast(error.message); }
});
$("#auth-close").addEventListener("click", () => {
  state.pendingGameMode = null;
  $("#auth-modal").classList.add("hidden");
});
$("#login-tab").addEventListener("click", () => setAuthMode("login"));
$("#register-tab").addEventListener("click", () => setAuthMode("register"));
$("#auth-modal").addEventListener("click", (event) => {
  if (event.target === $("#auth-modal")) {
    state.pendingGameMode = null;
    $("#auth-modal").classList.add("hidden");
  }
});
$("#auth-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("#auth-submit");
  button.disabled = true;
  $("#auth-error").textContent = "";
  try {
    const response = await api(`/api/${state.authMode === "register" ? "register" : "login"}`, "POST", {
      email: $("#email-input").value,
      password: $("#password-input").value
    });
    state.user = response.user;
    updateAccountUI();
    $("#auth-modal").classList.add("hidden");
    $("#auth-form").reset();
    toast(state.authMode === "register" ? "You're in. Go be a menace." : "Welcome back. The bomb missed you.");
    if (state.pendingGameMode === "multi" && state.currentScreen === "home") startGame("multi");
  } catch (error) {
    $("#auth-error").textContent = error.message;
  } finally { button.disabled = false; }
});
document.querySelectorAll(".look-option").forEach((option) => option.addEventListener("click", () => setLook(option.dataset.look)));
$("#save-look").addEventListener("click", async () => {
  if (!state.user) {
    openAuth("register");
    return;
  }
  try {
    const result = await api("/api/character", "PUT", { character: state.selectedLook });
    state.user = result.user;
    toast("New look saved. Looking dangerously good.");
  } catch (error) { toast(error.message); }
});
document.querySelectorAll(".back-button").forEach((button) => button.addEventListener("click", () => setScreen(button.dataset.screen)));
document.querySelector(".wordmark").addEventListener("click", (event) => { event.preventDefault(); setScreen("home"); });
$("#leave-game").addEventListener("click", leaveGame);
$("#lobby-start").addEventListener("click", beginRound);
$("#lobby-leave").addEventListener("click", leaveGame);
$("#pause-leave").addEventListener("click", leaveGame);
$("#resume-button").addEventListener("click", () => {
  state.paused = false;
  $("#pause-overlay").classList.add("hidden");
  requestPointerLock();
});
$("#tutorial-close").addEventListener("click", () => $("#tutorial-card").classList.add("hidden"));
$("#tutorial-next").addEventListener("click", () => {
  if (state.tutorialStep < 2) {
    state.tutorialStep += 1;
    showTutorialStep();
  } else $("#tutorial-card").classList.add("hidden");
});

// Expose the customization entry from the wordmark account area.
const customizeButton = document.createElement("button");
customizeButton.className = "button button-outline button-small";
customizeButton.textContent = "CUSTOMIZE";
customizeButton.addEventListener("click", () => {
  setLook(state.user?.character || "mint", false);
  setScreen("customize");
});
$(".account-area").insertBefore(customizeButton, $("#account-button"));

api("/api/me").then(({ user }) => {
  state.user = user;
  updateAccountUI();
}).catch(() => {
  $("#account-label").textContent = "PLAY AS GUEST";
});
