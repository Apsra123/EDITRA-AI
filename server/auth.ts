import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';

const CONFIG_PATH = path.resolve(process.cwd(), 'firebase-applet-config.json');

interface FirebaseAppletConfig {
  projectId: string;
}

let cachedConfig: FirebaseAppletConfig | null = null;
function getFirebaseProjectId(): string {
  if (!cachedConfig) {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    cachedConfig = JSON.parse(raw) as FirebaseAppletConfig;
  }
  return cachedConfig.projectId;
}

export const BOOTSTRAPPED_ADMIN_EMAIL = 'p06052749@gmail.com';

interface JwkKey {
  kid: string;
  kty: string;
  alg?: string;
  n: string;
  e: string;
}

let jwksCache: { keys: JwkKey[]; fetchedAt: number } | null = null;
const JWKS_TTL_MS = 1000 * 60 * 60; // 1 hour

async function getGoogleJwks(): Promise<JwkKey[]> {
  if (jwksCache && Date.now() - jwksCache.fetchedAt < JWKS_TTL_MS) {
    return jwksCache.keys;
  }
  const resp = await fetch(
    'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error(`Failed to fetch Firebase public keys (${resp.status})`);
  }
  const data = (await resp.json()) as { keys?: JwkKey[] };
  if (!Array.isArray(data.keys) || data.keys.length === 0) {
    throw new Error('Firebase JWKS response missing keys');
  }
  jwksCache = { keys: data.keys, fetchedAt: Date.now() };
  return data.keys;
}

function base64UrlDecode(segment: string): Buffer {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

export interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
  isAdmin: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: VerifiedUser;
    }
  }
}

export async function verifyFirebaseIdToken(token: string): Promise<VerifiedUser> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed authentication token');
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as {
    iss?: string;
    aud?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token signing algorithm');
  }

  const projectId = getFirebaseProjectId();
  const expectedIss = `https://securetoken.google.com/${projectId}`;
  const nowSec = Math.floor(Date.now() / 1000);

  if (payload.aud !== projectId) {
    throw new Error('Token audience mismatch');
  }
  if (payload.iss !== expectedIss) {
    throw new Error('Token issuer mismatch');
  }
  if (!payload.sub || typeof payload.sub !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(payload.sub)) {
    throw new Error('Invalid token subject');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Token expired');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Invalid token issued-at time');
  }

  const keys = await getGoogleJwks();
  let matching = keys.find((k) => k.kid === header.kid);
  if (!matching) {
    // Refresh JWKS once on key rotation
    jwksCache = null;
    const refreshed = await getGoogleJwks();
    matching = refreshed.find((k) => k.kid === header.kid);
  }
  if (!matching) {
    throw new Error('Signing key not found for token');
  }

  const publicKey = crypto.createPublicKey({
    key: {
      kty: matching.kty,
      n: matching.n,
      e: matching.e,
    },
    format: 'jwk',
  });

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const valid = verifier.verify(publicKey, base64UrlDecode(signatureB64));
  if (!valid) {
    throw new Error('Token signature verification failed');
  }

  const email = (payload.email || '').toLowerCase();
  const emailVerified = Boolean(payload.email_verified);
  return {
    uid: payload.sub,
    email,
    emailVerified,
    name: payload.name || email.split('@')[0] || 'Creator',
    isAdmin: emailVerified && email === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase(),
  };
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    let token = '';
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    } else if (typeof req.query.token === 'string' && req.query.token.length > 0) {
      // Used strictly for HTML5 <video src="..."> streaming where browsers cannot attach headers
      token = req.query.token;
    }

    if (!token) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }

    const user = await verifyFirebaseIdToken(token);
    req.user = user;
    next();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid token';
    res.status(401).json({ error: `Authentication failed: ${message}` });
  }
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (!req.user.isAdmin) {
    res.status(403).json({ error: 'Administrator privileges required.' });
    return;
  }
  next();
}
