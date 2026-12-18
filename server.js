
import express from "express";

const app = express();
app.use(express.json({ limit: "10kb" }));

const PORT = process.env.PORT || 3000;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN;

const requests = new Map();

function adminOnly(req, res, next) {
  if (
    !ADMIN_TOKEN ||
    req.headers.authorization !== `Bearer ${ADMIN_TOKEN}`
  ) {
    return res.status(401).json({
      error: "Unauthorized"
    });
  }

  next();
}

// Home and admin panel
app.get("/", (req, res) => {
  res.send(`
<!DOCTYPE html>
<html>
<head>
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>SASKE xD Admin</title>
<style>
body {
  background:#080d18;
  color:white;
  font-family:Arial;
  padding:20px;
}
.container {
  max-width:500px;
  margin:auto;
}
h1 {
  color:#00d9ff;
  text-align:center;
}
input,button {
  width:100%;
  padding:14px;
  margin:8px 0;
  border:0;
  border-radius:8px;
  box-sizing:border-box;
}
input {
  background:#172337;
  color:white;
}
button {
  background:#00bde8;
  color:#00111c;
  font-weight:bold;
}
.card {
  background:#142137;
  padding:15px;
  border-radius:12px;
  margin:12px 0;
  overflow-wrap:anywhere;
}
.approve {background:#16a765;color:white}
.reject {background:#d94355;color:white}
</style>
</head>
<body>
<div class="container">
<h1>SASKE xD</h1>
<p style="text-align:center">ADMIN CONTROL PANEL</p>

<input id="token" type="password"
placeholder="Admin Token">

<button onclick="login()">LOGIN</button>

<div id="dashboard" hidden>
<h3>Approval Requests</h3>
<div id="requests"></div>
<button onclick="loadRequests()">REFRESH</button>
</div>
</div>

<script>
let secret = "";

async function login() {
  secret = document.getElementById("token").value;

  const r = await fetch("/admin/requests", {
    headers: {
      Authorization: "Bearer " + secret
    }
  });

  if (!r.ok) {
    alert("Invalid admin token");
    return;
  }

  document.getElementById("dashboard").hidden = false;
  loadRequests();
}

async function loadRequests() {
  const r = await fetch("/admin/requests", {
    headers: {
      Authorization: "Bearer " + secret
    }
  });

  if (!r.ok) return;

  const data = await r.json();
  const area = document.getElementById("requests");

  area.replaceChildren();

  data.forEach(item => {
    const card = document.createElement("div");
    card.className = "card";

    const title = document.createElement("b");
    title.textContent = item.deviceId;

    const status = document.createElement("p");
    status.textContent = "Status: " + item.status;

    card.append(title, status);

    if (item.status === "pending") {
      ["approve", "reject"].forEach(action => {
        const btn = document.createElement("button");
        btn.textContent = action.toUpperCase();
        btn.className = action;
        btn.onclick = () => updateRequest(
          item.deviceId, action
        );
        card.append(btn);
      });
    }

    area.append(card);
  });
}

async function updateRequest(deviceId, action) {
  const r = await fetch("/admin/" + action, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + secret
    },
    body: JSON.stringify({deviceId})
  });

  if (!r.ok) {
    alert("Action failed");
    return;
  }

  loadRequests();
}
</script>
</body>
</html>
  `);
});

// Submit request
app.post("/request", (req, res) => {
  const {deviceId} = req.body;

  if (
    typeof deviceId !== "string" ||
    !/^[a-zA-Z0-9_-]{1,100}$/.test(deviceId)
  ) {
    return res.status(400).json({
      error: "Invalid device ID"
    });
  }

  if (!requests.has(deviceId)) {
    requests.set(deviceId, {
      deviceId,
      status: "pending",
      createdAt: new Date().toISOString()
    });
  }

  res.json({
    admin: "SASKE xD",
    status: requests.get(deviceId).status
  });
});

// Check request status
app.get("/status/:deviceId", (req, res) => {
  const item = requests.get(req.params.deviceId);

  if (!item) {
    return res.status(404).json({
      error: "Request not found"
    });
  }

  res.json({
    status: item.status
  });
});

// Admin request list
app.get("/admin/requests", adminOnly, (req, res) => {
  res.json([...requests.values()]);
});

// Approve
app.post("/admin/approve", adminOnly, (req, res) => {
  const {deviceId} = req.body;
  const item = requests.get(deviceId);

  if (!item) {
    return res.status(404).json({
      error: "Request not found"
    });
  }

  item.status = "approved";

  res.json({
    admin: "SASKE xD",
    status: "approved"
  });
});

// Reject
app.post("/admin/reject", adminOnly, (req, res) => {
  const {deviceId} = req.body;
  const item = requests.get(deviceId);

  if (!item) {
    return res.status(404).json({
      error: "Request not found"
    });
  }

  item.status = "rejected";

  res.json({
    admin: "SASKE xD",
    status: "rejected"
  });
});

app.listen(PORT, () => {
  console.log("SASKE xD server running on " + PORT);
});
