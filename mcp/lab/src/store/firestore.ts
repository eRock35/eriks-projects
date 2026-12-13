// Firestore-backed Store. `expiresAt` is written as a Firestore Timestamp so a
// TTL policy on that field (one per collection, see README) deletes old
// records; reads also check it because TTL deletion can lag by up to a day.
// Consume, code attempts, send counting, redeem and rotate run in transactions
// so two instances cannot both win (or both count past a limit).

import { Firestore, Timestamp, type DocumentData, type Transaction } from "@google-cloud/firestore";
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

export const COLLECTIONS = {
  clients: "clients",
  pending: "pending",
  codes: "codes",
  families: "families",
  refresh: "refresh",
  limits: "limits",
} as const;

const SEND_COUNTER_DOC = "code_send";

function toDoc(rec: { expiresAt: number }): DocumentData {
  const out: DocumentData = {};
  for (const [k, v] of Object.entries(rec)) {
    if (v !== undefined) out[k] = v;
  }
  out.expiresAt = Timestamp.fromMillis(rec.expiresAt);
  return out;
}

function fromDoc<T extends { expiresAt: number }>(data: DocumentData | undefined, now: number): T | null {
  if (!data) return null;
  const exp = data.expiresAt instanceof Timestamp ? data.expiresAt.toMillis() : Number(data.expiresAt);
  if (!(exp > now)) return null;
  return { ...data, expiresAt: exp } as T;
}

export class FirestoreStore implements Store {
  private readonly db: Firestore;
  private readonly prefix: string;

  /** prefix keeps this server's records apart when it shares a database with another server (default "labmcp_"). */
  constructor(opts: { projectId?: string; databaseId?: string; prefix?: string }) {
    this.prefix = opts.prefix ?? "labmcp_";
    this.db = new Firestore({
      projectId: opts.projectId,
      databaseId: opts.databaseId,
      ignoreUndefinedProperties: true,
    });
  }

  private col(name: keyof typeof COLLECTIONS) {
    return this.db.collection(this.prefix + COLLECTIONS[name]);
  }

  async putClient(rec: ClientRecord): Promise<void> {
    await this.col("clients").doc(rec.clientId).create(toDoc(rec));
  }

  async getClient(clientId: string, now: number): Promise<ClientRecord | null> {
    const snap = await this.col("clients").doc(clientId).get();
    return fromDoc<ClientRecord>(snap.data(), now);
  }

  async putPending(id: string, rec: PendingRecord): Promise<void> {
    await this.col("pending").doc(id).create(toDoc(rec));
  }

  async getPending(id: string, now: number): Promise<PendingRecord | null> {
    const snap = await this.col("pending").doc(id).get();
    return fromDoc<PendingRecord>(snap.data(), now);
  }

  async attemptCode(
    id: string,
    check: (rec: PendingRecord) => CodeVerdict,
    opts: { maxTries: number; consentTtlMs: number },
    now: number,
  ): Promise<CodeAttemptResult> {
    const ref = this.col("pending").doc(id);
    return this.db.runTransaction(async (tx): Promise<CodeAttemptResult> => {
      const snap = await tx.get(ref);
      const rec = fromDoc<PendingRecord>(snap.data(), now);
      if (!rec || rec.stage !== "code") return { status: "gone" };
      const verdict = check(rec);
      if (verdict === "reject") return { status: "rejected" };
      if (verdict === "ok") {
        const next: PendingRecord = { ...rec, stage: "consent", expiresAt: now + opts.consentTtlMs };
        delete next.codeHash;
        delete next.failedTries;
        tx.set(ref, toDoc(next)); // replaces the document: the code hash is gone
        return { status: "ok", pending: next };
      }
      const tries = (rec.failedTries ?? 0) + 1;
      if (tries >= opts.maxTries) {
        tx.delete(ref);
        return { status: "locked" };
      }
      tx.update(ref, { failedTries: tries });
      return { status: "wrong", triesLeft: opts.maxTries - tries };
    });
  }

