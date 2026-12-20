
import express from "express";
import pg from "pg";
import bcrypt from "bcryptjs";
import crypto from "crypto";

const { Pool } = pg;
const app = express();

app.use(express.json({ limit: "10kb" }));
app.use(express.static("public"));

const PORT = process.env.PORT || 3000;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN;
const JWT_SECRET = process.env.JWT_SECRET;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

const PLANS = {
  trial:  { days: 3 },
  quarterly: { days: 90 },
  half_year: { days: 180 },
  lifetime: { days: null }
};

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

function userAuth(req, res, next) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");

  if (!token || !JWT_SECRET) {
    return res.status(401).json({
      success: false,
      message: "Login required"
    });
  }

  try {
    const [id, signature] = token.split(".");
    const expected = crypto
      .createHmac("sha256", JWT_SECRET)
      .update(id)
      .digest("hex");

    if (!id || !signature ||
        !crypto.timingSafeEqual(
          Buffer.from(signature),
          Buffer.from(expected)
        )) {
      throw new Error("Invalid token");
    }

    req.userId = Number(id);
    next();
  } catch {
    return res.status(401).json({
      success: false,
      message: "Invalid login"
    });
  }
}

async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      plan TEXT NOT NULL,
      expires_at TIMESTAMPTZ,
      is_active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
}

// Health check
app.get("/", (req, res) => {
  res.json({
    name: "SASKE Login Server",
    status: "Online"
  });
});

// User login
app.post("/login", async (req, res) => {
  try {
    const { username, password } = req.body;

    if (
      typeof username !== "string" ||
      typeof password !== "string" ||
      username.length < 3 ||
      username.length > 50 ||
      password.length < 8 ||
      password.length > 100
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid username or password"
      });
    }

    const result = await pool.query(
      "SELECT * FROM users WHERE username = $1",
      [username.trim()]
    );

    if (!result.rowCount) {
      return res.status(401).json({
        success: false,
        message: "Invalid credentials"
      });
    }

    const user = result.rows[0];

    if (!user.is_active) {
      return res.status(403).json({
        success: false,
        message: "Account disabled"
      });
    }

    const valid = await bcrypt.compare(
      password,
      user.password_hash
    );

    if (!valid) {
      return res.status(401).json({
        success: false,
        message: "Invalid credentials"
      });
    }

    if (
      user.expires_at &&
      new Date(user.expires_at).getTime() <= Date.now()
    ) {
      return res.status(403).json({
        success: false,
        message: "Account expired"
      });
    }

    const id = String(user.id);
    const signature = crypto
      .createHmac("sha256", JWT_SECRET)
      .update(id)
      .digest("hex");

    res.json({
      success: true,
      token: id + "." + signature,
      username: user.username,
      plan: user.plan,
      expiresAt: user.expires_at
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Server error"
    });
  }
});

// Check logged-in account
app.get("/me", userAuth, async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT username, plan, expires_at, is_active FROM users WHERE id = $1",
      [req.userId]
    );

    if (!result.rowCount || !result.rows[0].is_active) {
      return res.status(401).json({
        success: false,
        message: "Account unavailable"
      });
    }

    const user = result.rows[0];

    if (
      user.expires_at &&
      new Date(user.expires_at).getTime() <= Date.now()
    ) {
      return res.status(403).json({
        success: false,
        message: "Account expired"
      });
    }

    res.json({
      success: true,
      username: user.username,
      plan: user.plan,
      expiresAt: user.expires_at
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Server error"
    });
  }
});

// Admin: create user
app.post("/admin/create", adminAuth, async (req, res) => {
  try {
    const { username, password, plan } = req.body;

    if (
      typeof username !== "string" ||
      !/^[a-zA-Z0-9_-]{3,50}$/.test(username) ||
      typeof password !== "string" ||
      password.length < 8 ||
      password.length > 100 ||
      !PLANS[plan]
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid user details or plan"
      });
    }

    const hash = await bcrypt.hash(password, 12);

    const expiresAt = PLANS[plan].days === null
      ? null
      : new Date(
          Date.now() + PLANS[plan].days * 86400000
        );

    const result = await pool.query(
      `INSERT INTO users
       (username, password_hash, plan, expires_at)
       VALUES ($1, $2, $3, $4)
       RETURNING id, username, plan, expires_at, is_active`,
      [username, hash, plan, expiresAt]
    );

    res.json({
      success: true,
      user: result.rows[0]
    });
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({
        success: false,
        message: "Username already exists"
      });
    }

    console.error(error);
    res.status(500).json({
      success: false,
      message: "Server error"
    });
  }
});

// Admin: list users
app.get("/admin/users", adminAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, username, plan, expires_at, is_active, created_at
       FROM users ORDER BY created_at DESC`
    );

    res.json({
      success: true,
      users: result.rows
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false });
  }
});

// Admin: enable or disable user
app.post("/admin/disable", adminAuth, async (req, res) => {
  try {
    const { username, disabled } = req.body;

    if (
      typeof username !== "string" ||
      typeof disabled !== "boolean"
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid request"
      });
    }

    const result = await pool.query(
      `UPDATE users SET is_active = $1
       WHERE username = $2
       RETURNING username, is_active`,
      [!disabled, username]
    );

    if (!result.rowCount) {
      return res.status(404).json({
        success: false,
        message: "User not found"
      });
    }

    res.json({
      success: true,
      user: result.rows[0]
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false });
  }
});

// Admin: change password
app.post("/admin/password", adminAuth, async (req, res) => {
  try {
    const { username, newPassword } = req.body;

    if (
      typeof username !== "string" ||
      typeof newPassword !== "string" ||
      newPassword.length < 8 ||
      newPassword.length > 100
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid password"
      });
    }

    const hash = await bcrypt.hash(newPassword, 12);

    const result = await pool.query(
      `UPDATE users SET password_hash = $1
       WHERE username = $2 RETURNING username`,
      [hash, username]
    );

    if (!result.rowCount) {
      return res.status(404).json({
        success: false,
        message: "User not found"
      });
    }

    res.json({
      success: true,
      message: "Password updated"
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false });
  }
});

initializeDatabase()
  .then(() => {
    app.listen(PORT, () => {
      console.log("SASKE Login Server running on " + PORT);
    });
  })
  .catch(error => {
    console.error("Database error:", error);
    process.exit(1);
  });
