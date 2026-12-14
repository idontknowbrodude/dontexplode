import * as THREE from "/vendor/three/three.module.js";

const $ = (selector) => document.querySelector(selector);
const screens = { home: $("#home-screen"), customize: $("#customize-screen"), game: $("#game-screen") };
const state = {
  user: null,
  authMode: "login",
  selectedLook: "mint",
  currentScreen: "home",
  gameMode: "solo",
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
  npcs: [],
  keys: new Set(),
  yaw: Math.PI / 2,
  pitch: 0,
  velocityY: 0,
  onGround: true,
  bombHolder: "self",
  timeLeft: 21,
  round: 1,
  lastTick: 0,
  lastUpdate: 0,
  lastBeep: 0,
  audio: null,
  running: false,
  paused: false,
  exploding: false,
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

function updateEmoteAnimations(timestamp) {
  for (const avatar of state.remotePlayers.values()) {
    const active = avatar.userData.emote === "wave" || avatar.userData.emote === "dance";
    if (avatar.userData.leftArm) avatar.userData.leftArm.rotation.z = active && avatar.userData.emote === "wave"
      ? -.25 + Math.sin(timestamp * .018) * .75
      : -.25;
    if (avatar.userData.rightArm) avatar.userData.rightArm.rotation.z = active && avatar.userData.emote === "dance"
      ? .25 + Math.sin(timestamp * .012) * .8
      : .25;
    if (active && avatar.userData.emote === "dance") avatar.rotation.z = Math.sin(timestamp * .01) * .12;
    else avatar.rotation.z = 0;
  }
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
  state.gameGeneration += 1;
  const generation = state.gameGeneration;
  state.map = selectedMap();
  state.tutorial = tutorial;
  state.tutorialStep = 0;
  state.bombHolder = "self";
  state.timeLeft = 21;
  state.exploding = false;
  state.lastWallHit = 0;
  state.round = 1;
  state.running = true;
  state.paused = false;
  ensureAudio();
  state.remotePlayers.clear();
  $("#map-name").textContent = state.map === "office" ? "OFFICE AFTER HOURS" : "THE BACKROOMS";
  $("#room-label").textContent = mode === "multi" ? "FINDING A ROUND..." : "SOLO RUN";
  $("#round-number").textContent = "01";
  $("#explosion-overlay").classList.add("hidden");
  $("#pause-overlay").classList.add("hidden");
  $("#bomb-hud").classList.remove("not-holder");
  $("#game-message").textContent = "CLICK TO LOCK IN · THEN DON'T GET BOOMED";
  if (state.tutorial) showTutorialStep();
  else $("#tutorial-card").classList.add("hidden");
  setScreen("game");
  createWorld();
  if (mode === "multi") connectMultiplayer();
  else spawnNPCs();
  requestAnimationFrame((timestamp) => gameFrame(timestamp, generation));
  $("#game-world").addEventListener("click", requestPointerLock);
  setTimeout(requestPointerLock, 100);
}

function requestPointerLock() {
  if (state.running && !state.paused && document.pointerLockElement !== $("#game-world")) {
    ensureAudio();
    $("#game-world").requestPointerLock?.();
  }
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
      $("#game-message").textContent = "FIND THE BOMB HOLDER. GET CLOSE TO PASS IT.";
    });
  });
  socket.on("connect_error", () => {
    $("#game-message").textContent = "COULDN'T JOIN. CHECK YOUR CONNECTION AND LOG IN AGAIN.";
  });
  socket.on("game:joined", ({ roomId, spawn }) => {
    $("#room-label").textContent = `ROOM ${roomId}`;
    if (spawn && state.camera) state.camera.position.set(spawn.x, 1.63, spawn.z);
  });
  socket.on("game:state", (gameState) => {
    state.timeLeft = gameState.secondsLeft;
    state.round = gameState.round || state.round;
    $("#round-number").textContent = String(state.round).padStart(2, "0");
    if (gameState.holderId !== state.bombHolder) {
      state.previousBombHolder = state.bombHolder;
      state.bombHolder = gameState.holderId;
    }
    if (state.player) state.player.userData.serverHolder = gameState.holderId;
    updateBombUI();
    updateRemotePlayers(gameState.players);
  });
  socket.on("game:pass", ({ holderId }) => {
    const newHolder = holderId === socket.id ? "self" : holderId;
    state.bombHolder = newHolder;
    updateBombUI();
    toast(newHolder === "self" ? "OH NO, YOU'VE GOT THE BOOM!" : "NICE PASS. YOU'RE IN THE CLEAR (FOR NOW).");
    beep(700, 0.08);
  });
  socket.on("game:round", ({ round }) => {
    state.round = round;
    $("#round-number").textContent = String(round).padStart(2, "0");
  });
  socket.on("game:explosion", ({ holderId }) => {
    if (holderId === socket.id) showExplosion();
    else animateAvatarExplosion(state.remotePlayers.get(holderId));
  });
}

