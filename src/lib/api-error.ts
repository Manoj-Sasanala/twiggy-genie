import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { TwiggyError } from "@/lib/types";

export function handleApiError(err: unknown): NextResponse {
  if (err instanceof TwiggyError) {
    return NextResponse.json(
      { error: err.toJSON() },
      { status: err.status },
    );
  }

  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid request payload.",
          meta: { issues: err.issues },
        },
      },
      { status: 400 },
    );
  }

  if (err instanceof SyntaxError && err.message.includes("JSON")) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "Malformed JSON body.",
        },
      },
      { status: 400 },
    );
  }

  console.error("Unhandled API error:", err);
  return NextResponse.json(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "Internal server error.",
      },
    },
    { status: 500 },
  );
}
