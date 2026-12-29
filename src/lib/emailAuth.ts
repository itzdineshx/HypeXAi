import { clearAuthToken, postJson, setAuthToken } from "@/lib/api";

const SESSION_STORAGE_KEY = "hype_email_session";

export type EmailSession = {
  email: string;
  userId?: string;
  signedAt: string;
};

type AuthTokenResponse = {
  access_token: string;
  user: {
    user_id: string;
    email?: string | null;
  };
};

function normalizeEmail(rawEmail: string): string {
  return rawEmail.trim().toLowerCase();
}

export async function registerWithEmail(email: string, password: string): Promise<EmailSession> {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail || !password) {
    throw new Error("Email and password are required.");
  }

  const res = await postJson<AuthTokenResponse, { email: string; password: string }>("/auth/register", {
    email: normalizedEmail,
    password,
  });

  setAuthToken(res.access_token);
  const session: EmailSession = {
    email: res.user.email || normalizedEmail,
    userId: res.user.user_id,
    signedAt: new Date().toISOString(),
  };
  saveEmailSession(session);
  return session;
}

export async function signInWithEmail(email: string, password: string): Promise<EmailSession> {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail || !password) {
    throw new Error("Email and password are required.");
  }

  const res = await postJson<AuthTokenResponse, { email: string; password: string }>("/auth/login", {
    email: normalizedEmail,
    password,
  });

  setAuthToken(res.access_token);
  const session: EmailSession = {
    email: res.user.email || normalizedEmail,
    userId: res.user.user_id,
    signedAt: new Date().toISOString(),
  };
  saveEmailSession(session);
  return session;
}

export function loadEmailSession(): EmailSession | null {
  if (typeof window === "undefined") return null;
  const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as EmailSession;
    if (!parsed?.email || !parsed?.signedAt) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveEmailSession(session: EmailSession): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
}

export function clearEmailSession(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(SESSION_STORAGE_KEY);
  clearAuthToken();
}
