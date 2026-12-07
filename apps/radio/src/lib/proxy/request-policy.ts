import {
  createRequestId,
  problemResponse,
  runApiRoute,
} from "@avoid.quest/error";
import type { AppError, AppErrorInit } from "@avoid.quest/error";

import { getCorsHeaders, getCorsOptionsHeaders } from "@/lib/middleware/cors";
import type { CorsHeaders } from "@/lib/middleware/cors";
import { validateAuthAndRateLimit } from "@/lib/middleware/rate-limit";
import { createSessionCookie } from "@/lib/middleware/session";

type ProxyAuthResult = Exclude<
  Awaited<ReturnType<typeof validateAuthAndRateLimit>>,
  Response
>;

type ProxyPolicyDependencies = {
  validateAuthAndRateLimit: typeof validateAuthAndRateLimit;
};

type ProxyRouteContext = {
  auth: ProxyAuthResult;
  origin: string;
  request: Request;
  requestId: string;
};

type ProxyRouteConfig = {
  createSessionIfMissing?: boolean;
  env: Parameters<typeof validateAuthAndRateLimit>[1];
  fallback: Omit<AppErrorInit, "cause">;
  identifier: string;
  operation: string;
  request: Request;
  run: (context: ProxyRouteContext) => Promise<Response>;
};

type ProxyGetAdapterConfig = Omit<ProxyRouteConfig, "request">;

type ProxyGetAdapterInput = {
  request: Request;
};

function resolveProxyOrigin(request: Request): string {
  try {
    return new URL(request.url).origin;
  } catch {
    return "*";
  }
}

function withSessionCookie(response: Response, sessionId: string): Response {
  const headers = new Headers(response.headers);
  headers.append("Set-Cookie", createSessionCookie(sessionId));

  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
}

export function createProxyRequestPolicy(
  dependencies: ProxyPolicyDependencies = {
    validateAuthAndRateLimit,
  }
) {
  const problem = (error: AppError, origin: string, requestId: string) =>
    problemResponse(error, {
      headers: getCorsHeaders(origin),
      requestId,
    });

  const options = (request: Request) => {
    const requestId = createRequestId(request);
    const headers = new Headers(
      getCorsOptionsHeaders(resolveProxyOrigin(request))
    );
    headers.set("x-request-id", requestId);

    return new Response(null, {
      headers,
      status: 200,
    });
  };

  const errorHeaders = (request: Request): CorsHeaders =>
    getCorsHeaders(resolveProxyOrigin(request));

  const run = (config: ProxyRouteConfig): Promise<Response> =>
    runApiRoute({
      errorHeaders: ({ request }) => errorHeaders(request),
      fallback: config.fallback,
      operation: config.operation,
      request: config.request,
      run: async ({ requestId }) => {
        const origin = resolveProxyOrigin(config.request);
        const authResult = await dependencies.validateAuthAndRateLimit(
          config.request,
          config.env,
          config.identifier,
          {
            createSessionIfMissing: config.createSessionIfMissing ?? true,
            requestId,
          }
        );

        if (authResult instanceof Response) {
          return authResult;
        }

        const response = await config.run({
          auth: authResult,
          origin,
          request: config.request,
          requestId,
        });

        if (!authResult.shouldSetCookie) {
          return response;
        }

        return withSessionCookie(response, authResult.sessionId);
      },
    });

  const get =
    (config: ProxyGetAdapterConfig) =>
    ({ request }: ProxyGetAdapterInput): Promise<Response> =>
      run({
        ...config,
        request,
      });

  return {
    errorHeaders,
    get,
    options,
    problem,
    run,
  };
}
