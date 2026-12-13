// Persistence for the authorization server. Every record carries `expiresAt`
// (ms since epoch); reads treat expired records as absent. Codes and refresh
// tokens are stored only as SHA-256 hashes (the map key). The operations that
// must not race between instances (consume, code attempts, send counting,
// redeem, rotate) are atomic.

export interface ClientRecord {
  clientId: string;
  redirectUris: string[];
  clientName?: string;
  createdAt: number;
  expiresAt: number;
}

/**
 * A pending authorization: stage "code" waits for the emailed sign-in code,
 * stage "consent" for the Allow / Deny button.
 */
export interface PendingRecord {
  stage: "code" | "consent";
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state?: string;
  scope: string;
  /** SHA-256 of the random cookie set on the browser that started the flow. */
  bindingHash: string;
  /** HMAC of the emailed sign-in code, bound to this pending id (stage "code"). */
  codeHash?: string;
  /** Wrong codes entered so far (stage "code"). */
  failedTries?: number;
  expiresAt: number;
}

/**
 * What a code attempt decided: "ok" (right code, right browser), "wrong"
 * (counts as a try), "reject" (wrong browser: refused without counting).
 */
export type CodeVerdict = "ok" | "wrong" | "reject";

export type CodeAttemptResult =
  | { status: "ok"; pending: PendingRecord }
  | { status: "wrong"; triesLeft: number }
  | { status: "locked" }
  | { status: "rejected" }
  | { status: "gone" };

export interface SendWindow {
  windowMs: number;
  max: number;
}

export interface CodeRecord {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  email: string;
  scope: string;
  used: boolean;
  /** Token family created when the code was redeemed (set on first use). */
  familyId?: string;
  expiresAt: number;
}

export interface FamilyRecord {
  email: string;
  clientId: string;
  revoked: boolean;
  expiresAt: number;
}

export interface RefreshRecord {
  familyId: string;
  clientId: string;
  email: string;
  scope: string;
  used: boolean;
  familyExpiresAt: number;
  expiresAt: number;
}

export type RedeemResult =
  | { status: "ok"; code: CodeRecord }
  | { status: "invalid" }
  | { status: "replayed"; revokedFamilyId?: string };

export type RotateResult =
  | { status: "ok"; old: RefreshRecord; next: RefreshRecord }
  | { status: "invalid" }
  | { status: "reused"; revokedFamilyId: string };

export interface Store {
  putClient(rec: ClientRecord): Promise<void>;
  getClient(clientId: string, now: number): Promise<ClientRecord | null>;

  putPending(id: string, rec: PendingRecord): Promise<void>;
  /** Plain read (no side effects). Null when absent or expired. */
  getPending(id: string, now: number): Promise<PendingRecord | null>;
  /**
   * Atomically judge a sign-in code for a stage "code" record. "ok" moves the
   * record to stage "consent" (code hash dropped, new expiry); "wrong" counts a
   * try and deletes the record at `maxTries` ("locked"); "reject" changes
   * nothing. Absent, expired or not-at-code-stage records give "gone".
   */
  attemptCode(
    id: string,
    check: (rec: PendingRecord) => CodeVerdict,
    opts: { maxTries: number; consentTtlMs: number },
    now: number,
  ): Promise<CodeAttemptResult>;
  /** Atomically read and delete. Returns null when absent or expired. */
  consumePending(id: string, now: number): Promise<PendingRecord | null>;

  /**
   * Atomically count one sign-in email against every window (shared by all
   * instances: it is one owner). Returns false, counting nothing, when any
   * window is already full.
   */
  reserveSend(windows: SendWindow[], now: number): Promise<boolean>;

  putCode(hash: string, rec: CodeRecord): Promise<void>;
  /**
   * Atomically redeem a code. If `check` (client, redirect URI, PKCE) fails the
   * code is left untouched and "invalid" is returned. On first use: marks it
   * used, records the family id and creates the family. On a second use:
   * revokes the family the first use created and reports "replayed".
   */
  redeemCode(
    hash: string,
    check: (code: CodeRecord) => boolean,
    family: { id: string; expiresAt: number },
    now: number,
  ): Promise<RedeemResult>;

  getFamily(familyId: string, now: number): Promise<FamilyRecord | null>;
  revokeFamily(familyId: string): Promise<void>;

  putRefresh(hash: string, rec: RefreshRecord): Promise<void>;
  /**
   * Atomically rotate: the old token must exist, be unused, belong to
   * `clientId`, and its family must be active. Marks it used and stores the
   * new one. Presenting an already-used token revokes the whole family.
   */
  rotateRefresh(oldHash: string, clientId: string, newHash: string, ttlMs: number, now: number): Promise<RotateResult>;
}
