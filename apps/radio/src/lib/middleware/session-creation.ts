import { randomBytes } from "node:crypto";

import { getSessionId } from "@/lib/auth/session";

function generateSessionId(): string {
  return randomBytes(32).toString("hex");
}

export function getOrCreateSessionFromRequest(cookieHeader: string | null): {
  sessionId: string;
  shouldSetCookie: boolean;
} {
  let sessionId = getSessionId(cookieHeader);
  let shouldSetCookie = false;

  if (!sessionId) {
    sessionId = generateSessionId();
    shouldSetCookie = true;
  }

  return { sessionId, shouldSetCookie };
}