function createWorld() {
  const host = $("#game-world");
  host.replaceChildren();
  state.scene = new THREE.Scene();
  state.scene.background = new THREE.Color(state.map === "office" ? 0xb2a88f : 0xbfc6ad);
  state.scene.fog = new THREE.Fog(state.map === "office" ? 0xb2a88f : 0xbfc6ad, 17, 61);
  state.camera = new THREE.PerspectiveCamera(76, window.innerWidth / window.innerHeight, 0.1, 100);
  state.camera.rotation.order = "YXZ";
  state.scene.add(state.camera);
  state.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "low-power" });
  state.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
  state.renderer.setSize(window.innerWidth, window.innerHeight);
  state.renderer.shadowMap.enabled = true;
  state.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  state.renderer.toneMapping = THREE.ACESFilmicToneMapping;
  state.renderer.toneMappingExposure = 1.1;
  host.appendChild(state.renderer.domElement);
  state.scene.add(new THREE.HemisphereLight(0xe4e9dc, 0x646358, 2.15));
  const lamp = new THREE.DirectionalLight(0xffefd4, 2.8);
  lamp.position.set(-5, 14, 2);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(1024, 1024);
  state.scene.add(lamp);
  buildMap();
  state.player = state.camera;
  state.player.position.set(-20, 1.63, -20);
  state.yaw = Math.PI / 2;
  state.pitch = 0;
  state.camera.rotation.set(0, state.yaw, 0);
  state.velocityY = 0;
  state.onGround = true;
  state.npcs = [];
  state.remotePlayers.clear();
  buildHeldBomb();
}

