
import express from "express";
import pg from "pg";

const { Pool } = pg;
const app = express();

app.use(express.json({ limit: "10kb" }));

const PORT = process.env.PORT || 3000;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN;
const DATABASE_URL = process.env.DATABASE_URL;

if (!ADMIN_TOKEN || !DATABASE_URL) {
  throw new Error("DATABASE_URL and ADMIN_TOKEN are required");
}

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

const PLANS = {
  trial: 3,
  monthly: 30,
  quarterly: 90,
  halfyear: 180,
  yearly: 365
};

function adminAuth(req, res, next) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");

  if (!token || token !== ADMIN_TOKEN) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  next();
}

function validDeviceId(id) {
  return typeof id === "string" && /^[a-fA-F0-9]{16}$/.test(id);
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(value + "T00:00:00.000Z");
  return !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value;
}

async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS approval_requests (
      device_id TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'pending',
      plan TEXT,
      starts_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  console.log("Database ready");
}

app.get("/", (req, res) => {
  res.send("SASKE Approval Server is running");
});

// APK approval list: plain text
app.get("/aproval.txt", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT device_id, plan, starts_at
      FROM approval_requests
      WHERE status = 'approved'
        AND plan IS NOT NULL
        AND starts_at IS NOT NULL
      ORDER BY device_id
    `);

    const lines = result.rows.map(row => {
      const date = new Date(row.starts_at).toISOString().slice(0, 10);
      return `${row.device_id} ${row.plan} ${date}`;
    });

    res.type("text/plain");
    res.set("Cache-Control", "no-store");
    res.send(lines.join("\n"));
  } catch (error) {
    console.error(error);
    res.status(500).send("Server error");
  }
});

// Optional device request endpoint
app.post("/request", async (req, res) => {
  try {
    const { deviceId } = req.body;

    if (!validDeviceId(deviceId)) {
      return res.status(400).json({ error: "Invalid Device ID" });
    }

    await pool.query(`
      INSERT INTO approval_requests (device_id, status)
      VALUES ($1, 'pending')
      ON CONFLICT (device_id) DO NOTHING
    `, [deviceId]);

    res.json({ success: true, message: "Request received" });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Server error" });
  }
});

// Admin: list devices
app.get("/admin/requests", adminAuth, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT * FROM approval_requests
      ORDER BY created_at DESC
    `);

    res.json(result.rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Server error" });
  }
});

// Admin: add and approve device manually
app.post("/admin/add-device", adminAuth, async (req, res) => {
  try {
    const { deviceId, plan, startDate } = req.body;

    if (!validDeviceId(deviceId)) {
      return res.status(400).json({
        error: "Device ID must be 16 hexadecimal characters"
      });
    }

    if (!Object.hasOwn(PLANS, plan)) {
      return res.status(400).json({ error: "Invalid plan" });
    }

    if (!validDate(startDate)) {
      return res.status(400).json({ error: "Invalid date" });
    }

    const result = await pool.query(`
      INSERT INTO approval_requests
        (device_id, status, plan, starts_at, created_at, updated_at)
      VALUES ($1, 'approved', $2, $3, NOW(), NOW())
      ON CONFLICT (device_id)
      DO UPDATE SET
        status = 'approved',
        plan = EXCLUDED.plan,
        starts_at = EXCLUDED.starts_at,
        updated_at = NOW()
      RETURNING *
    `, [deviceId, plan, startDate]);

    res.json({ success: true, request: result.rows[0] });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Server error" });
  }
});

// Admin: approve existing request
app.post("/admin/approve", adminAuth, async (req, res) => {
  try {
    const { deviceId, plan, startDate } = req.body;

    if (!validDeviceId(deviceId) ||
        !Object.hasOwn(PLANS, plan) ||
        !validDate(startDate)) {
      return res.status(400).json({ error: "Invalid input" });
    }

    const result = await pool.query(`
      UPDATE approval_requests
      SET status = 'approved',
          plan = $2,
          starts_at = $3,
          updated_at = NOW()
      WHERE device_id = $1
      RETURNING *
    `, [deviceId, plan, startDate]);

    if (!result.rowCount) {
      return res.status(404).json({ error: "Device not found" });
    }

    res.json({ success: true, request: result.rows[0] });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Server error" });
  }
});

