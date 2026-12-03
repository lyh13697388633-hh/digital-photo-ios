import { NextResponse } from "next/server";
import { AiError, type AiPublicCode } from "./types";

export interface ErrorBody {
  error: string;
  code: AiPublicCode;
}

export function fail(error: unknown): NextResponse<ErrorBody> {
  if (error instanceof AiError) {
    return NextResponse.json<ErrorBody>({ error: error.message, code: error.code }, { status: error.status });
  }
  if (typeof error === "object" && error !== null && (error as { name?: string }).name === "TimeoutError") {
    return NextResponse.json<ErrorBody>({ error: "upstream timeout", code: "Upstream" }, { status: 504 });
  }
  console.error("[ai] unexpected", error);
  return NextResponse.json<ErrorBody>({ error: "internal error", code: "Upstream" }, { status: 500 });
}

/** Anonymous installs are the only identity this proxy has; never trust the value as a key. */
export function deviceIdOf(request: Request): string {
  const header = request.headers.get("x-device-id") ?? "";
  if (/^[A-Za-z0-9_-]{8,64}$/.test(header)) return header;
  return `ip:${ipOf(request) ?? "anonymous"}`;
}

/**
 * The frame serial the firmware reports at /deviceInfo (32 uppercase hex in the wild).
 * Uppercasing keeps one frame on one ledger row even if a batch changes its casing.
 */
export function snOf(request: Request): string | null {
  const header = (request.headers.get("x-device-sn") ?? "").trim().toUpperCase();
  return /^[A-Z0-9]{8,64}$/.test(header) ? header : null;
}

/**
 * Absent when Next is reached directly instead of through a reverse proxy.
 * Returning null keeps unrelated visitors out of one shared "unknown" bucket.
 */
export function ipOf(request: Request): string | null {
  const value = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return value && value.length > 0 ? value : null;
}
