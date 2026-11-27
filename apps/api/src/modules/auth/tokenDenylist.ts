import jwt from 'jsonwebtoken';

interface RevokedTokenEntry {
  expiresAt: number; // Unix timestamp in ms
}

class TokenDenylist {
  private denylist = new Map<string, RevokedTokenEntry>();
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor() {
    // Periodically clean up expired tokens every 10 minutes
    this.sweepTimer = setInterval(() => this.cleanup(), 10 * 60 * 1000);
    if (this.sweepTimer.unref) {
      this.sweepTimer.unref();
    }
  }

  revoke(token: string): void {
    if (!token) return;
    try {
      const decoded = jwt.decode(token) as { exp?: number } | null;
      const expiresAt = decoded?.exp ? decoded.exp * 1000 : Date.now() + 7 * 24 * 60 * 60 * 1000;
      // Only keep in denylist if not already expired
      if (expiresAt > Date.now()) {
        this.denylist.set(token, { expiresAt });
      }
    } catch {
      // If unparseable, store with default 24h expiration
      this.denylist.set(token, { expiresAt: Date.now() + 24 * 60 * 60 * 1000 });
    }
  }

  isRevoked(token: string): boolean {
    if (!token) return false;
    const entry = this.denylist.get(token);
    if (!entry) return false;
    if (Date.now() > entry.expiresAt) {
      this.denylist.delete(token);
      return false;
    }
    return true;
  }

  private cleanup(): void {
    const now = Date.now();
    for (const [token, entry] of this.denylist.entries()) {
      if (now > entry.expiresAt) {
        this.denylist.delete(token);
      }
    }
  }

  // Clear for tests
  clear(): void {
    this.denylist.clear();
  }

  size(): number {
    return this.denylist.size;
  }

  destroy(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    this.denylist.clear();
  }
}

export const tokenDenylist = new TokenDenylist();