// Admin: reject device
app.post("/admin/reject", adminAuth, async (req, res) => {
  try {
    const { deviceId } = req.body;

    if (!validDeviceId(deviceId)) {
      return res.status(400).json({ error: "Invalid Device ID" });
    }

    const result = await pool.query(`
      UPDATE approval_requests
      SET status = 'rejected',
          updated_at = NOW()
      WHERE device_id = $1
      RETURNING *
    `, [deviceId]);

    if (!result.rowCount) {
      return res.status(404).json({ error: "Device not found" });
    }

    res.json({ success: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Server error" });
  }
});

// Admin panel
app.get("/admin", (req, res) => {
  res.type("html").send(`<!DOCTYPE html>
<html>
<head>
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>SASKE Admin</title>
<style>
body{background:#10131c;color:white;font-family:Arial;padding:18px}
.card{background:#1d2433;padding:16px;margin:15px 0;border-radius:12px}
input,select,button{box-sizing:border-box;width:100%;padding:12px;margin:7px 0;border-radius:7px;border:0}
button{background:#00bde9;color:#00121a;font-weight:bold}
.device{border-bottom:1px solid #444;padding:12px 0;overflow-wrap:anywhere}
.small{font-size:13px;color:#aaa}
</style>
</head>
<body>
<h2>SASKE APPROVAL ADMIN</h2>

<div class="card">
<h3>ADMIN LOGIN</h3>
<input id="token" type="password" placeholder="Admin Token">
<button onclick="loadRequests()">LOGIN / LOAD DEVICES</button>
</div>

<div class="card">
<h3>ADD DEVICE MANUALLY</h3>
<input id="newDevice" maxlength="16" placeholder="16-character Device Key">
<select id="newPlan">
<option value="trial">Trial - 3 Days</option>
<option value="monthly">Monthly - 30 Days</option>
<option value="quarterly">Quarterly - 90 Days</option>
<option value="halfyear">Half Year - 180 Days</option>
<option value="yearly">Yearly - 365 Days</option>
</select>
<input type="date" id="newDate">
<button onclick="addDevice()">ADD & APPROVE DEVICE</button>
</div>

<div id="message"></div>
<div class="card">
<h3>DEVICE REQUESTS</h3>
<div id="devices">Login to load devices</div>
</div>

<script>
function auth(){
  return {Authorization:"Bearer "+document.getElementById("token").value};
}

async function api(path, body){
  const response = await fetch(path,{
    method:"POST",
    headers:{...auth(),"Content-Type":"application/json"},
    body:JSON.stringify(body)
  });
  const data = await response.json();
  if(!response.ok) throw new Error(data.error || "Request failed");
  return data;
}

async function addDevice(){
  const deviceId=document.getElementById("newDevice").value.trim();
  const plan=document.getElementById("newPlan").value;
  const startDate=document.getElementById("newDate").value;

  if(!/^[a-fA-F0-9]{16}$/.test(deviceId)){
    alert("Enter a valid 16-character Device Key");
    return;
  }
  if(!startDate){
    alert("Select activation date");
    return;
  }

  try{
    await api("/admin/add-device",{deviceId,plan,startDate});
    alert("Device added and approved!");
    document.getElementById("newDevice").value="";
    loadRequests();
  }catch(e){alert(e.message);}
}

async function loadRequests(){
  try{
    const response=await fetch("/admin/requests",{headers:auth()});
    const data=await response.json();
    if(!response.ok) throw new Error(data.error || "Login failed");

    document.getElementById("devices").innerHTML=data.length
      ? data.map(d => {
        const id=String(d.device_id);
        return '<div class="device"><b>'+id+'</b><br>'+
        '<span class="small">Status: '+d.status+
        ' | Plan: '+(d.plan||"None")+'</span><br>'+
        '<button onclick="approveDevice(\\''+id+'\\')">APPROVE</button>'+
        '<button onclick="rejectDevice(\\''+id+'\\')">REJECT</button></div>';
      }).join("")
      : "No devices found";
  }catch(e){
    document.getElementById("devices").textContent=e.message;
  }
}

async function approveDevice(deviceId){
  const plan=prompt("Plan: trial, monthly, quarterly, halfyear, yearly");
  if(!plan) return;
  const startDate=prompt("Start date (YYYY-MM-DD)");
  if(!startDate) return;
  try{
    await api("/admin/approve",{deviceId,plan,startDate});
    alert("Approved!");
    loadRequests();
  }catch(e){alert(e.message);}
}

async function rejectDevice(deviceId){
  if(!confirm("Reject this device?")) return;
  try{
    await api("/admin/reject",{deviceId});
    loadRequests();
  }catch(e){alert(e.message);}
}
</script>
</body>
</html>`);
});

initializeDatabase()
  .then(() => {
    app.listen(PORT, "0.0.0.0", () => {
      console.log("SASKE server running on port " + PORT);
    });
  })
  .catch(error => {
    console.error("Database initialization failed:", error);
    process.exit(1);
  });