function buildMap() {
  const rows = MAPS[state.map];
  const cell = 4;
  const offset = rows.length * cell / 2;
  const floorMaterial = new THREE.MeshStandardMaterial({ color: state.map === "office" ? 0x68685b : 0x777a6f, roughness: 0.92 });
  const wallMaterial = new THREE.MeshStandardMaterial({ color: state.map === "office" ? 0xc3b89e : 0xc8ccb7, roughness: 0.96 });
  const ceilingMaterial = new THREE.MeshStandardMaterial({ color: state.map === "office" ? 0xd5cfbc : 0xdde0d1, roughness: 1 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(rows.length * cell, rows.length * cell), floorMaterial);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.02;
  floor.receiveShadow = true;
  state.scene.add(floor);
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(rows.length * cell, rows.length * cell), ceilingMaterial);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = 4.2;
  state.scene.add(ceiling);
  state.world = { walls: [], open: [] };
  const geometry = new THREE.BoxGeometry(cell, 4.2, cell);
  rows.forEach((row, rz) => [...row].forEach((tile, cx) => {
    const x = cx * cell - offset + cell / 2;
    const z = rz * cell - offset + cell / 2;
    if (tile === "#") {
      const wall = new THREE.Mesh(geometry, wallMaterial);
      wall.position.set(x, 2.1, z);
      wall.castShadow = true;
      wall.receiveShadow = true;
      state.scene.add(wall);
      state.world.walls.push({ x, z });
    } else {
      state.world.open.push({ x, z });
      if (state.map === "office" && (cx + rz) % 4 === 1) {
        const desk = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.15, 2.2), new THREE.MeshStandardMaterial({ color: 0x795b43, roughness: .8 }));
        desk.position.set(x + .65, .57, z + .55);
        desk.castShadow = true;
        state.scene.add(desk);
        state.world.walls.push({ x: x + .65, z: z + .55, radius: 1.05 });
      }
    }
  }));
  if (state.map === "office") {
    for (let x = -20; x <= 20; x += 16) {
      for (let z = -20; z <= 20; z += 16) {
        const lamp = new THREE.PointLight(0xffe6ae, 3.2, 14, 2);
        lamp.position.set(x, 3.8, z);
        state.scene.add(lamp);
        const fixture = new THREE.Mesh(new THREE.BoxGeometry(1.2, .08, .42), new THREE.MeshBasicMaterial({ color: 0xfff0c1 }));
        fixture.position.set(x, 4.05, z);
        state.scene.add(fixture);
      }
    }
  } else {
    for (let x = -20; x <= 20; x += 16) {
      for (let z = -20; z <= 20; z += 16) {
        const light = new THREE.PointLight(0xf2e5ad, 1.1, 15, 2);
        light.position.set(x, 3.65, z);
        state.scene.add(light);
      }
    }
  }
}

function buildHeldBomb() {
  const group = new THREE.Group();
  const sleeve = new THREE.Mesh(new THREE.CapsuleGeometry(.085, .34, 4, 8), new THREE.MeshStandardMaterial({ color: LOOK_COLORS[state.user?.character] || LOOK_COLORS.mint, roughness: .8 }));
  sleeve.position.set(.32, -.53, -.55);
  sleeve.rotation.x = -.35;
  const hand = new THREE.Mesh(new THREE.SphereGeometry(.11, 12, 10), new THREE.MeshStandardMaterial({ color: 0xc98d68, roughness: .82 }));
  hand.position.set(.37, -.32, -.78);
  const shell = new THREE.Mesh(new THREE.SphereGeometry(.18, 20, 16), new THREE.MeshStandardMaterial({ color: 0x303235, metalness: .62, roughness: .3 }));
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(.043, .055, .08, 12), new THREE.MeshStandardMaterial({ color: 0xd8d1b3, metalness: .45, roughness: .4 }));
  cap.position.y = .19;
  const led = new THREE.Mesh(new THREE.SphereGeometry(.035, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff4b3b }));
  led.position.set(0, .04, -.16);
  group.add(sleeve, hand, shell, cap, led);
  group.position.set(0, 0, 0);
  shell.position.set(.39, -.36, -.89);
  cap.position.add(shell.position);
  led.position.add(shell.position);
  group.rotation.set(.03, 0, 0);
  group.userData.led = led;
  state.camera.add(group);
  state.bombMesh = group;
}

function spawnNPCs() {
  const open = state.world.open.filter((cell) => !(cell.x < -15 && cell.z < -15));
  for (let i = 0; i < 4; i++) {
    const cell = open[Math.floor(Math.random() * open.length)];
    const npc = createAvatar(["coral", "violet", "sunshine", "sky"][i], ["BOT BEAN", "MAYHEM", "WIGGLES", "BEEP"][i]);
    npc.position.set(cell.x, 0, cell.z);
    npc.userData.direction = Math.random() * Math.PI * 2;
    npc.userData.changeAt = performance.now() + Math.random() * 3000;
    npc.userData.isNpc = true;
    npc.userData.name = ["BOT BEAN", "MAYHEM", "WIGGLES", "BEEP"][i];
    state.scene.add(npc);
    state.npcs.push(npc);
  }
}

