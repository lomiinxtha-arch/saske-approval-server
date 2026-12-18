
import express from "express";

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN;

const requests = new Map();

app.get("/", (req, res) => {
  res.send("SASKE xD Approval Server Online");
});

app.post("/request", (req, res) => {
  const { deviceId } = req.body;

  if (!deviceId) {
    return res.status(400).json({
      error: "Device ID required"
    });
  }

  requests.set(deviceId, {
    status: "pending",
    createdAt: new Date().toISOString()
  });

  res.json({
    admin: "SASKE xD",
    status: "pending"
  });
});

app.get("/status/:deviceId", (req, res) => {
  const request = requests.get(req.params.deviceId);

  if (!request) {
    return res.status(404).json({
      error: "Request not found"
    });
  }

  res.json(request);
});

app.post("/admin/approve", (req, res) => {
  if (!ADMIN_TOKEN ||
      req.headers.authorization !== `Bearer ${ADMIN_TOKEN}`) {
    return res.status(401).json({
      error: "Unauthorized"
    });
  }

  const { deviceId } = req.body;
  const request = requests.get(deviceId);

  if (!request) {
    return res.status(404).json({
      error: "Request not found"
    });
  }

  request.status = "approved";
  requests.set(deviceId, request);

  res.json({
    admin: "SASKE xD",
    status: "approved"
  });
});

app.listen(PORT, () => {
  console.log(`SASKE xD server running on ${PORT}`);
});
