import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import type { ApiResponse } from "@/types";

// ── Core helpers ──────────────────────────────────────────────

export function ok<T>(data: T, message = "OK", init?: ResponseInit) {
  return NextResponse.json<ApiResponse<T>>(
    { data, error: null, message },
    init
  );
}

export function fail(
  message: string,
  status = 400,
  code?: string,
  details?: unknown
) {
  return NextResponse.json<ApiResponse<unknown> & { details?: unknown }>(
    {
      data: null,
      error: { message, code },
      message,
      ...(details !== undefined ? { details } : {}),
    },
    { status }
  );
}

export function fromError(error: unknown) {
  if (error instanceof ZodError) {
    return fail("Validation failed", 422, "VALIDATION_ERROR", {
      issues: error.issues,
    });
  }
  if (error instanceof Error) {
    return fail(error.message, 400);
  }
  return fail("Unexpected server error", 500, "INTERNAL_ERROR");
}

// ── Named aliases used by controllers ─────────────────────────

export function apiSuccess<T>(data: T, message = "OK") {
  return ok(data, message);
}

export function apiCreated<T>(data: T, message = "Created") {
  return ok(data, message, { status: 201 });
}

export function apiError(
  message: string,
  status = 500,
  code = "ERROR",
  details?: unknown
) {
  return fail(message, status, code, details);
}

export function apiNotFound(resource: string) {
  return fail(`${resource} not found`, 404, "NOT_FOUND");
}

export function apiValidationError(error: unknown) {
  if (error instanceof ZodError) {
    return fail("Validation failed", 422, "VALIDATION_ERROR", {
      issues: error.issues,
    });
  }
  return fail(String(error), 422, "VALIDATION_ERROR");
}

export function apiUnprocessable(message: string, code = "UNPROCESSABLE") {
  return fail(message, 422, code);
}

export function apiConflict(message: string) {
  return fail(message, 409, "CONFLICT");
}

// ── Request context extraction ────────────────────────────────

interface RequestContext {
  tenantId: string;
  userId: string;
  userName: string;
  userEmail: string;
}

export function getRequestContext(req: NextRequest): RequestContext {
  // In development, use ENV defaults; in production these come from auth middleware.
  // The seed data uses "11111111-1111-1111-1111-111111111111" as tenant; .env may differ.
  // Until auth is wired, we default to the seed tenant so CRUD operations match existing data.
  const SEED_TENANT = "11111111-1111-1111-1111-111111111111";
  return {
    tenantId:
      req.headers.get("x-tenant-id") ??
      (process.env.DEV_TENANT_ID?.trim() || SEED_TENANT),
    userId:
      req.headers.get("x-user-id") ??
      process.env.DEV_USER_ID?.trim() ??
      "00000000-0000-0000-0000-000000000001",
    userName:
      req.headers.get("x-user-name") ??
      process.env.DEV_USER_NAME?.trim() ??
      "Dev Admin",
    userEmail:
      req.headers.get("x-user-email") ??
      process.env.DEV_USER_EMAIL?.trim() ??
      "dev@structum.ai",
  };
}