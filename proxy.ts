import { NextResponse, type NextRequest } from "next/server";
import {
  buildAppCsp,
  generateCspNonce,
  getCommonSecurityHeaders,
} from "@/lib/links/security-headers";

export function proxy(request: NextRequest) {
  const nonce = generateCspNonce();
  const isProd = process.env.NODE_ENV === "production";
  const csp = buildAppCsp(nonce, isProd);

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });

  response.headers.set("Content-Security-Policy", csp);
  const common = getCommonSecurityHeaders({
    referrerPolicy: "strict-origin-when-cross-origin",
    isProd,
  });
  for (const [key, value] of Object.entries(common)) {
    response.headers.set(key, value);
  }

  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization)
     * - favicon.ico
     * - /api/* and /go/* (which apply their own stricter route-class headers)
     */
    {
      source: "/((?!_next/static|_next/image|favicon.ico|api/|go/).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
