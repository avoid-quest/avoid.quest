const SESSION_COOKIE_NAME = "radio_session_id";
const SESSION_ID_PATTERN = /^[0-9a-f]{64}$/u;

function isValidSessionId(
  sessionId: string | null | undefined
): sessionId is string {
  return typeof sessionId === "string" && SESSION_ID_PATTERN.test(sessionId);
}

export function getSessionId(cookieHeader: string | null): string | null {
  if (!cookieHeader) {
    return null;
  }

  const cookieList = cookieHeader.split(";").map((c) => c.trim());
  const sessionCookie = cookieList.find((c) =>
    c.startsWith(`${SESSION_COOKIE_NAME}=`)
  );

  if (!sessionCookie) {
    return null;
  }

  const [, sessionId] = sessionCookie.split("=");
  return isValidSessionId(sessionId) ? sessionId : null;
}
