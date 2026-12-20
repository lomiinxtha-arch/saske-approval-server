
import express from "express";
import pg from "pg";

const { Pool } = pg;
const app = express();

app.use(express.json({ limit: "10kb" }));

const PORT = process.env.PORT || 3000;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

const PLANS = {
  trial: 3,
  monthly: 30,
  quarterly: 90,
  halfyear: 180,
  yearly: 365
};

function validDeviceId(id) {
  return typeof id === "string" &&
    /^[a-zA-Z0-9_-]{1,100}$/.test(id);
}

function adminAuth(req, res, next) {
  const token = req.headers.authorization || "";
  if (!ADMIN_TOKEN || token !== `Bearer ${ADMIN_TOKEN}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  next();
}

app.get("/", (req, res) => {
  res.json({ name: "SASKE Approval Server", status: "Online" });
});

// APK approval text endpoint
app.get("/aproval.txt", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT device_id, plan, starts_at
      FROM approval_requests
      WHERE status = 'approved'
        AND plan IS NOT NULL
        AND starts_at IS NOT NULL
      ORDER BY created_at ASC
    `);

    const lines = result.rows.map(row => {
      const date = new Date(row.starts_at)
        .toISOString()
        .slice(0, 10);

      return `${row.device_id} ${row.plan} ${date}`;
    });

    res.type("text/plain").send(lines.join("\n"));
  } catch (err) {
    console.error("Approval file error:", err);
    res.status(500).type("text/plain").send("Server error");
  }
});

// Create / update database safely
async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS approval_requests (
      device_id TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected')),
      plan TEXT,
      starts_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  await pool.query(`
    ALTER TABLE approval_requests
    ADD COLUMN IF NOT EXISTS plan TEXT
  `);

  await pool.query(`
    ALTER TABLE approval_requests
    ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ
  `);
}

