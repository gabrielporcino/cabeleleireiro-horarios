const express = require("express");
const cors = require("cors");
const path = require("path");
const Database = require("better-sqlite3");

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const db = new Database("hairstylos.db");

// ---------- DB init ----------
db.exec(`
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  duration_min INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS business_hours (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dow INTEGER NOT NULL,            -- 0=Sun ... 6=Sat
  open_min INTEGER NOT NULL,       -- minutes since 00:00
  close_min INTEGER NOT NULL,      -- minutes since 00:00
  slot_step_min INTEGER NOT NULL DEFAULT 10
);

CREATE TABLE IF NOT EXISTS blocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,              -- YYYY-MM-DD
  start_min INTEGER NOT NULL,
  end_min INTEGER NOT NULL,
  reason TEXT
);

CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  service_id INTEGER NOT NULL,
  date TEXT NOT NULL,              -- YYYY-MM-DD
  start_min INTEGER NOT NULL,
  end_min INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'confirmed', -- confirmed|cancelled
  created_at TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id),
  FOREIGN KEY(service_id) REFERENCES services(id)
);

CREATE INDEX IF NOT EXISTS idx_bookings_date ON bookings(date);
`);

function nowIso() {
  return new Date().toISOString();
}

function toMin(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}
function fromMin(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0");
}
function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }

function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

function getDow(dateStr) {
  const [y, mo, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, mo - 1, d);
  return dt.getDay();
}

function getBusinessHours(dateStr) {
  const dow = getDow(dateStr);
  const row = db.prepare(`SELECT * FROM business_hours WHERE dow=?`).get(dow);
  return row || null;
}

function getBlocks(dateStr) {
  return db.prepare(`SELECT * FROM blocks WHERE date=?`).all(dateStr);
}

function getConfirmedBookings(dateStr) {
  return db.prepare(`SELECT * FROM bookings WHERE date=? AND status='confirmed'`).all(dateStr);
}

function computeFreeSlots({ date, serviceDuration, preferredPeriod }) {
  const bh = getBusinessHours(date);
  if (!bh) return [];

  const blocks = getBlocks(date);
  const bookings = getConfirmedBookings(date);

  const open = bh.open_min;
  const close = bh.close_min;
  const step = bh.slot_step_min;

  const slots = [];
  for (let start = open; start + serviceDuration <= close; start += step) {
    const end = start + serviceDuration;

    // respect blocks
    let blocked = false;
    for (const b of blocks) {
      if (overlaps(start, end, b.start_min, b.end_min)) { blocked = true; break; }
    }
    if (blocked) continue;

    // respect bookings
    let busy = false;
    for (const bk of bookings) {
      if (overlaps(start, end, bk.start_min, bk.end_min)) { busy = true; break; }
    }
    if (busy) continue;

    slots.push({ start_min: start, end_min: end });
  }

  // Suggest "best slot":
  // Score = closeness to preferred period + "gap filling" heuristic (favor near existing bookings).
  // Preferred period windows:
  const periodWindows = {
    manha: [9 * 60, 12 * 60],
    tarde: [12 * 60, 18 * 60],
    noite: [18 * 60, 21 * 60],
  };
  const [pStart, pEnd] = periodWindows[preferredPeriod] || [open, close];

  function distToWindow(t) {
    if (t < pStart) return pStart - t;
    if (t > pEnd) return t - pEnd;
    return 0;
  }

  function nearestBookingDistance(t) {
    if (bookings.length === 0) return 9999;
    let best = 9999;
    for (const bk of bookings) {
      best = Math.min(best, Math.abs(t - bk.start_min), Math.abs(t - bk.end_min));
    }
    return best;
  }

  const scored = slots.map(s => {
    const mid = Math.floor((s.start_min + s.end_min) / 2);
    const prefScore = -distToWindow(mid);              // closer is better
    const gapScore = -nearestBookingDistance(s.start_min); // closer to existing bookings is better
    const total = (prefScore * 1.0) + (gapScore * 0.25);
    return { ...s, score: total };
  }).sort((a, b) => b.score - a.score);

  const bestStart = scored[0]?.start_min ?? null;
  return slots.map(s => ({
    ...s,
    start_hhmm: fromMin(s.start_min),
    end_hhmm: fromMin(s.end_min),
    is_best: bestStart !== null && s.start_min === bestStart
  }));
}

