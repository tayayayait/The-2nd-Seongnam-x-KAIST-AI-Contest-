export type AppErrorOptions = {
  mechanism?: "manual" | "onerror" | "unhandledrejection" | "react_error_boundary";
  handled?: boolean;
  severity?: "error" | "warning" | "info";
};

export function reportAppError(error: unknown, context: Record<string, unknown> = {}) {
  if (typeof window === "undefined") return;

  const message =
    error instanceof Response
      ? `Response ${error.status}${error.url ? ` at ${error.url}` : ""}`
      : error instanceof Error
        ? error.message
        : String(error);
  const stack = error instanceof Error ? error.stack : undefined;

  if (process.env["NODE_ENV"] === "development") {
    console.error("[SafeWalk Error Reporter]", {
      message,
      stack,
      route: window.location.pathname,
      ...context,
    });
  }
}

/** 하위 호환용 alias */
export const reportLovableError = reportAppError;
