const ALLOWED_ORIGIN = "https://mohamed20034.github.io";
const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 12;
const requestWindows = new Map();

function send(res, status, body) {
  res.status(status).json(body);
}

export default async function handler(req, res) {
  const origin = req.headers.origin || "";
  if (origin === ALLOWED_ORIGIN) {
    res.setHeader("Access-Control-Allow-Origin", ALLOWED_ORIGIN);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.setHeader("Access-Control-Max-Age", "600");
  }

  if (req.method === "OPTIONS") {
    if (origin !== ALLOWED_ORIGIN) return send(res, 403, { error: "Origin not allowed" });
    return res.status(204).end();
  }
  if (req.method !== "POST") return send(res, 405, { error: "Method not allowed" });
  if (origin !== ALLOWED_ORIGIN) return send(res, 403, { error: "Origin not allowed" });

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;
  const turnixToken = process.env.TURNIX_API_TOKEN;
  if (!supabaseUrl || !supabaseAnonKey || !turnixToken) {
    return send(res, 500, { error: "Voice relay service is not configured" });
  }

  const auth = req.headers.authorization || "";
  if (!auth.startsWith("Bearer ")) return send(res, 401, { error: "Authentication required" });

  try {
    const userResponse = await fetch(`${supabaseUrl.replace(/\/$/, "")}/auth/v1/user`, {
      headers: { apikey: supabaseAnonKey, Authorization: auth },
    });
    if (!userResponse.ok) return send(res, 401, { error: "Invalid chat session" });
    const user = await userResponse.json();
    if (!user?.id) return send(res, 401, { error: "Invalid chat session" });

    const now = Date.now();
    const previous = requestWindows.get(user.id);
    if (previous && now - previous.start < WINDOW_MS && previous.count >= MAX_REQUESTS_PER_WINDOW) {
      return send(res, 429, { error: "Too many voice connection requests. Try again shortly." });
    }
    if (!previous || now - previous.start >= WINDOW_MS) requestWindows.set(user.id, { start: now, count: 1 });
    else requestWindows.set(user.id, { start: previous.start, count: previous.count + 1 });

    const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    const turnixResponse = await fetch("https://turnix.io/api/v1/credentials/ice", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${turnixToken}`,
        "Content-Type": "application/json",
        ...(forwarded ? { "X-TURN-CLIENT-IP": forwarded } : {}),
      },
      body: JSON.stringify({ ttl: 3600, room: "openchat-voice", initiator_client: user.id }),
    });
    const data = await turnixResponse.json().catch(() => ({}));
    if (!turnixResponse.ok) {
      console.error("Turnix credential request failed:", turnixResponse.status, data?.code || data?.error || "unknown");
      return send(res, 502, { error: "Could not obtain voice relay credentials" });
    }
    return send(res, 200, { iceServers: data.iceServers, expiresAt: data.expiresAt });
  } catch (error) {
    console.error("Voice credentials endpoint failed:", error?.message || "unknown");
    return send(res, 502, { error: "Voice relay service temporarily unavailable" });
  }
}
