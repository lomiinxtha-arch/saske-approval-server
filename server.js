
import express from "express";
import pg from "pg";

const { Pool } = pg;
const app = express();

app.use(express.json({ limit: "10kb" }));

if (!process.env.DATABASE_URL || !process.env.ADMIN_TOKEN) {
    console.error("Missing DATABASE_URL or ADMIN_TOKEN");
    process.exit(1);
}

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
});

function adminOnly(req, res, next) {
    if (req.headers.authorization !== `Bearer ${process.env.ADMIN_TOKEN}`) {
        return res.status(401).json({ error: "Unauthorized" });
    }
    next();
}

function validDeviceId(id) {
    return typeof id === "string" &&
        /^[a-zA-Z0-9_-]{1,100}$/.test(id);
}

// Admin panel
app.get("/", (req, res) => {
    res.send(`<!DOCTYPE html>
<html>
<head>
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SASKE xD Approval</title>
<style>
body {
    background:#080d18;
    color:white;
    font-family:Arial,sans-serif;
    padding:20px;
}
.box {
    max-width:600px;
    margin:auto;
    background:#111c30;
    padding:20px;
    border-radius:15px;
}
input,button {
    box-sizing:border-box;
    width:100%;
    padding:13px;
    margin:8px 0;
    border:0;
    border-radius:8px;
}
button {
    background:#00bfff;
    color:#00111c;
    font-weight:bold;
}
.item {
    background:#1b2940;
    padding:12px;
    margin-top:12px;
    border-radius:8px;
    overflow-wrap:anywhere;
}
.approve {background:#16a34a;color:white}
.reject {background:#dc2626;color:white}
</style>
</head>
<body>
<div class="box">
<h2>SASKE xD Approval Panel</h2>
<input id="token" type="password" placeholder="Admin Token">
<button onclick="loadRequests()">Login / Refresh</button>
<h3>Approval Requests</h3>
<div id="requests">Login to view requests.</div>
</div>

<script>
let adminToken = "";

async function loadRequests() {
    adminToken = document.getElementById("token").value;
    const container = document.getElementById("requests");

    try {
        const response = await fetch("/admin/requests", {
            headers: { Authorization: "Bearer " + adminToken }
        });

        const data = await response.json();

        if (!response.ok) {
            container.textContent = data.error || "Login failed";
            return;
        }

        container.replaceChildren();

        if (!data.length) {
            container.textContent = "No requests yet.";
            return;
        }

        data.forEach(item => {
            const card = document.createElement("div");
            card.className = "item";

            const id = document.createElement("p");
            id.textContent = "Device ID: " + item.deviceId;

            const status = document.createElement("p");
            status.textContent = "Status: " + item.status;

            card.append(id, status);

            if (item.status === "pending") {
                const yes = document.createElement("button");
                yes.className = "approve";
                yes.textContent = "Approve";
                yes.onclick = () => updateRequest(item.deviceId, "approve");

                const no = document.createElement("button");
                no.className = "reject";
                no.textContent = "Reject";
                no.onclick = () => updateRequest(item.deviceId, "reject");

                card.append(yes, no);
            }

            container.append(card);
        });
    } catch (error) {
        container.textContent = "Server connection failed.";
    }
}

async function updateRequest(deviceId, action) {
    const response = await fetch("/admin/" + action, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + adminToken
        },
        body: JSON.stringify({ deviceId })
    });

    const data = await response.json();

    if (!response.ok) {
        alert(data.error || "Action failed");
        return;
    }

    alert("Request " + action + "d");
    loadRequests();
}
</script>
</body>
</html>`);
});

// Submit a demo approval request
app.post("/request", async (req, res) => {
    try {
        const { deviceId } = req.body;

        if (!validDeviceId(deviceId)) {
            return res.status(400).json({ error: "Invalid device ID" });
        }

        const result = await pool.query(
            `INSERT INTO approval_requests (device_id)
             VALUES ($1)
             ON CONFLICT (device_id) DO UPDATE
             SET updated_at = NOW()
             RETURNING device_id, status`,
            [deviceId]
        );

        res.json({
            success: true,
            deviceId: result.rows[0].device_id,
            status: result.rows[0].status
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: "Database error" });
    }
});

// Check request status
app.get("/status/:deviceId", async (req, res) => {
    try {
        const { deviceId } = req.params;

        if (!validDeviceId(deviceId)) {
            return res.status(400).json({ error: "Invalid device ID" });
        }

        const result = await pool.query(
            "SELECT status FROM approval_requests WHERE device_id = $1",
            [deviceId]
        );

        if (!result.rowCount) {
            return res.status(404).json({ error: "Request not found" });
        }

        res.json({ status: result.rows[0].status });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: "Database error" });
    }
});

// Admin: list requests
app.get("/admin/requests", adminOnly, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT device_id AS "deviceId",
                    status,
                    created_at AS "createdAt"
             FROM approval_requests
             ORDER BY created_at DESC`
        );

        res.json(result.rows);
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: "Database error" });
    }
});

// Admin: approve
app.post("/admin/approve", adminOnly, async (req, res) => {
    updateStatus(req, res, "approved");
});

// Admin: reject
app.post("/admin/reject", adminOnly, async (req, res) => {
    updateStatus(req, res, "rejected");
});

async function updateStatus(req, res, status) {
    try {
        const { deviceId } = req.body;

        if (!validDeviceId(deviceId)) {
            return res.status(400).json({ error: "Invalid device ID" });
        }

        const result = await pool.query(
            `UPDATE approval_requests
             SET status = $1, updated_at = NOW()
             WHERE device_id = $2
             RETURNING device_id, status`,
            [status, deviceId]
        );

        if (!result.rowCount) {
            return res.status(404).json({ error: "Request not found" });
        }

        res.json({
            success: true,
            deviceId: result.rows[0].device_id,
            status: result.rows[0].status
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: "Database error" });
    }
}

// Start server after database setup
async function startServer() {
    try {
        await pool.query(`
            CREATE TABLE IF NOT EXISTS approval_requests (
                device_id TEXT PRIMARY KEY,
                status TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'approved', 'rejected')),
                created_at TIMESTAMPTZ DEFAULT NOW(),
                updated_at TIMESTAMPTZ DEFAULT NOW()
            )
        `);

        const port = process.env.PORT || 3000;

        app.listen(port, () => {
            console.log("SASKE xD Approval Server Online");
            console.log("Port:", port);
        });
    } catch (error) {
        console.error("Startup failed:", error);
        process.exit(1);
    }
}

startServer();
