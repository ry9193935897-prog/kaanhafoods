import jwt from 'jsonwebtoken';

export const ADMIN_COOKIE_NAME = 'kaanhafoods_admin_token';

export function signAdminToken(admin, jwtSecret) {
  return jwt.sign(
    { sub: admin.id, username: admin.username, role: 'admin' },
    jwtSecret,
    { expiresIn: '12h' }
  );
}

export function extractTokenFromRequest(req) {
  const cookieToken = req.cookies?.[ADMIN_COOKIE_NAME];
  if (cookieToken) {
    return cookieToken;
  }
  const authHeader = req.headers?.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return null;
}

export function createRequireAdmin(jwtSecret) {
  return function requireAdmin(req, res, next) {
    const token = extractTokenFromRequest(req);
    if (!token) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    try {
      const payload = jwt.verify(token, jwtSecret);
      if (payload.role !== 'admin') {
        return res.status(403).json({ error: 'Forbidden' });
      }
      req.admin = { id: payload.sub, username: payload.username };
      return next();
    } catch {
      return res.status(401).json({ error: 'Invalid or expired session' });
    }
  };
}

export function verifySocketAdminToken(socket, jwtSecret) {
  try {
    const cookieHeader = socket.handshake.headers?.cookie || '';
    const cookies = Object.fromEntries(
      cookieHeader
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
          const idx = part.indexOf('=');
          return idx === -1
            ? [part, '']
            : [part.slice(0, idx), decodeURIComponent(part.slice(idx + 1))];
        })
    );
    const token =
      socket.handshake.auth?.token ||
      cookies[ADMIN_COOKIE_NAME] ||
      null;
    if (!token) return null;
    const payload = jwt.verify(token, jwtSecret);
    if (payload.role !== 'admin') return null;
    return { id: payload.sub, username: payload.username };
  } catch {
    return null;
  }
}
