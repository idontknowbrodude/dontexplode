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

function roomSnapshot(room) {
  return {
    players: [...room.players.values()].map(({ id, name, character, x, z, yaw, emote }) => ({ id, name, character, x, z, yaw, emote })),
    holderId: room.holderId,
    secondsLeft: Math.max(0, Math.ceil((room.explodesAt - Date.now()) / 1000)),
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
  return false;
}

function broadcastRoom(room) {
  io.to(room.id).emit("game:state", roomSnapshot(room));
}

function startRound(room) {
  const players = [...room.players.values()];
  if (!players.length) return;
  room.round += 1;
  room.holderId = players[Math.floor(Math.random() * players.length)].id;
  room.lastPassAt = Date.now();
  room.explodesAt = Date.now() + 18000 + Math.floor(Math.random() * 9000);
  io.to(room.id).emit("game:round", { round: room.round, holderId: room.holderId });
  broadcastRoom(room);
}

function findRoom(mapName) {
  for (const room of rooms.values()) {
    if (room.map === mapName && room.players.size < MAX_PLAYERS) return room;
  }
  const id = crypto.randomUUID().slice(0, 8).toUpperCase();
  const room = { id, map: mapName, players: new Map(), holderId: null, explodesAt: 0, round: 0, lastPassAt: 0 };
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
    const spawnTile = MAP_TILES[mapName].flatMap((row, rz) => [...row].map((tile, cx) => ({ tile, cx, rz })))
      .filter(({ tile }) => tile !== "#")
      .find(({ cx, rz }) => {
        const x = cx * 4 - 24;
        const z = rz * 4 - 24;
        return ![...room.players.values()].some((player) => Math.hypot(player.x - x, player.z - z) < 1);
      });
    const spawn = { x: spawnTile.cx * 4 - 24, z: spawnTile.rz * 4 - 24 };
    const player = {
      id: socket.id,
      name: userEmail.split("@")[0].slice(0, 18),
      character: COLORS.has(profile.character) ? profile.character : "mint",
      x: spawn.x,
      z: spawn.z,
      yaw: 0,
      emote: null
    };
    room.players.set(socket.id, player);
    socket.join(room.id);
    socket.emit("game:joined", { roomId: room.id, map: room.map, spawn });
    if (typeof callback === "function") callback({ roomId: room.id, map: room.map, spawn });
    if (!room.holderId) startRound(room);
    broadcastRoom(room);
  });

  socket.on("player:update", (update) => {
    if (!room) return;
    const player = room.players.get(socket.id);
    if (!player) return;
    if (Number.isFinite(update?.x)) player.x = Math.max(-35, Math.min(35, update.x));
    if (Number.isFinite(update?.z)) player.z = Math.max(-35, Math.min(35, update.z));
    if (Number.isFinite(update?.yaw)) player.yaw = update.yaw;
    if (typeof update?.emote === "string") player.emote = update.emote.slice(0, 16);
  });

  socket.on("player:wall-hit", (position) => {
    if (!room || room.holderId !== socket.id) return;
    if (!Number.isFinite(position?.x) || !Number.isFinite(position?.z)) return;
    if (!nearWall(room.map, position.x, position.z)) return;
    io.to(room.id).emit("game:explosion", { holderId: socket.id });
    startRound(room);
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
  for (const room of rooms.values()) {
    if (!room.players.size) continue;
    const players = [...room.players.values()];
    const holder = room.players.get(room.holderId);
    if (!holder) {
      startRound(room);
      continue;
    }
    const nextHolder = players
      .filter((player) => player.id !== holder.id)
      .sort((a, b) => Math.hypot(a.x - holder.x, a.z - holder.z) - Math.hypot(b.x - holder.x, b.z - holder.z))[0];
    if (nextHolder && Date.now() - room.lastPassAt > 1100 && Math.hypot(nextHolder.x - holder.x, nextHolder.z - holder.z) < 1.65) {
      room.holderId = nextHolder.id;
      room.lastPassAt = Date.now();
      room.explodesAt = Math.max(Date.now() + 5000, room.explodesAt - 3500);
      io.to(room.id).emit("game:pass", { holderId: room.holderId });
    }
    if (Date.now() >= room.explodesAt) {
      io.to(room.id).emit("game:explosion", { holderId: room.holderId });
      startRound(room);
    } else {
      broadcastRoom(room);
    }
  }
}, 250);

httpServer.listen(PORT, () => {
  console.log(`Don't Explode is running at http://localhost:${PORT}`);
});
