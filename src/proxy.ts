import { NextResponse, type NextRequest } from "next/server";

/**
 * Optional password gate. Set DESK_PASSWORD on the server and every page and API route
 * asks for it (any username). Leave it unset and the desk is open to anyone with the URL.
 */
export function proxy(req: NextRequest) {
  const password = process.env.DESK_PASSWORD;
  if (!password) return NextResponse.next();
  const header = req.headers.get("authorization") ?? "";
  if (header.startsWith("Basic ")) {
    try {
      const decoded = atob(header.slice(6));
      if (decoded.slice(decoded.indexOf(":") + 1) === password) return NextResponse.next();
    } catch {}
  }
  return new NextResponse("Password required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Depeg Arb Desk"' },
  });
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