function createAvatar(color, name) {
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ color: LOOK_COLORS[color] || LOOK_COLORS.mint, roughness: .56 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(.37, .82, 5, 9), material);
  body.position.y = 1.02;
  body.castShadow = true;
  group.add(body);
  const armGeometry = new THREE.CapsuleGeometry(.105, .42, 4, 7);
  const leftArm = new THREE.Mesh(armGeometry, material);
  const rightArm = new THREE.Mesh(armGeometry, material);
  leftArm.position.set(-.42, .88, -.03);
  rightArm.position.set(.42, .88, -.03);
  leftArm.rotation.z = -.25;
  rightArm.rotation.z = .25;
  leftArm.castShadow = true;
  rightArm.castShadow = true;
  group.add(leftArm, rightArm);
  group.userData.leftArm = leftArm;
  group.userData.rightArm = rightArm;
  const bombProp = new THREE.Group();
  const bombShell = new THREE.Mesh(new THREE.SphereGeometry(.13, 12, 10), new THREE.MeshStandardMaterial({ color: 0x303235, metalness: .55, roughness: .35 }));
  const bombLight = new THREE.Mesh(new THREE.SphereGeometry(.035, 8, 8), new THREE.MeshBasicMaterial({ color: 0xff493d }));
  bombLight.position.set(0, .04, -.12);
  bombProp.add(bombShell, bombLight);
  bombProp.position.set(.42, .88, -.24);
  bombProp.visible = false;
  group.add(bombProp);
  group.userData.bombProp = bombProp;
  const white = new THREE.MeshStandardMaterial({ color: 0xfffdf5, roughness: .35 });
  const pupilMaterial = new THREE.MeshStandardMaterial({ color: 0x222529, roughness: .4 });
  [-.14, .14].forEach((x) => {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(.105, 12, 10), white);
    eye.position.set(x, 1.2, -.335);
    eye.scale.set(.78, 1, .65);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(.043, 10, 8), pupilMaterial);
    pupil.position.set(x, 1.2, -.405);
    group.add(eye, pupil);
  });
  const badge = makeNameBadge(name);
  badge.position.set(0, 2, 0);
  group.add(badge);
  return group;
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

function updateRemotePlayers(players = []) {
  if (!state.scene) return;
  const active = new Set();
  players.forEach((remote) => {
    if (remote.id === state.socket?.id) return;
    active.add(remote.id);
    let avatar = state.remotePlayers.get(remote.id);
    if (!avatar) {
      avatar = createAvatar(remote.character, remote.name);
      state.scene.add(avatar);
      state.remotePlayers.set(remote.id, avatar);
    }
    avatar.position.x += (remote.x - avatar.position.x) * .45;
    avatar.position.z += (remote.z - avatar.position.z) * .45;
    avatar.rotation.y = -remote.yaw;
    avatar.userData.emote = remote.emote;
  });
  for (const [id, avatar] of state.remotePlayers) {
    if (!active.has(id)) {
      state.scene.remove(avatar);
      state.remotePlayers.delete(id);
    }
  }
}

function wallAt(x, z, radius = .32) {
  const cell = 4;
  const offset = MAPS[state.map].length * cell / 2;
  const samples = [[0, 0], [radius, 0], [-radius, 0], [0, radius], [0, -radius]];
  return samples.some(([dx, dz]) => {
    const column = Math.floor((x + dx + offset) / cell);
    const row = Math.floor((z + dz + offset) / cell);
    if (row < 0 || column < 0 || row >= MAPS[state.map].length || column >= MAPS[state.map][row].length) return true;
    if (MAPS[state.map][row][column] === "#") return true;
    return state.world.walls.some((wall) => wall.radius && Math.hypot(x + dx - wall.x, z + dz - wall.z) < wall.radius);
  });
}

function triggerJump() {
  if (!state.onGround || !state.running || state.paused) return;
  state.velocityY = 6.7;
  state.onGround = false;
}

