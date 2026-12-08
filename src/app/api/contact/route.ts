import { createClient } from "next-sanity";
import { NextResponse } from "next/server";
import { projectId, dataset, apiVersion } from "@/sanity/env";

const writeClient = createClient({
  projectId: projectId || "not-configured",
  dataset,
  apiVersion,
  useCdn: false,
  token: process.env.SANITY_WRITE_TOKEN,
});

/** Maximum length for each field. Anything longer is rejected. */
const LIMITS = {
  name: 120,
  email: 254,
  phone: 40,
  company: 160,
  service: 120,
  message: 5000,
} as const;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Basic rate limit: at most RATE_LIMIT submissions per IP per RATE_WINDOW_MS.
 * This is kept in memory, so it resets on each deploy and is per server instance.
 * For stronger protection on a busy site, use Vercel's firewall, Upstash Ratelimit, or Cloudflare Turnstile.
 */
const RATE_LIMIT = 5;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const recentSubmissions = new Map<string, number[]>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const timestamps = (recentSubmissions.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (timestamps.length >= RATE_LIMIT) {
    recentSubmissions.set(ip, timestamps);
    return true;
  }
  timestamps.push(now);
  recentSubmissions.set(ip, timestamps);
  // Keep the map from growing without bound.
  if (recentSubmissions.size > 10_000) recentSubmissions.clear();
  return false;
}

function clientIp(request: Request): string {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown"
  );
}

/** Returns the trimmed string, "" for a missing value, or null if the value is not a string or too long. */
function field(value: unknown, max: number): string | null {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > max ? null : trimmed;
}

export async function POST(request: Request) {
  try {
    if (!projectId || !process.env.SANITY_WRITE_TOKEN) {
      return NextResponse.json(
        { error: "Contact form is not configured yet. Run `npm run setup` to connect Sanity." },
        { status: 503 }
      );
    }

    let body: Record<string, unknown>;
    try {
      const parsed = await request.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
      body = parsed;
    } catch {
      return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    }

    // Honeypot: bots fill in the hidden "website" field. Pretend it worked, but store nothing.
    if (typeof body.website === "string" && body.website.trim() !== "") {
      return NextResponse.json({ success: true });
    }

    if (isRateLimited(clientIp(request))) {
      return NextResponse.json(
        { error: "Too many submissions. Please try again in a few minutes." },
        { status: 429 }
      );
    }

    const name = field(body.name, LIMITS.name);
    const email = field(body.email, LIMITS.email);
    const phone = field(body.phone, LIMITS.phone);
    const company = field(body.company, LIMITS.company);
    const service = field(body.service, LIMITS.service);
    const message = field(body.message, LIMITS.message);

    if ([name, email, phone, company, service, message].some((v) => v === null)) {
      return NextResponse.json(
        { error: "One or more fields are too long or invalid." },
        { status: 400 }
      );
    }

    if (!name || !email || !message) {
      return NextResponse.json(
        { error: "Name, email, and message are required." },
        { status: 400 }
      );
    }

    if (!EMAIL_PATTERN.test(email)) {
      return NextResponse.json({ error: "Please enter a valid email address." }, { status: 400 });
    }

    await writeClient.create({
      _type: "contactSubmission",
      name,
      email,
      phone,
      company,
      service,
      message,
      submittedAt: new Date().toISOString(),
      status: "new",
    });

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json(
      { error: "Something went wrong. Please try again." },
      { status: 500 }
    );
  }
}