// ---------- Seed defaults ----------
const hasServices = db.prepare(`SELECT COUNT(*) as c FROM services`).get().c > 0;
if (!hasServices) {
  const ins = db.prepare(`INSERT INTO services (name, price_cents, duration_min, active) VALUES (?,?,?,1)`);
  ins.run("Corte", 4000, 40);
  ins.run("Barba", 3000, 30);
  ins.run("Sobrancelha", 1000, 15);
  ins.run("Corte + barba", 7000, 60);
  ins.run("Corte + sobrancelha", 5000, 50);
}

const hasBH = db.prepare(`SELECT COUNT(*) as c FROM business_hours`).get().c > 0;
if (!hasBH) {
  // Tue-Sat 09:00-19:00 (dow 2..6). Sunday closed, Monday closed by omission.
  const ins = db.prepare(`INSERT INTO business_hours (dow, open_min, close_min, slot_step_min) VALUES (?,?,?,10)`);
  for (let dow = 2; dow <= 6; dow++) ins.run(dow, toMin("09:00"), toMin("19:00"), 10);
}

// ---------- API ----------
app.get("/api/services", (req, res) => {
  const rows = db.prepare(`SELECT * FROM services WHERE active=1 ORDER BY id`).all();
  res.json(rows);
});

app.get("/api/admin/services", (req, res) => {
  const rows = db.prepare(`SELECT * FROM services ORDER BY id`).all();
  res.json(rows);
});

app.put("/api/admin/services/:id", (req, res) => {
  const id = Number(req.params.id);
  const { name, price_cents, duration_min, active } = req.body || {};
  db.prepare(`
    UPDATE services SET name=?, price_cents=?, duration_min=?, active=?
    WHERE id=?
  `).run(name, price_cents, duration_min, active ? 1 : 0, id);
  res.json({ ok: true });
});

app.post("/api/users/upsert", (req, res) => {
  const { full_name, phone, email } = req.body || {};
  if (!full_name || !phone) return res.status(400).json({ error: "Nome e telefone são obrigatórios." });

  const existing = db.prepare(`SELECT * FROM users WHERE phone=?`).get(phone);
  if (existing) {
    db.prepare(`UPDATE users SET full_name=?, email=? WHERE id=?`).run(full_name, email || null, existing.id);
    return res.json({ user: { ...existing, full_name, email: email || null } });
  }
  const info = db.prepare(`INSERT INTO users (full_name, phone, email, created_at) VALUES (?,?,?,?)`)
    .run(full_name, phone, email || null, nowIso());
  const user = db.prepare(`SELECT * FROM users WHERE id=?`).get(info.lastInsertRowid);
  res.json({ user });
});

app.get("/api/availability", (req, res) => {
  const { date, service_id, preferred_period } = req.query;
  if (!date || !service_id) return res.status(400).json({ error: "date e service_id são obrigatórios." });

  const service = db.prepare(`SELECT * FROM services WHERE id=?`).get(Number(service_id));
  if (!service || service.active !== 1) return res.status(404).json({ error: "Serviço não encontrado." });

  const slots = computeFreeSlots({
    date,
    serviceDuration: service.duration_min,
    preferredPeriod: preferred_period || "tarde"
  });

  res.json({
    date,
    service: { id: service.id, name: service.name, duration_min: service.duration_min, price_cents: service.price_cents },
    slots
  });
});

