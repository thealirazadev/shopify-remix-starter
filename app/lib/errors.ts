// Shared JSON error shape used by every loader/action error response.
// See docs/api-contracts.md for the contract this implements.
import { randomUUID } from "node:crypto";

export type ErrorCode =
  "UNAUTHENTICATED" | "INVALID_INPUT" | "NOT_FOUND" | "UPSTREAM_ERROR" | "INTERNAL";

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    requestId: string;
  };
}

// Request ids join a user-facing error to its server log line, so two
// requests must never share one. Math.random gave 8 base-36 characters from a
// non-cryptographic generator (about 2.8e12 values, and fewer in practice, as
// a short float can stringify to fewer digits). randomUUID draws 122 bits from
// the CSPRNG, so collisions are not a practical concern and the id reveals
// nothing about generator state.
export function newRequestId(): string {
  return `req_${randomUUID()}`;
}

export function apiError(code: ErrorCode, message: string, requestId: string): ApiErrorBody {
  return { error: { code, message, requestId } };
}
