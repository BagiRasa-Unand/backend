const bcrypt = require('bcryptjs');
const db = require('../../config/database');
const { generateAccessToken, generateRefreshToken, verifyRefreshToken } = require('../../utils/jwt.util');

const SELF_SERVICE_ROLES = ['PENERIMA', 'DONATUR'];
const USER_COLUMNS = 'id, email, full_name, phone, role, roles::text[] AS roles, avatar_url, created_at';

/** Normalisasi kolom `roles` menjadi array string meskipun driver pg mengembalikan literal PostgreSQL `{A,B}`. */
function normalizeUserRoles(user) {
  if (!user) return user;
  let roles = user.roles;
  if (typeof roles === 'string') {
    roles = roles
      .replace(/^\{|\}$/g, '')
      .split(',')
      .map((r) => r.trim())
      .filter(Boolean);
  } else if (!Array.isArray(roles)) {
    roles = user.role ? [user.role] : [];
  }
  user.roles = roles;
  return user;
}

function httpError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

/** Peran aktif dipakai di token; `roles` berisi semua peran milik pengguna. */
function issueTokens(user, activeRole) {
  const payload = {
    id: user.id,
    email: user.email,
    role: activeRole,
    roles: user.roles,
    fullName: user.full_name,
  };
  return {
    user: { ...user, role: activeRole },
    accessToken: generateAccessToken(payload),
    refreshToken: generateRefreshToken(payload),
  };
}

/** Peran yang diminta jika dimiliki; selain itu peran utama. */
function pickRole(user, requested) {
  if (requested && user.roles.includes(requested)) return requested;
  return user.roles.includes(user.role) ? user.role : user.roles[0];
}

