// In-memory Store for tests and local runs. Single-process, so every method is
// trivially atomic (no awaits between read and write).

import type {
  ClientRecord,
  CodeAttemptResult,
  CodeRecord,
  CodeVerdict,
  FamilyRecord,
  PendingRecord,
  RedeemResult,
  RefreshRecord,
  RotateResult,
  SendWindow,
  Store,
} from "./types.js";

function live<T extends { expiresAt: number }>(rec: T | undefined, now: number): T | null {
  return rec && rec.expiresAt > now ? rec : null;
}

export class MemoryStore implements Store {
  readonly clients = new Map<string, ClientRecord>();
  readonly pending = new Map<string, PendingRecord>();
  readonly codes = new Map<string, CodeRecord>();
  readonly families = new Map<string, FamilyRecord>();
  readonly refresh = new Map<string, RefreshRecord>();
  /** Times of sign-in emails within the longest window. */
  sends: number[] = [];

  async putClient(rec: ClientRecord): Promise<void> {
    this.clients.set(rec.clientId, { ...rec });
  }

  async getClient(clientId: string, now: number): Promise<ClientRecord | null> {
    return live(this.clients.get(clientId), now);
  }

  async putPending(id: string, rec: PendingRecord): Promise<void> {
    this.pending.set(id, { ...rec });
  }

  async getPending(id: string, now: number): Promise<PendingRecord | null> {
    const rec = live(this.pending.get(id), now);
    return rec ? { ...rec } : null;
  }

  async attemptCode(
    id: string,
    check: (rec: PendingRecord) => CodeVerdict,
    opts: { maxTries: number; consentTtlMs: number },
    now: number,
  ): Promise<CodeAttemptResult> {
    const rec = live(this.pending.get(id), now);
    if (!rec || rec.stage !== "code") return { status: "gone" };
    const verdict = check({ ...rec });
    if (verdict === "reject") return { status: "rejected" };
    if (verdict === "ok") {
      const next: PendingRecord = { ...rec, stage: "consent", expiresAt: now + opts.consentTtlMs };
      delete next.codeHash;
      delete next.failedTries;
      this.pending.set(id, next);
      return { status: "ok", pending: { ...next } };
    }
    const tries = (rec.failedTries ?? 0) + 1;
    if (tries >= opts.maxTries) {
      this.pending.delete(id);
      return { status: "locked" };
    }
    rec.failedTries = tries;
    return { status: "wrong", triesLeft: opts.maxTries - tries };
  }

  async reserveSend(windows: SendWindow[], now: number): Promise<boolean> {
    const longest = Math.max(...windows.map((w) => w.windowMs));
    const recent = this.sends.filter((t) => t > now - longest);
    for (const w of windows) {
      if (recent.filter((t) => t > now - w.windowMs).length >= w.max) {
        this.sends = recent;
        return false;
      }
    }
    recent.push(now);
    this.sends = recent;
    return true;
  }

  async consumePending(id: string, now: number): Promise<PendingRecord | null> {
    const rec = this.pending.get(id);
    this.pending.delete(id);
    return live(rec, now);
  }

  async putCode(hash: string, rec: CodeRecord): Promise<void> {
    this.codes.set(hash, { ...rec });
  }

  async redeemCode(
    hash: string,
    check: (code: CodeRecord) => boolean,
    family: { id: string; expiresAt: number },
    now: number,
  ): Promise<RedeemResult> {
    const code = live(this.codes.get(hash), now);
    if (!code) return { status: "invalid" };
    if (code.used) {
      if (code.familyId) this.revokeFamilySync(code.familyId);
      return { status: "replayed", revokedFamilyId: code.familyId };
    }
    if (!check(code)) return { status: "invalid" };
    code.used = true;
    code.familyId = family.id;
    this.families.set(family.id, {
      email: code.email,
      clientId: code.clientId,
      revoked: false,
      expiresAt: family.expiresAt,
    });
    return { status: "ok", code: { ...code } };
  }

  async getFamily(familyId: string, now: number): Promise<FamilyRecord | null> {
    return live(this.families.get(familyId), now);
  }

  async revokeFamily(familyId: string): Promise<void> {
    this.revokeFamilySync(familyId);
  }

  private revokeFamilySync(familyId: string): void {
    const fam = this.families.get(familyId);
    if (fam) fam.revoked = true;
  }

  async putRefresh(hash: string, rec: RefreshRecord): Promise<void> {
    this.refresh.set(hash, { ...rec });
  }

  async rotateRefresh(
    oldHash: string,
    clientId: string,
    newHash: string,
    ttlMs: number,
    now: number,
  ): Promise<RotateResult> {
    const old = live(this.refresh.get(oldHash), now);
    if (!old || old.clientId !== clientId) return { status: "invalid" };
    const fam = live(this.families.get(old.familyId), now);
    if (!fam) return { status: "invalid" };
    if (old.used || fam.revoked) {
      this.revokeFamilySync(old.familyId);
      return { status: "reused", revokedFamilyId: old.familyId };
    }
    old.used = true;
    const next: RefreshRecord = {
      ...old,
      used: false,
      expiresAt: Math.min(now + ttlMs, old.familyExpiresAt),
    };
    this.refresh.set(newHash, next);
    return { status: "ok", old: { ...old }, next: { ...next } };
  }
}
