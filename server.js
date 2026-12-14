const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const { Server } = require("socket.io");

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.join(__dirname, "data");
const USERS_FILE = path.join(DATA_DIR, "users.json");
const app = express();
const httpServer = http.createServer(app);
const io = new Server(httpServer);
if (process.env.NODE_ENV === "production") app.set("trust proxy", 1);
const sessionMiddleware = session({
  name: "dont-explode.sid",
  secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex"),
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 1000 * 60 * 60 * 24 * 7 }
});

app.use(express.json({ limit: "16kb" }));
app.use(sessionMiddleware);
app.use("/vendor/three", express.static(path.join(__dirname, "node_modules/three/build")));
app.use(express.static(path.join(__dirname, "public")));
io.engine.use(sessionMiddleware);

function readUsers() {
  try {
    return JSON.parse(fs.readFileSync(USERS_FILE, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

function writeUsers(users) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2), { mode: 0o600 });
}

function publicUser(user) {
  return { email: user.email, character: user.character || "mint" };
}

function requireLogin(req, res, next) {
  if (!req.session.email) return res.status(401).json({ error: "Please log in to continue." });
  next();
}

app.get("/api/me", (req, res) => {
  if (!req.session.email) return res.json({ user: null });
  const user = readUsers()[req.session.email];
  if (!user) {
    req.session.destroy(() => {});
    return res.json({ user: null });
  }
  res.json({ user: publicUser(user) });
});

app.post("/api/register", async (req, res) => {
  const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: "Enter a valid email address." });
  }
  if (password.length < 8 || password.length > 128) {
    return res.status(400).json({ error: "Your password must be between 8 and 128 characters." });
  }
  const users = readUsers();
  if (users[email]) return res.status(409).json({ error: "An account with that email already exists." });
  users[email] = { email, passwordHash: await bcrypt.hash(password, 12), character: "mint" };
  writeUsers(users);
  req.session.regenerate((error) => {
    if (error) return res.status(500).json({ error: "Could not start your session. Please try again." });
    req.session.email = email;
    res.status(201).json({ user: publicUser(users[email]) });
  });
});

app.post("/api/login", async (req, res) => {
  const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";
  const user = readUsers()[email];
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    return res.status(401).json({ error: "Email or password is incorrect." });
  }
  req.session.regenerate((error) => {
    if (error) return res.status(500).json({ error: "Could not start your session. Please try again." });
    req.session.email = email;
    res.json({ user: publicUser(user) });
  });
});

app.post("/api/logout", (req, res) => {
  req.session.destroy((error) => {
    if (error) return res.status(500).json({ error: "Could not log out. Please try again." });
    res.clearCookie("dont-explode.sid");
    res.json({ ok: true });
  });
});

app.put("/api/character", requireLogin, (req, res) => {
  const allowed = ["mint", "coral", "violet", "sunshine", "sky"];
  if (!allowed.includes(req.body.character)) return res.status(400).json({ error: "Choose one of the available characters." });
  const users = readUsers();
  const user = users[req.session.email];
  if (!user) return res.status(401).json({ error: "Your account could not be found. Please log in again." });
  user.character = req.body.character;
  writeUsers(users);
  res.json({ user: publicUser(user) });
});

const rooms = new Map();
const COLORS = new Set(["mint", "coral", "violet", "sunshine", "sky"]);
const MAX_PLAYERS = 8;
const NPC_NAMES = ["BOT BEAN", "MAYHEM", "WIGGLES", "BEEP", "SPLAT", "CHAOS"];
const NPC_LINES = [
  "I have a plan. It is mostly running.",
  "This maze has terrible vibes.",
  "I was promised snacks in the lobby.",
  "If I stand still, maybe the bomb forgets me.",
  "My knees are mostly decorative.",
  "I regret learning what this button does.",
  "I am running at a very professional speed.",
  "That was not the exit. Again."
];
const MAP_TILES = {
  maze: [
    "#############", "#.....#.....#", "#.###.#.###.#", "#...#...#...#",
    "###.#####.###", "#...#...#...#", "#.###.#.###.#", "#.....#.....#",
    "#.###.###.###", "#...#...#...#", "###.###.###.#", "#...........#", "#############"
  ],
  office: [
    "#############", "#.....#.....#", "#.....#.....#", "#...........#",
    "#.##..#..##.#", "#.....#.....#", "#.....#.....#", "#...........#",
    "#.##..#..##.#", "#.....#.....#", "#.....#.....#", "#...........#", "#############"
  ]
};