// Device request
app.post("/request", async (req, res) => {
  try {
    const { deviceId } = req.body;

    if (!validDeviceId(deviceId)) {
      return res.status(400).json({ error: "Invalid device ID" });
    }

    await pool.query(`
      INSERT INTO approval_requests (device_id)
      VALUES ($1)
      ON CONFLICT (device_id) DO NOTHING
    `, [deviceId]);

    const result = await pool.query(
      "SELECT * FROM approval_requests WHERE device_id = $1",
      [deviceId]
    );

    res.json({ success: true, request: result.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error" });
  }
});

// Device status
app.get("/status/:deviceId", async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT device_id, status, plan, starts_at FROM approval_requests WHERE device_id = $1",
      [req.params.deviceId]
    );

    if (!result.rows.length) {
      return res.status(404).json({ status: "not_found" });
    }

    res.json({ success: true, request: result.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error" });
  }
});

// Admin request list
app.get("/admin/requests", adminAuth, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT device_id, status, plan, starts_at, created_at
      FROM approval_requests
      ORDER BY created_at DESC
    `);

    res.json({ success: true, requests: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error" });
  }
});

// Approve device with plan and activation date
app.post("/admin/approve", adminAuth, async (req, res) => {
  try {
    const { deviceId, plan, startDate } = req.body;

    if (!validDeviceId(deviceId)) {
      return res.status(400).json({ error: "Invalid device ID" });
    }

    if (!Object.prototype.hasOwnProperty.call(PLANS, plan)) {
      return res.status(400).json({ error: "Invalid plan" });
    }

    if (
      typeof startDate !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(startDate)
    ) {
      return res.status(400).json({ error: "Invalid start date" });
    }

    const date = new Date(`${startDate}T00:00:00.000Z`);

    if (
      Number.isNaN(date.getTime()) ||
      date.toISOString().slice(0, 10) !== startDate
    ) {
      return res.status(400).json({ error: "Invalid calendar date" });
    }

    const result = await pool.query(`
      UPDATE approval_requests
      SET status = 'approved',
          plan = $2,
          starts_at = $3,
          updated_at = NOW()
      WHERE device_id = $1
      RETURNING *
    `, [deviceId, plan, date.toISOString()]);

    if (!result.rows.length) {
      return res.status(404).json({ error: "Device not found" });
    }

    res.json({ success: true, request: result.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error" });
  }
});

// Reject device
app.post("/admin/reject", adminAuth, async (req, res) => {
  try {
    const { deviceId } = req.body;

    if (!validDeviceId(deviceId)) {
      return res.status(400).json({ error: "Invalid device ID" });
    }

    const result = await pool.query(`
      UPDATE approval_requests
      SET status = 'rejected',
          updated_at = NOW()
      WHERE device_id = $1
      RETURNING *
    `, [deviceId]);

    if (!result.rows.length) {
      return res.status(404).json({ error: "Device not found" });
    }

    res.json({ success: true, request: result.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error" });
  }
});

// Admin panel
app.get("/admin", (req, res) => {
  res.type("html").send(`<!DOCTYPE html>
<html>
<head>
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SASKE Admin</title>
<style>
body{background:#10131c;color:#fff;font-family:Arial;padding:16px}
h2{color:#35d9ff}
input,select,button{padding:11px;margin:5px 0;border-radius:7px;border:0}
input,select{background:#252b3a;color:white;width:100%;box-sizing:border-box}
button{background:#13b9df;color:#00131b;font-weight:bold}
.card{background:#1b2230;padding:13px;margin:12px 0;border-radius:10px;overflow-wrap:anywhere}
.reject{background:#e45a69;color:white}
small{color:#aab6c8}
</style>
</head>
<body>
<h2>SASKE APPROVAL PANEL</h2>
<input id="token" type="password" placeholder="Admin Token">
<button onclick="loadRequests()">Login / Refresh</button>
<div id="message"></div>
<div id="requests"></div>
<script>
const plans = {
  trial:"Trial - 3 Days",
  monthly:"Monthly - 30 Days",
  quarterly:"Quarterly - 90 Days",
  halfyear:"Half Year - 180 Days",
  yearly:"1 Year - 365 Days"
};

function auth() {
  return { "Authorization":"Bearer "+document.getElementById("token").value };
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;",
    '"':"&quot;", "'":"&#39;"
  }[c]));
}

async function loadRequests() {
  const box = document.getElementById("requests");
  const msg = document.getElementById("message");

  try {
    const response = await fetch("/admin/requests", {headers:auth()});
    const data = await response.json();

    if (!response.ok) throw new Error(data.error || "Login failed");

    msg.textContent = "Loaded successfully";

    box.innerHTML = data.requests.map(r => {
      const id = esc(r.device_id);
      const options = Object.entries(plans).map(([key,label]) =>
        '<option value="'+key+'" '+(r.plan===key?'selected':'')+'>'+label+'</option>'
      ).join("");

      const today = new Date().toISOString().slice(0,10);
      const currentDate = r.starts_at
        ? new Date(r.starts_at).toISOString().slice(0,10)
        : today;

      return '<div class="card">'+
        '<b>Device ID:</b><br>'+id+
        '<p>Status: '+esc(r.status)+'</p>'+
        '<label>Plan</label><select id="plan_'+id+'">'+options+'</select>'+
        '<label>Activation Date (UTC)</label>'+
        '<input type="date" id="date_'+id+'" value="'+currentDate+'">'+
        '<button onclick="approve(\\''+id+'\\')">Approve</button>'+
        '<button class="reject" onclick="rejectDevice(\\''+id+'\\')">Reject</button>'+
        '</div>';
    }).join("") || "No device requests";
  } catch (e) {
    msg.textContent = e.message;
    box.innerHTML = "";
  }
}

async function approve(deviceId) {
  const plan = document.getElementById("plan_"+deviceId).value;
  const startDate = document.getElementById("date_"+deviceId).value;

  const response = await fetch("/admin/approve", {
    method:"POST",
    headers:{...auth(),"Content-Type":"application/json"},
    body:JSON.stringify({deviceId,plan,startDate})
  });

  const data = await response.json();
  document.getElementById("message").textContent =
    response.ok ? "Device approved" : (data.error || "Approval failed");

  if (response.ok) loadRequests();
}

async function rejectDevice(deviceId) {
  const response = await fetch("/admin/reject", {
    method:"POST",
    headers:{...auth(),"Content-Type":"application/json"},
    body:JSON.stringify({deviceId})
  });

  const data = await response.json();
  document.getElementById("message").textContent =
    response.ok ? "Device rejected" : (data.error || "Reject failed");

  if (response.ok) loadRequests();
}
</script>
</body>
</html>`);
});

initializeDatabase()
  .then(() => {
    app.listen(PORT, () => {
      console.log("SASKE Approval Server running on port " + PORT);
    });
  })
  .catch(err => {
    console.error("Database initialization failed:", err);
    process.exit(1);
  });