app.post("/api/bookings", (req, res) => {
  const { user_id, service_id, date, start_hhmm } = req.body || {};
  if (!user_id || !service_id || !date || !start_hhmm) {
    return res.status(400).json({ error: "user_id, service_id, date, start_hhmm são obrigatórios." });
  }

  const service = db.prepare(`SELECT * FROM services WHERE id=?`).get(Number(service_id));
  if (!service || service.active !== 1) return res.status(404).json({ error: "Serviço não encontrado." });

  const start_min = toMin(start_hhmm);
  const end_min = start_min + service.duration_min;

  // Validate in hours + not blocked + not overlapping
  const bh = getBusinessHours(date);
  if (!bh) return res.status(400).json({ error: "Dia sem atendimento configurado." });
  if (start_min < bh.open_min || end_min > bh.close_min) return res.status(400).json({ error: "Fora do horário de funcionamento." });

  const blocks = getBlocks(date);
  for (const b of blocks) {
    if (overlaps(start_min, end_min, b.start_min, b.end_min)) {
      return res.status(409).json({ error: "Horário bloqueado." });
    }
  }

  const bookings = getConfirmedBookings(date);
  for (const bk of bookings) {
    if (overlaps(start_min, end_min, bk.start_min, bk.end_min)) {
      return res.status(409).json({ error: "Horário indisponível (já agendado)." });
    }
  }

  const info = db.prepare(`
    INSERT INTO bookings (user_id, service_id, date, start_min, end_min, status, created_at)
    VALUES (?,?,?,?,?,'confirmed',?)
  `).run(Number(user_id), Number(service_id), date, start_min, end_min, nowIso());

  const booking = db.prepare(`
    SELECT b.*, u.full_name, u.phone, s.name as service_name, s.price_cents, s.duration_min
    FROM bookings b
    JOIN users u ON u.id=b.user_id
    JOIN services s ON s.id=b.service_id
    WHERE b.id=?
  `).get(info.lastInsertRowid);

  res.json({ booking, simulated_message: `WhatsApp/SMS (simulado): ${booking.full_name} agendou ${booking.service_name} em ${booking.date} às ${fromMin(booking.start_min)}.` });
});

app.get("/api/my-bookings", (req, res) => {
  const { phone } = req.query;
  if (!phone) return res.status(400).json({ error: "phone é obrigatório." });

  const user = db.prepare(`SELECT * FROM users WHERE phone=?`).get(phone);
  if (!user) return res.json({ upcoming: [], history: [] });

  const rows = db.prepare(`
    SELECT b.*, s.name as service_name, s.price_cents, s.duration_min
    FROM bookings b
    JOIN services s ON s.id=b.service_id
    WHERE b.user_id=? AND b.status!='cancelled'
    ORDER BY b.date DESC, b.start_min DESC
  `).all(user.id);

  const today = new Date();
  const todayStr = today.toISOString().slice(0,10);

  const upcoming = rows.filter(r => (r.date > todayStr) || (r.date === todayStr && r.start_min >= (today.getHours()*60 + today.getMinutes())));
  const history = rows.filter(r => !upcoming.includes(r));

  res.json({ upcoming, history, user });
});

app.post("/api/bookings/:id/cancel", (req, res) => {
  const id = Number(req.params.id);
  db.prepare(`UPDATE bookings SET status='cancelled' WHERE id=?`).run(id);
  res.json({ ok: true });
});

// ---------- Admin ----------
app.get("/api/admin/day", (req, res) => {
  const { date } = req.query;
  if (!date) return res.status(400).json({ error: "date é obrigatório." });

  const rows = db.prepare(`
    SELECT b.*, u.full_name, u.phone, s.name as service_name, s.price_cents
    FROM bookings b
    JOIN users u ON u.id=b.user_id
    JOIN services s ON s.id=b.service_id
    WHERE b.date=? AND b.status='confirmed'
    ORDER BY b.start_min ASC
  `).all(date);

  res.json({ date, bookings: rows, blocks: getBlocks(date), business_hours: getBusinessHours(date) });
});

app.post("/api/admin/blocks", (req, res) => {
  const { date, start_hhmm, end_hhmm, reason } = req.body || {};
  if (!date || !start_hhmm || !end_hhmm) return res.status(400).json({ error: "Campos obrigatórios." });

  const start_min = toMin(start_hhmm);
  const end_min = toMin(end_hhmm);
  if (end_min <= start_min) return res.status(400).json({ error: "Intervalo inválido." });

  db.prepare(`INSERT INTO blocks (date, start_min, end_min, reason) VALUES (?,?,?,?)`)
    .run(date, start_min, end_min, reason || null);

  res.json({ ok: true });
});

app.delete("/api/admin/blocks/:id", (req, res) => {
  db.prepare(`DELETE FROM blocks WHERE id=?`).run(Number(req.params.id));
  res.json({ ok: true });
});

// SPA fallback
app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Hair Stylos MVP rodando em http://localhost:${PORT}`));
