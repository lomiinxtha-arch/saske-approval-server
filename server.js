
import express from "express";
import pg from "pg";

const { Pool } = pg;
const app = express();

app.use(express.json({ limit: "10kb" }));
app.use(express.static("public"));

const PORT = process.env.PORT || 3000;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

// Admin authentication
function adminAuth(req, res, next) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");

  if (!ADMIN_TOKEN || token !== ADMIN_TOKEN) {
    return res.status(401).json({
      success: false,
      message: "Unauthorized"
    });
  }

  next();
}

// Validate device ID
function validDeviceId(id) {
  return typeof id === "string" &&
    /^[a-zA-Z0-9_-]{1,100}$/.test(id);
}

// Home
app.get("/", (req, res) => {
  res.json({
    name: "SASKE Approval Server",
    status: "Online"
  });
});

// Create database table
async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS approval_requests (
      device_id TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected')),
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
}

// Submit approval request
app.post("/request", async (req, res) => {
  try {
    const { deviceId } = req.body;

    if (!validDeviceId(deviceId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid device ID"
      });
    }

    await pool.query(
      `INSERT INTO approval_requests (device_id)
       VALUES ($1)
       ON CONFLICT (device_id) DO NOTHING`,
      [deviceId]
    );

    const result = await pool.query(
      `SELECT * FROM approval_requests WHERE device_id = $1`,
      [deviceId]
    );

    res.json({
      success: true,
      request: result.rows[0]
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// Check approval status
app.get("/status/:deviceId", async (req, res) => {
  try {
    const { deviceId } = req.params;

    if (!validDeviceId(deviceId)) {
      return res.status(400).json({ message: "Invalid device ID" });
    }

    const result = await pool.query(
      `SELECT device_id, status, created_at, updated_at
       FROM approval_requests WHERE device_id = $1`,
      [deviceId]
    );

    if (!result.rowCount) {
      return res.status(404).json({
        success: false,
        status: "not_found"
      });
    }

    res.json({
      success: true,
      ...result.rows[0]
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server error" });
  }
});

// Admin: view all requests
app.get("/admin/requests", adminAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT * FROM approval_requests
       ORDER BY created_at DESC`
    );

    res.json({ success: true, requests: result.rows });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server error" });
  }
});

// Admin: approve device
app.post("/admin/approve", adminAuth, async (req, res) => {
  await updateStatus(req, res, "approved");
});

// Admin: reject device
app.post("/admin/reject", adminAuth, async (req, res) => {
  await updateStatus(req, res, "rejected");
});

async function updateStatus(req, res, status) {
  try {
    const { deviceId } = req.body;

    if (!validDeviceId(deviceId)) {
      return res.status(400).json({ message: "Invalid device ID" });
    }

    const result = await pool.query(
      `UPDATE approval_requests
       SET status = $1, updated_at = NOW()
       WHERE device_id = $2
       RETURNING *`,
      [status, deviceId]
    );

    if (!result.rowCount) {
      return res.status(404).json({ message: "Device not found" });
    }

    res.json({
      success: true,
      request: result.rows[0]
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server error" });
  }
}

// Start only after database is ready
initializeDatabase()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`SASKE Approval Server running on ${PORT}`);
    });
  })
  .catch(error => {
    console.error("Database initialization failed:", error);
    process.exit(1);
  });