  async reserveSend(windows: SendWindow[], now: number): Promise<boolean> {
    const ref = this.col("limits").doc(SEND_COUNTER_DOC);
    const longest = Math.max(...windows.map((w) => w.windowMs));
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const raw: unknown = snap.data()?.sends;
      const recent = (Array.isArray(raw) ? raw : []).filter(
        (t): t is number => typeof t === "number" && t > now - longest,
      );
      for (const w of windows) {
        if (recent.filter((t) => t > now - w.windowMs).length >= w.max) return false;
      }
      recent.push(now);
      tx.set(ref, { sends: recent, expiresAt: Timestamp.fromMillis(now + longest) });
      return true;
    });
  }

  async consumePending(id: string, now: number): Promise<PendingRecord | null> {
    const ref = this.col("pending").doc(id);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      tx.delete(ref);
      return fromDoc<PendingRecord>(snap.data(), now);
    });
  }

  async putCode(hash: string, rec: CodeRecord): Promise<void> {
    await this.col("codes").doc(hash).create(toDoc(rec));
  }

  async redeemCode(
    hash: string,
    check: (code: CodeRecord) => boolean,
    family: { id: string; expiresAt: number },
    now: number,
  ): Promise<RedeemResult> {
    const codeRef = this.col("codes").doc(hash);
    return this.db.runTransaction(async (tx): Promise<RedeemResult> => {
      const snap = await tx.get(codeRef);
      const code = fromDoc<CodeRecord>(snap.data(), now);
      if (!code) return { status: "invalid" };
      if (code.used) {
        if (code.familyId) this.revokeIn(tx, code.familyId);
        return { status: "replayed", revokedFamilyId: code.familyId };
      }
      if (!check(code)) return { status: "invalid" };
      tx.update(codeRef, { used: true, familyId: family.id });
      const fam: FamilyRecord = {
        email: code.email,
        clientId: code.clientId,
        revoked: false,
        expiresAt: family.expiresAt,
      };
      tx.create(this.col("families").doc(family.id), toDoc(fam));
      return { status: "ok", code: { ...code, used: true, familyId: family.id } };
    });
  }

  async getFamily(familyId: string, now: number): Promise<FamilyRecord | null> {
    const snap = await this.col("families").doc(familyId).get();
    return fromDoc<FamilyRecord>(snap.data(), now);
  }

  private revokeIn(tx: Transaction, familyId: string): void {
    // The family is created in the same transaction that marks the code used,
    // so it exists whenever code.familyId is set.
    tx.update(this.col("families").doc(familyId), { revoked: true });
  }

  async revokeFamily(familyId: string): Promise<void> {
    const ref = this.col("families").doc(familyId);
    await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists) tx.update(ref, { revoked: true });
    });
  }

  async putRefresh(hash: string, rec: RefreshRecord): Promise<void> {
    await this.col("refresh").doc(hash).create(toDoc(rec));
  }

  async rotateRefresh(
    oldHash: string,
    clientId: string,
    newHash: string,
    ttlMs: number,
    now: number,
  ): Promise<RotateResult> {
    const oldRef = this.col("refresh").doc(oldHash);
    return this.db.runTransaction(async (tx): Promise<RotateResult> => {
      const snap = await tx.get(oldRef);
      const old = fromDoc<RefreshRecord>(snap.data(), now);
      if (!old || old.clientId !== clientId) return { status: "invalid" };
      const famRef = this.col("families").doc(old.familyId);
      const fam = fromDoc<FamilyRecord>((await tx.get(famRef)).data(), now);
      if (!fam) return { status: "invalid" };
      if (old.used || fam.revoked) {
        tx.update(famRef, { revoked: true });
        return { status: "reused", revokedFamilyId: old.familyId };
      }
      const next: RefreshRecord = {
        ...old,
        used: false,
        expiresAt: Math.min(now + ttlMs, old.familyExpiresAt),
      };
      tx.update(oldRef, { used: true });
      tx.create(this.col("refresh").doc(newHash), toDoc(next));
      return { status: "ok", old: { ...old, used: true }, next };
    });
  }
}