function updateMovement(delta) {
  const forward = Number(state.keys.has("KeyW") || state.keys.has("ArrowUp")) - Number(state.keys.has("KeyS") || state.keys.has("ArrowDown"));
  const side = Number(state.keys.has("KeyD") || state.keys.has("ArrowRight")) - Number(state.keys.has("KeyA") || state.keys.has("ArrowLeft"));
  const magnitude = Math.hypot(forward, side) || 1;
  const speed = state.keys.has("ShiftLeft") ? 8.3 : 6.1;
  const dx = (Math.sin(state.yaw) * forward + Math.cos(state.yaw) * side) / magnitude * speed * delta;
  const dz = (-Math.cos(state.yaw) * forward + Math.sin(state.yaw) * side) / magnitude * speed * delta;
  const oldX = state.camera.position.x;
  const oldZ = state.camera.position.z;
  const hitX = wallAt(oldX + dx, oldZ);
  if (!hitX) state.camera.position.x += dx;
  const hitZ = wallAt(state.camera.position.x, oldZ + dz);
  if (!hitZ) state.camera.position.z += dz;
  if ((hitX || hitZ) && performance.now() - state.lastWallHit > 1300) {
    state.lastWallHit = performance.now();
    if (state.gameMode === "solo" && state.bombHolder === "self") showExplosion();
    if (state.gameMode === "multi" && state.bombHolder === state.socket?.id) {
      state.socket.emit("player:wall-hit", { x: state.camera.position.x, z: state.camera.position.z });
    }
  }
  state.velocityY -= 17 * delta;
  state.camera.position.y += state.velocityY * delta;
  if (state.camera.position.y <= 1.63) {
    state.camera.position.y = 1.63;
    state.velocityY = 0;
    state.onGround = true;
  }
}

function updateNPCs(delta, now) {
  if (state.gameMode !== "solo") return;
  const playerPosition = state.camera.position;
  state.npcs.forEach((npc, index) => {
    if (now > npc.userData.changeAt) {
      npc.userData.direction += (Math.random() - .5) * 2.4;
      npc.userData.changeAt = now + 1300 + Math.random() * 2700;
    }
    const velocity = .85 + index * .12;
    const nextX = npc.position.x + Math.sin(npc.userData.direction) * velocity * delta;
    const nextZ = npc.position.z + Math.cos(npc.userData.direction) * velocity * delta;
    if (wallAt(nextX, nextZ, .35)) npc.userData.direction += Math.PI * (.7 + Math.random() * .6);
    else {
      npc.position.x = nextX;
      npc.position.z = nextZ;
    }
    npc.rotation.y = -npc.userData.direction;
    if (Math.hypot(playerPosition.x - npc.position.x, playerPosition.z - npc.position.z) < 1.05 && now - (state.lastPassAt || 0) > 950) {
      state.lastPassAt = now;
      if (state.bombHolder === "self") {
        state.bombHolder = `npc-${index}`;
        toast(`${npc.userData.name || "A BOT"} TOOK THE BOOM. CHASE THEM!`);
      } else if (state.bombHolder === `npc-${index}`) {
        state.bombHolder = "self";
        state.timeLeft = Math.max(4, state.timeLeft - 3);
        toast("YOU SNATCHED THE BOOM. DIVE!");
      }
      updateBombUI();
    }
    if (state.bombHolder === `npc-${index}` && now % 5000 < 25) npc.userData.direction += (Math.random() - .5) * 2;
  });
}

function updateBombUI() {
  const isHolder = state.bombHolder === "self" || state.bombHolder === state.socket?.id;
  $("#bomb-hud").classList.toggle("not-holder", !isHolder);
  if (state.bombMesh) state.bombMesh.visible = isHolder;
  state.npcs.forEach((npc, index) => {
    if (npc.userData.bombProp) npc.userData.bombProp.visible = state.bombHolder === `npc-${index}`;
  });
  for (const [id, avatar] of state.remotePlayers) {
    if (avatar.userData.bombProp) avatar.userData.bombProp.visible = state.bombHolder === id;
  }
  $("#game-message").textContent = isHolder ? "PASS IT TO A PLAYER. DON'T HUG A WALL." : "GET CLOSE TO THE BOMB HOLDER TO PASS IT.";
}

