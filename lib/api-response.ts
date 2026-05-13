import { NextRequest, NextResponse } from "next/server";
import jwt from "jsonwebtoken";
import { ZodError } from "zod";
import type { ApiResponse } from "@/types";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
  "Surrogate-Control": "no-store",
};

// ── Core helpers ──────────────────────────────────────────────

export function ok<T>(data: T, message = "OK", init?: ResponseInit) {
  const headers = new Headers(init?.headers);
  for (const [key, value] of Object.entries(NO_STORE_HEADERS)) {
    headers.set(key, value);
  }
  return NextResponse.json<ApiResponse<T>>(
    { data, error: null, message },
    { ...init, headers }
  );
}

export function fail(
  message: string,
  status = 400,
  code?: string,
  details?: unknown
) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(NO_STORE_HEADERS)) {
    headers.set(key, value);
  }
  return NextResponse.json<ApiResponse<unknown> & { details?: unknown }>(
    {
      data: null,
      error: { message, code },
      message,
      ...(details !== undefined ? { details } : {}),
    },
    { status, headers }
  );
}

export function fromError(error: unknown) {
  if (error instanceof ZodError) {
    return fail("Validation failed", 422, "VALIDATION_ERROR", {
      issues: error.issues,
    });
  }
  if (error instanceof AuthError) {
    return fail(error.message, 401, "UNAUTHORIZED");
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

export function apiFromError(
  error: unknown,
  fallbackStatus = 500,
  fallbackCode = "INTERNAL_ERROR"
) {
  if (error instanceof ZodError) {
    return apiValidationError(error);
  }
  if (error instanceof AuthError) {
    return fail(error.message, 401, "UNAUTHORIZED");
  }
  if (error instanceof Error) {
    return apiError(error.message, fallbackStatus, fallbackCode);
  }
  return fail("Unexpected server error", 500, "INTERNAL_ERROR");
}

// ── Request context extraction ────────────────────────────────

interface RequestContext {
  tenantId: string;
  userId: string;
  userName: string;
  userEmail: string;
}

export class AuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthError";
  }
}

export function getRequestContext(req: NextRequest): RequestContext {
  const token = req.cookies.get("token")?.value;

  if (process.env.JWT_SECRET) {
    if (!token) {
      throw new AuthError("Unauthorized: missing session token");
    }

    try {
      const payload = jwt.verify(token, process.env.JWT_SECRET) as {
        userId: string;
        email: string;
        tenantId: string;
      };

      return {
        userId: payload.userId,
        userName: payload.email,
        userEmail: payload.email,
        tenantId: payload.tenantId,
      };
    } catch {
      throw new AuthError("Unauthorized: invalid or expired session token");
    }
  }

  const devUserId = process.env.DEV_USER_ID?.trim();
  const devUserName = process.env.DEV_USER_NAME?.trim();
  const devUserEmail = process.env.DEV_USER_EMAIL?.trim();
  const devTenantId = process.env.DEV_TENANT_ID?.trim();

  if (!devUserId || !devUserName || !devUserEmail || !devTenantId) {
    throw new AuthError(
      "Unauthorized: missing local auth env (DEV_USER_ID, DEV_USER_NAME, DEV_USER_EMAIL, DEV_TENANT_ID)"
    );
  }

  return {
    userId: devUserId,
    userName: devUserName,
    userEmail: devUserEmail,
    tenantId: devTenantId,
  };
}