function isOpenTile(mapName, row, column) {
  const rows = MAP_TILES[mapName];
  if (row < 0 || column < 0 || row >= rows.length || column >= rows[row].length) return false;
  if (rows[row][column] === "#") return false;
  return mapName !== "office" || (row + column) % 4 !== 1;
}

function openTiles(mapName) {
  return MAP_TILES[mapName].flatMap((line, row) => [...line].map((tile, column) => ({ tile, row, column })))
    .filter(({ row, column }) => isOpenTile(mapName, row, column))
    .map(({ row, column }) => ({ x: column * 4 - 24, z: row * 4 - 24, row, column }));
}

function findWaypoint(mapName, x, z, targetX, targetZ) {
  const rows = MAP_TILES[mapName];
  const toCell = (value) => Math.max(0, Math.min(rows.length - 1, Math.floor((value + 26) / 4)));
  const start = { row: toCell(z), column: toCell(x) };
  let goal = { row: toCell(targetZ), column: toCell(targetX) };
  if (!isOpenTile(mapName, goal.row, goal.column)) {
    goal = openTiles(mapName).sort((a, b) => Math.hypot(a.x - targetX, a.z - targetZ) - Math.hypot(b.x - targetX, b.z - targetZ))[0];
  }
  if (!isOpenTile(mapName, start.row, start.column)) {
    const nearest = openTiles(mapName).sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))[0];
    start.row = nearest.row;
    start.column = nearest.column;
  }
  const key = (cell) => `${cell.row},${cell.column}`;
  const startKey = key(start);
  const goalKey = key(goal);
  if (startKey === goalKey) return { x: targetX, z: targetZ };
  const queue = [start];
  const previous = new Map([[startKey, null]]);
  const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let cursor = 0; cursor < queue.length && !previous.has(goalKey); cursor++) {
    const cell = queue[cursor];
    for (const [dr, dc] of directions) {
      const next = { row: cell.row + dr, column: cell.column + dc };
      const nextKey = key(next);
      if (!isOpenTile(mapName, next.row, next.column) || previous.has(nextKey)) continue;
      previous.set(nextKey, key(cell));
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

function findSpawn(room) {
  const occupied = roomEntities(room);
  return openTiles(room.map).find((spawn) => occupied.every((entity) => Math.hypot(entity.x - spawn.x, entity.z - spawn.z) > 1.5))
    || openTiles(room.map)[0];
}

function blockedAt(mapName, x, z, radius = .32) {
  const rows = MAP_TILES[mapName];
  const offset = rows.length * 2;
  const cell = 4;
  const minColumn = Math.floor((x - radius + offset) / cell);
  const maxColumn = Math.floor((x + radius + offset) / cell);
  const minRow = Math.floor((z - radius + offset) / cell);
  const maxRow = Math.floor((z + radius + offset) / cell);
  for (let row = minRow; row <= maxRow; row++) {
    for (let column = minColumn; column <= maxColumn; column++) {
      if (row < 0 || column < 0 || row >= rows.length || column >= rows[row].length) return true;
      const centerX = column * cell - offset + cell / 2;
      const centerZ = row * cell - offset + cell / 2;
      if (rows[row][column] === "#") {
        const closestX = Math.max(centerX - cell / 2, Math.min(centerX + cell / 2, x));
        const closestZ = Math.max(centerZ - cell / 2, Math.min(centerZ + cell / 2, z));
        if ((x - closestX) ** 2 + (z - closestZ) ** 2 < radius ** 2) return true;
      }
      if (mapName === "office" && (row + column) % 4 === 1) {
        const deskX = centerX + .45;
        const deskZ = centerZ + .2;
        const closestX = Math.max(deskX - .9, Math.min(deskX + .9, x));
        const closestZ = Math.max(deskZ - .6, Math.min(deskZ + .6, z));
        if ((x - closestX) ** 2 + (z - closestZ) ** 2 < radius ** 2) return true;
      }
    }
  }
  return false;
}

function explodeEntity(room, entity, now = Date.now()) {
  if (!entity || entity.ragdoll) return;
  const yaw = Number.isFinite(entity.yaw) ? entity.yaw : 0;
  entity.ragdoll = {
    until: now + 2300,
    vx: Math.sin(yaw) * 6.2,
    vy: 7.1,
    vz: Math.cos(yaw) * 6.2,
    lastAt: now
  };
  room.holderId = null;
  room.explodesAt = 0;
  room.restartAt = now + 2600;
  room.lastPassAt = now;
  io.to(room.id).emit("game:ragdoll", { entityId: entity.id, duration: 2300 });
  broadcastRoom(room);
}

function updateNpcBrains(room, now, delta) {
  const entities = roomEntities(room);
  const holder = entities.find((entity) => entity.id === room.holderId);
  for (const npc of room.npcs) {
    if (npc.ragdoll) continue;
    if (now >= npc.nextChatterAt) {
      npc.speech = { text: NPC_LINES[Math.floor(Math.random() * NPC_LINES.length)], until: now + 3300 };
      npc.nextChatterAt = now + 6500 + Math.random() * 8500;
    }
    if (room.status !== "playing") continue;

    let targetX;
    let targetZ;
    let intent = "wander";
    if (room.holderId === npc.id) {
      const target = entities
        .filter((entity) => entity.id !== npc.id && !entity.ragdoll)
        .sort((a, b) => Math.hypot(a.x - npc.x, a.z - npc.z) - Math.hypot(b.x - npc.x, b.z - npc.z))[0];
      if (target) {
        targetX = target.x;
        targetZ = target.z;
        intent = "chase";
      }
    } else if (holder && !holder.ragdoll && Math.hypot(holder.x - npc.x, holder.z - npc.z) < 13) {
      const awayX = npc.x - holder.x;
      const awayZ = npc.z - holder.z;
      const length = Math.hypot(awayX, awayZ) || 1;
      targetX = npc.x + awayX / length * 9;
      targetZ = npc.z + awayZ / length * 9;
      intent = "flee";
    } else if (now >= npc.nextWanderAt) {
      const destination = openTiles(room.map)[Math.floor(Math.random() * openTiles(room.map).length)];
      targetX = destination.x;
      targetZ = destination.z;
      npc.nextWanderAt = now + 4500 + Math.random() * 4500;
      intent = "wander";
    }

    if (Number.isFinite(targetX) && (npc.intent !== intent || now >= npc.nextPathAt)) {
      npc.intent = intent;
      npc.pathTarget = findWaypoint(room.map, npc.x, npc.z, targetX, targetZ);
      npc.nextPathAt = now + 700;
    }
    const waypoint = npc.pathTarget;
    if (!waypoint) continue;
    const dx = waypoint.x - npc.x;
    const dz = waypoint.z - npc.z;
    const distance = Math.hypot(dx, dz);
    if (distance < .45) {
      npc.pathTarget = null;
      npc.nextPathAt = 0;
      continue;
    }
    const speed = intent === "chase" ? 7.1 : intent === "flee" ? 6.6 : 2.4;
    const desiredVx = dx / distance * speed;
    const desiredVz = dz / distance * speed;
    const acceleration = 12 * delta;
    npc.vx += Math.max(-acceleration, Math.min(acceleration, desiredVx - npc.vx));
    npc.vz += Math.max(-acceleration, Math.min(acceleration, desiredVz - npc.vz));
    const nextX = npc.x + npc.vx * delta;
    const nextZ = npc.z + npc.vz * delta;
    if (blockedAt(room.map, nextX, nextZ, .34)) {
      if (room.holderId === npc.id) explodeEntity(room, npc, now);
      npc.vx = 0;
      npc.vz = 0;
      npc.nextPathAt = 0;
      continue;
    }
    npc.x = nextX;
    npc.z = nextZ;
    npc.yaw = Math.atan2(-npc.vx, -npc.vz);
  }
}

function updateRagdolls(room, now) {
  for (const entity of roomEntities(room)) {
    if (!entity.ragdoll) continue;
    const delta = Math.min(.1, Math.max(0, (now - entity.ragdoll.lastAt) / 1000));
    entity.ragdoll.lastAt = now;
    entity.x += entity.ragdoll.vx * delta;
    entity.z += entity.ragdoll.vz * delta;
    entity.y += entity.ragdoll.vy * delta;
    entity.ragdoll.vy -= 17 * delta;
    entity.ragdoll.vx *= Math.exp(-.6 * delta);
    entity.ragdoll.vz *= Math.exp(-.6 * delta);
    if (entity.y < 0) {
      entity.y = 0;
      entity.ragdoll.vy = Math.max(0, entity.ragdoll.vy * -.16);
    }
    if (now >= entity.ragdoll.until) {
      entity.x = entity.spawn.x;
      entity.z = entity.spawn.z;
      entity.y = 0;
      entity.vx = 0;
      entity.vz = 0;
      entity.ragdoll = null;
      io.to(room.id).emit("game:ragdoll-end", { entityId: entity.id, spawn: entity.spawn });
    }
  }
}

function roomEntities(room) {
  return [...room.players.values(), ...room.npcs];
}

function roomSnapshot(room) {
  return {
    players: [...room.players.values()].map(({ id, name, character, x, y, z, yaw, emote, ragdoll }) => ({ id, name, character, x, y, z, yaw, emote, ragdoll: Boolean(ragdoll) })),
    npcs: room.npcs.map(({ id, name, character, x, y, z, yaw, emote, speech, ragdoll }) => ({
      id, name, character, x, y, z, yaw, emote,
      speech: speech && speech.until > Date.now() ? speech.text : null,
      ragdoll: Boolean(ragdoll)
    })),
    status: room.status,
    holderId: room.holderId,
    secondsLeft: room.explodesAt ? Math.max(0, Math.ceil((room.explodesAt - Date.now()) / 1000)) : 0,
    round: room.round,
    map: room.map
  };
}

function nearWall(mapName, x, z) {
  const rows = MAP_TILES[mapName];
  const offset = rows.length * 2;
  for (let row = 0; row < rows.length; row++) {
    for (let column = 0; column < rows[row].length; column++) {
      if (rows[row][column] !== "#") continue;
      const wallX = column * 4 - offset + 2;
      const wallZ = row * 4 - offset + 2;
      if (Math.abs(x - wallX) < 2.45 && Math.abs(z - wallZ) < 2.45) return true;
    }
  }
  if (mapName === "office") {
    for (let row = 0; row < rows.length; row++) {
      for (let column = 0; column < rows[row].length; column++) {
        if ((row + column) % 4 !== 1) continue;
        const deskX = column * 4 - offset + 2.45;
        const deskZ = row * 4 - offset + 2.2;
        const dx = Math.max(0, Math.abs(x - deskX) - .9);
        const dz = Math.max(0, Math.abs(z - deskZ) - .6);
        if (Math.hypot(dx, dz) < .48) return true;
      }
    }
  }
  return false;
}

function broadcastRoom(room) {
  io.to(room.id).emit("game:state", roomSnapshot(room));
}

function startRound(room) {
  const entities = roomEntities(room);
  if (!entities.length) return;
  room.status = "playing";
  room.round += 1;
  room.holderId = entities[Math.floor(Math.random() * entities.length)].id;
  room.lastPassAt = Date.now();
  room.restartAt = 0;
  for (const entity of entities) {
    entity.ragdoll = null;
    entity.y = 0;
  }
  room.explodesAt = Date.now() + 18000 + Math.floor(Math.random() * 9000);
  io.to(room.id).emit("game:round", { round: room.round, holderId: room.holderId });
  broadcastRoom(room);
}

function findRoom(mapName) {
  for (const room of rooms.values()) {
    if (room.map === mapName && room.status === "lobby" && room.players.size < MAX_PLAYERS) return room;
  }
  const id = crypto.randomUUID().slice(0, 8).toUpperCase();
  const spawns = openTiles(mapName);
  const room = {
    id,
    map: mapName,
    status: "lobby",
    players: new Map(),
    npcs: spawns.slice(2, 5).map((spawn, index) => ({
      id: `npc-${index}`,
      name: NPC_NAMES[index],
      character: ["coral", "violet", "sunshine"][index],
      x: spawn.x,
      y: 0,
      z: spawn.z,
      yaw: 0,
      vx: 0,
      vz: 0,
      spawn: { x: spawn.x, z: spawn.z },
      pathTarget: null,
      nextPathAt: 0,
      nextWanderAt: Date.now() + 3000 + Math.random() * 3000,
      nextChatterAt: Date.now() + 2500 + Math.random() * 5000,
      speech: null,
      ragdoll: null
    })),
    holderId: null,
    explodesAt: 0,
    restartAt: 0,
    round: 0,
    lastPassAt: 0,
    lastTickAt: Date.now(),
    lastBroadcastAt: Date.now()
  };
  rooms.set(id, room);
  return room;
}

io.on("connection", (socket) => {
  const userEmail = socket.request.session?.email;
  if (!userEmail) {
    socket.disconnect(true);
    return;
  }

  const profile = readUsers()[userEmail];
  if (!profile) {
    socket.disconnect(true);
    return;
  }
  let room;

  socket.on("queue:join", (payload, callback) => {
    const mapName = payload?.map === "office" ? "office" : "maze";
    if (room) leaveRoom();
    room = findRoom(mapName);
    const spawn = findSpawn(room);
    const player = {
      id: socket.id,
      name: userEmail.split("@")[0].slice(0, 18),
      character: COLORS.has(profile.character) ? profile.character : "mint",
      x: spawn.x,
      y: 0,
      z: spawn.z,
      yaw: 0,
      vx: 0,
      vz: 0,
      spawn: { x: spawn.x, z: spawn.z },
      emote: null,
      ragdoll: null
    };
    room.players.set(socket.id, player);
    socket.join(room.id);
    socket.emit("game:joined", { roomId: room.id, map: room.map, spawn });
    if (typeof callback === "function") callback({ roomId: room.id, map: room.map, spawn });
    broadcastRoom(room);
  });

  socket.on("game:start", (callback) => {
    if (!room || room.status !== "lobby") return;
    startRound(room);
    if (typeof callback === "function") callback({ started: true, round: room.round });
  });

  socket.on("player:update", (update) => {
    if (!room || room.status !== "playing") return;
    const player = room.players.get(socket.id);
    if (!player || player.ragdoll) return;
    if (Number.isFinite(update?.x)) player.x = Math.max(-35, Math.min(35, update.x));
    if (Number.isFinite(update?.z)) player.z = Math.max(-35, Math.min(35, update.z));
    if (Number.isFinite(update?.yaw)) player.yaw = update.yaw;
    if (typeof update?.emote === "string") player.emote = update.emote.slice(0, 16);
  });

  socket.on("player:wall-hit", (position) => {
    if (!room || room.status !== "playing" || room.holderId !== socket.id) return;
    if (!Number.isFinite(position?.x) || !Number.isFinite(position?.z)) return;
    const player = room.players.get(socket.id);
    if (!player || Math.hypot(position.x - player.x, position.z - player.z) > 1.25) return;
    if (!nearWall(room.map, position.x, position.z)) return;
    explodeEntity(room, player);
  });

  function leaveRoom() {
    if (!room) return;
    const oldRoom = room;
    oldRoom.players.delete(socket.id);
    socket.leave(oldRoom.id);
    if (!oldRoom.players.size) {
      rooms.delete(oldRoom.id);
    } else {
      if (oldRoom.holderId === socket.id) startRound(oldRoom);
      broadcastRoom(oldRoom);
    }
    room = undefined;
  }

  socket.on("disconnect", leaveRoom);
});

setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (!room.players.size) continue;
    const delta = Math.min(.1, Math.max(.01, (now - room.lastTickAt) / 1000));
    room.lastTickAt = now;
    updateNpcBrains(room, now, delta);
    updateRagdolls(room, now);
    if (room.status === "playing") {
      if (room.restartAt && now >= room.restartAt) {
        startRound(room);
      } else if (room.holderId) {
        const entities = roomEntities(room);
        const holder = entities.find((entity) => entity.id === room.holderId);
        if (!holder) {
          startRound(room);
        } else {
          const nextHolder = entities
            .filter((entity) => entity.id !== holder.id && !entity.ragdoll)
            .sort((a, b) => Math.hypot(a.x - holder.x, a.z - holder.z) - Math.hypot(b.x - holder.x, b.z - holder.z))[0];
          if (nextHolder && now - room.lastPassAt > 850 && Math.hypot(nextHolder.x - holder.x, nextHolder.z - holder.z) < 1.55) {
            room.holderId = nextHolder.id;
            room.lastPassAt = now;
            room.explodesAt = Math.max(now + 6000, room.explodesAt - 2500);
            io.to(room.id).emit("game:pass", { holderId: room.holderId });
          }
          if (now >= room.explodesAt) explodeEntity(room, holder, now);
        }
      }
    }
    const broadcastInterval = room.status === "playing" ? 100 : 350;
    if (now - room.lastBroadcastAt >= broadcastInterval) {
      room.lastBroadcastAt = now;
      broadcastRoom(room);
    }
  }
}, 50);

httpServer.listen(PORT, () => {
  console.log(`Don't Explode is running at http://localhost:${PORT}`);
});