function animateAvatarExplosion(avatar) {
  if (!avatar || avatar.userData.exploding) return;
  avatar.userData.exploding = true;
  avatar.rotation.z = .85;
  avatar.position.y = 1.2;
  setTimeout(() => {
    avatar.rotation.z = 0;
    avatar.position.y = 0;
    avatar.userData.exploding = false;
  }, 1250);
}

function wallDistance() {
  const origin = state.camera.position.clone();
  const direction = new THREE.Vector3(Math.sin(state.yaw), 0, -Math.cos(state.yaw));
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

function updateBomb(delta, now) {
  if (state.gameMode === "solo") {
    state.timeLeft -= delta;
    if (state.timeLeft <= 0) {
      if (state.bombHolder === "self") showExplosion();
      else {
        const npcIndex = Number(state.bombHolder.replace("npc-", ""));
        animateAvatarExplosion(state.npcs[npcIndex]);
        state.round += 1;
        state.timeLeft = 19 + Math.random() * 8;
        state.bombHolder = `npc-${Math.floor(Math.random() * state.npcs.length)}`;
        $("#round-number").textContent = String(state.round).padStart(2, "0");
        updateBombUI();
      }
    }
  }
  const proximity = wallDistance();
  const speedFactor = proximity < 4 ? (4 - proximity) * .12 : 0;
  const interval = Math.max(.19, .9 - Math.max(0, 20 - state.timeLeft) * .032 - speedFactor);
  $(".bomb-light").style.animationDuration = `${interval}s`;
  if (now - state.lastBeep > interval * 1000) {
    state.lastBeep = now;
    if (state.bombHolder === "self" || state.bombHolder === state.socket?.id) beep(520 + speedFactor * 160, .09);
  }
  $("#timer-value").textContent = String(Math.max(0, Math.ceil(state.timeLeft))).padStart(2, "0");
  if (state.bombMesh) {
    const led = state.bombMesh.userData.led;
    if (led) led.material.color.setHex(Math.floor(now / (interval * 500)) % 2 ? 0xff3d35 : 0x7d1d1b);
  }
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
    updateEmoteAnimations(timestamp);
    if (state.gameMode === "multi" && state.socket?.connected && timestamp - state.lastUpdate > 90) {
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

function showExplosion() {
  if (state.exploding) return;
  state.exploding = true;
  const generation = state.gameGeneration;
  $("#explosion-overlay").classList.remove("hidden");
  state.camera.rotation.z = .18;
  state.camera.position.x -= Math.sin(state.yaw) * 1.1;
  state.camera.position.z += Math.cos(state.yaw) * 1.1;
  state.velocityY = 6.5;
  state.onGround = false;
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
  setTimeout(() => {
    if (generation !== state.gameGeneration) return;
    if (state.running) {
      $("#explosion-overlay").classList.add("hidden");
      state.camera.rotation.z = 0;
      state.exploding = false;
      if (state.gameMode === "solo") {
        state.round += 1;
        state.timeLeft = 19 + Math.random() * 8;
        state.bombHolder = `npc-${Math.floor(Math.random() * Math.max(1, state.npcs.length))}`;
        $("#round-number").textContent = String(state.round).padStart(2, "0");
        updateBombUI();
      }
    } else state.exploding = false;
  }, 1650);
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
  if (state.running && state.currentScreen === "game" && !document.pointerLockElement && !state.paused) showPause();
});
document.addEventListener("mousemove", (event) => {
  if (!state.running || state.paused || document.pointerLockElement !== $("#game-world")) return;
  state.yaw -= event.movementX * .0022;
  state.pitch -= event.movementY * .0022;
  state.pitch = Math.max(-1.35, Math.min(1.35, state.pitch));
  state.camera.rotation.set(state.pitch, state.yaw, 0);
});
document.addEventListener("keydown", (event) => {
  if (state.running && ["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.code)) event.preventDefault();
  if (event.code === "Escape" && state.running && !state.paused) {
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