class AuthService {
  /**
   * Mengecek apakah email sudah terdaftar untuk auto-fill saat daftar peran kedua.
   */
  async checkEmail(rawEmail) {
    const email = String(rawEmail).trim().toLowerCase();
    const res = await db.query(
      `SELECT ${USER_COLUMNS}
       FROM users
       WHERE LOWER(email) = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      [email]
    );
    if (res.rows.length === 0) {
      return { exists: false };
    }
    const user = normalizeUserRoles(res.rows[0]);
    return {
      exists: true,
      fullName: user.full_name,
      phone: user.phone || '',
      roles: user.roles,
    };
  }

  /**
   * `roles` boleh berisi satu atau dua peran (PENERIMA dan/atau DONATUR).
   * `role` tunggal tetap diterima untuk klien lama.
   * Jika email sudah terdaftar dan identitas (nama, no. HP, password) cocok,
   * peran baru ditambahkan ke akun yang sama (1 email = 1 UUID).
   */
  async register({ email, password, fullName, phone, role, roles }) {
    // Email disimpan huruf kecil agar login tidak peka huruf besar/kecil
    email = String(email).trim().toLowerCase();
    const cleanName = String(fullName).trim();
    const cleanPhone = phone != null ? String(phone).trim() : '';

    let wanted = Array.isArray(roles) && roles.length > 0 ? roles : [role || 'PENERIMA'];
    wanted = [...new Set(wanted.map((r) => String(r).toUpperCase()))];

    // Hanya PENERIMA dan DONATUR yang boleh mendaftar sendiri
    if (!wanted.every((r) => SELF_SERVICE_ROLES.includes(r))) {
      throw httpError('Peran pendaftaran tidak valid.', 400);
    }

    const existingRes = await db.query(
      `SELECT ${USER_COLUMNS}, password_hash, is_active
       FROM users
       WHERE LOWER(email) = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      [email]
    );

    if (existingRes.rows.length > 0) {
      const existing = normalizeUserRoles(existingRes.rows[0]);
      if (!existing.is_active) {
        throw httpError('Akun dengan email ini dinonaktifkan.', 403);
      }

      if (cleanName !== String(existing.full_name).trim()) {
        throw httpError(
          'Email sudah terdaftar dengan nama berbeda. Gunakan nama akun yang sama atau email lain.',
          409
        );
      }

      const existingPhone = existing.phone != null ? String(existing.phone).trim() : '';
      if (cleanPhone !== existingPhone) {
        throw httpError(
          'Email sudah terdaftar dengan nomor HP berbeda. Gunakan nomor HP akun yang sama atau email lain.',
          409
        );
      }

      const passwordMatches = await bcrypt.compare(password, existing.password_hash);
      if (!passwordMatches) {
        throw httpError(
          'Email sudah terdaftar. Masukkan kata sandi akun tersebut untuk menambah peran baru.',
          401
        );
      }

      const mergedRoles = [...new Set([...existing.roles, ...wanted])];
      if (mergedRoles.length === existing.roles.length) {
        throw httpError(
          'Email ini sudah terdaftar untuk peran yang dipilih. Silakan langsung masuk.',
          409
        );
      }

      const updatedRes = await db.query(
        `UPDATE users
         SET roles = $1::user_role_enum[], updated_at = CURRENT_TIMESTAMP
         WHERE id = $2
         RETURNING ${USER_COLUMNS}`,
        [mergedRoles, existing.id]
      );
      const updatedUser = normalizeUserRoles(updatedRes.rows[0]);
      return issueTokens(updatedUser, pickRole(updatedUser, wanted[0]));
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    const result = await db.query(
      `INSERT INTO users (email, password_hash, full_name, phone, role, roles)
       VALUES ($1, $2, $3, $4, $5, $6::user_role_enum[])
       RETURNING ${USER_COLUMNS}`,
      [email, passwordHash, cleanName, cleanPhone || null, wanted[0], wanted]
    );

    const user = normalizeUserRoles(result.rows[0]);
    return issueTokens(user, pickRole(user));
  }

  /** `role` opsional: peran yang dipilih saat login (untuk akun dua peran). */
  async login({ email, password, role }) {
    const result = await db.query(
      `SELECT ${USER_COLUMNS}, password_hash, is_active
       FROM users
       WHERE LOWER(email) = $1
       ORDER BY created_at DESC`,
      [String(email).trim().toLowerCase()]
    );

    if (result.rows.length === 0) {
      throw httpError('Email atau password tidak valid.', 401);
    }

    const passwordMatched = [];
    for (const row of result.rows) {
      if (await bcrypt.compare(password, row.password_hash)) {
        passwordMatched.push(normalizeUserRoles(row));
      }
    }

    if (passwordMatched.length === 0) {
      throw httpError('Email atau password tidak valid.', 401);
    }

    const activeMatched = passwordMatched.filter((u) => u.is_active);
    if (activeMatched.length === 0) {
      throw httpError('Akun dinonaktifkan. Silakan hubungi administrator.', 403);
    }

    if (!role && activeMatched.length > 1) {
      const allRoles = [...new Set(activeMatched.flatMap((u) => u.roles))];
      if (allRoles.length > 1) {
        const primary = { ...activeMatched[0] };
        delete primary.password_hash;
        delete primary.is_active;
        const resultPayload = issueTokens({ ...primary, roles: allRoles }, pickRole(primary));
        return { ...resultPayload, multiAccount: true };
      }
    }

    const user = role
      ? activeMatched.find((u) => u.roles.includes(role))
      : activeMatched[0];

    if (!user) {
      throw httpError('Akun ini tidak memiliki peran tersebut.', 403);
    }

    delete user.password_hash;
    delete user.is_active;
    return issueTokens(user, pickRole(user, role));
  }

  /** Pindah akun: token baru dengan peran lain milik pengguna yang sama. */
  async switchRole(userId, role) {
    const result = await db.query(
      `SELECT ${USER_COLUMNS}, is_active FROM users WHERE id = $1`,
      [userId]
    );
    const user = normalizeUserRoles(result.rows[0]);
    if (!user || !user.is_active) {
      throw httpError('Pengguna tidak valid atau tidak aktif.', 401);
    }
    if (!role || !user.roles.includes(role)) {
      throw httpError('Akun ini tidak memiliki peran tersebut.', 403);
    }
    delete user.is_active;
    return issueTokens(user, role);
  }

  async refreshToken(refreshToken) {
    if (!refreshToken) {
      throw httpError('Refresh token diperlukan.', 400);
    }

    let decoded;
    try {
      decoded = verifyRefreshToken(refreshToken);
    } catch (err) {
      throw httpError('Refresh token kadaluwarsa atau tidak valid.', 401);
    }

    const userRes = await db.query(
      `SELECT ${USER_COLUMNS}, is_active FROM users WHERE id = $1`,
      [decoded.id]
    );
    const user = normalizeUserRoles(userRes.rows[0]);
    if (!user || !user.is_active) {
      throw httpError('Pengguna tidak valid atau tidak aktif.', 401);
    }

    // Pertahankan peran aktif sesi ini selama masih dimiliki.
    const { accessToken } = issueTokens(user, pickRole(user, decoded.role));
    return { accessToken };
  }

  async registerDeviceToken(userId, { fcmToken, platform = 'android' }) {
    if (!fcmToken) {
      const error = new Error('fcmToken wajib disertakan.');
      error.statusCode = 400;
      throw error;
    }

    await db.query(
      `INSERT INTO user_devices (user_id, fcm_token, device_platform, last_active_at)
       VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
       ON CONFLICT (fcm_token)
       DO UPDATE SET
         user_id = EXCLUDED.user_id,
         device_platform = EXCLUDED.device_platform,
         last_active_at = CURRENT_TIMESTAMP`,
      [userId, fcmToken, platform]
    );

    return { success: true };
  }

  async getProfile(userId) {
    const result = await db.query(
      `SELECT ${USER_COLUMNS} FROM users WHERE id = $1`,
      [userId]
    );

    if (result.rows.length === 0) {
      const error = new Error('Pengguna tidak ditemukan.');
      error.statusCode = 404;
      throw error;
    }

    return normalizeUserRoles(result.rows[0]);
  }
}

module.exports = new AuthService();

