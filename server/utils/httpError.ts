import type { Response } from "express";

export class HttpError extends Error {
  status: number;

  constructor(
    status: number,
    message: string,
    public readonly code?: string
  ) {
    super(message);

    this.name = "HttpError";
    this.status = status;
  }
}

export function sendError(
  res: Response,
  err: any,
  fallbackMessage: string
) {
  const status = Number(
    err?.status ?? err?.statusCode
  );

  const isExpectedClientError =
    Number.isInteger(status) &&
    status >= 400 &&
    status < 500;

  if (isExpectedClientError) {
    return res.status(status).json({
      message:
        typeof err?.message === "string" &&
        err.message
          ? err.message
          : fallbackMessage,

      ...(typeof err?.code === "string"
        ? { code: err.code }
        : {}),
    });
  }

  console.error(fallbackMessage, err);

  return res.status(500).json({
    message: fallbackMessage,
  });
}