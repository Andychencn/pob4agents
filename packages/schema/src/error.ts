import { z } from "zod";

export const ERROR_CODES = [
  "POE2-INVALID-ARGS",
  "POE2-ASSET-NOT-FOUND",
  "POE2-ENGINE-NOT-FOUND",
  "POE2-LUA-LOAD-ERROR",
  "POE2-LUA-RUNTIME-ERROR",
  "POE2-DAEMON-ERROR",
  "POE2-WORKER-ERROR",
  "POE2-BRIDGE-ERROR",
  "POE2-IMPORT-ERROR",
  "POE2-UPDATE-ERROR",
  "POE2-NOT-IMPLEMENTED",
  "POE2-INTERNAL-ERROR",
] as const;

export const ErrorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ERROR_CATEGORIES = [
  "InvalidArgs",
  "AssetMissing",
  "EngineUnavailable",
  "LuaError",
  "DaemonError",
  "BridgeError",
  "ImportError",
  "UpdateError",
  "NotImplemented",
  "InternalError",
] as const;

export const ErrorCategorySchema = z.enum(ERROR_CATEGORIES);
export type ErrorCategory = z.infer<typeof ErrorCategorySchema>;

export const ErrorDetailSchema = z.object({
  code: ErrorCodeSchema,
  category: ErrorCategorySchema,
  message: z.string().min(1),
  exitCode: z.number().int().min(1).max(255),
  hint: z.string().min(1).optional(),
  details: z.record(z.string(), z.unknown()).optional(),
});

export type ErrorDetail = z.infer<typeof ErrorDetailSchema>;
