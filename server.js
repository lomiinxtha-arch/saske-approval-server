
app.post("/admin/add-device", adminAuth, async (req, res) => {
  try {
    const { deviceId, plan, startDate } = req.body;

    if (
      typeof deviceId !== "string" ||
      !/^[a-fA-F0-9]{16}$/.test(deviceId)
    ) {
      return res.status(400).json({
        error: "Device ID must be 16 hexadecimal characters"
      });
    }

    if (!Object.prototype.hasOwnProperty.call(PLANS, plan)) {
      return res.status(400).json({ error: "Invalid plan" });
    }

    if (
      typeof startDate !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(startDate)
    ) {
      return res.status(400).json({ error: "Invalid date" });
    }

    const date = new Date(`${startDate}T00:00:00.000Z`);

    if (
      Number.isNaN(date.getTime()) ||
      date.toISOString().slice(0, 10) !== startDate
    ) {
      return res.status(400).json({ error: "Invalid calendar date" });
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
    `, [deviceId, plan, date.toISOString()]);

    res.json({ success: true, request: result.rows[0] });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error" });
  }
});

async function addDevice() {
  const deviceId = document.getElementById("newDevice").value.trim();
  const plan = document.getElementById("newPlan").value;
  const startDate = document.getElementById("newDate").value;

  if (!/^[a-fA-F0-9]{16}$/.test(deviceId)) {
    alert("Enter a valid 16-character Device Key");
    return;
  }

  if (!startDate) {
    alert("Select activation date");
    return;
  }

  try {
    const response = await fetch("/admin/add-device", {
      method: "POST",
      headers: {
        ...auth(),
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ deviceId, plan, startDate })
    });

    const data = await response.json();

    if (!response.ok) {
      alert(data.error || "Add failed");
      return;
    }

    alert("Device added and approved!");
    document.getElementById("newDevice").value = "";
    loadRequests();

  } catch (error) {
    alert("Connection error");
  }
}
