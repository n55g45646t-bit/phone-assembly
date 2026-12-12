/**
 * Phone Assembly — NVIDIA NIM proxy (Cloudflare Worker)
 * ----------------------------------------------------
 * Why this exists: NVIDIA's API sends no CORS header, so a browser page (the game
 * preview) cannot call it directly — the fetch dies before it starts. This Worker
 * sits in the middle, forwards the request, and adds the header the browser needs.
 *
 * No key is stored here. The game sends the player's own key in the
 * "Authorization: Bearer <key>" header; this file only passes it on to NVIDIA.
 *
 * Which site may use it
 * --------------------
 * A page never tells the Worker who it is beyond the "Origin" header the browser
 * adds itself. ALLOWED_ORIGINS below is that check, and it is locked to this game:
 * the Run preview and the published address, nothing else. Open the game from any
 * other address and its AI calls are refused (403). A non-browser client can still
 * fake Origin, so this stops other web pages from using your Worker, not a
 * determined script. Back to ["*"] to allow every site again.
 *
 * Deploy (phone is fine):
 *   1. dash.cloudflare.com → Workers & Pages → Create → Worker
 *   2. Name it (e.g. phone-assembly) → Deploy
 *   3. Edit code → select everything → paste this whole file → Deploy
 *   4. Copy the address it gives you: https://phone-assembly.<you>.workers.dev
 *   5. In the game: AI settings → Worker URL → paste it → Save & test
 */

const NVIDIA = "https://integrate.api.nvidia.com/v1";

/* Exact origins, no trailing slash. Add "https://…" lines here if the game ever
   moves, or "null" if it is opened from a file / a sandboxed frame. */
const ALLOWED_ORIGINS = [
  "https://phone-assembly-hpwq--preview.freemilk.app",
  "https://phone-assembly-hpwq.freemilk.app"
];
const ALLOW_ALL = ALLOWED_ORIGINS.indexOf("*") >= 0;

const BASE_CORS = {
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Authorization,Content-Type,Accept,X-NVIDIA-Key",
  "Access-Control-Max-Age": "86400"
};

function corsFor(request) {
  const origin = request.headers.get("Origin") || "";
  const allowed = ALLOW_ALL || ALLOWED_ORIGINS.indexOf(origin) >= 0;
  const headers = Object.assign({}, BASE_CORS, {
    "Access-Control-Allow-Origin": ALLOW_ALL ? "*" : (allowed ? origin : "https://blocked.invalid"),
    "Vary": "Origin"
  });
  return { allowed: allowed, headers: headers };
}

function json(obj, status, cors) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({}, cors, { "Content-Type": "application/json", "Cache-Control": "no-store" })
  });
}

export default {
  async fetch(request) {
    const cors = corsFor(request);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: cors.allowed ? 204 : 403, headers: cors.headers });
    }
    if (!cors.allowed) {
      return json({
        error: { message: "This site is not allowed to use this Worker. Add its address to ALLOWED_ORIGINS in worker.js." }
      }, 403, cors.headers);
    }

    const path = new URL(request.url).pathname.replace(/^\/+/, "");

    let target;
    if (path === "" || path === "chat/completions") target = NVIDIA + "/chat/completions";
    else if (path === "models") target = NVIDIA + "/models";
    else return json({ error: "Unknown path /" + path, hint: "POST /chat/completions" }, 404, cors.headers);

    const key =
      (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim() ||
      (request.headers.get("X-NVIDIA-Key") || "").trim();

    if (!key) {
      return json({ error: { message: "No key received. The game must send Authorization: Bearer <NVIDIA_API_KEY>." } }, 401, cors.headers);
    }

    const init = {
      method: request.method,
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
        Accept: "application/json"
      }
    };
    if (request.method === "POST") init.body = await request.text();

    let res;
    try {
      res = await fetch(target, init);
    } catch (err) {
      return json({ error: { message: "This Worker could not reach NVIDIA: " + String(err) } }, 502, cors.headers);
    }

    const body = await res.text();
    return new Response(body, {
      status: res.status,
      headers: Object.assign({}, cors.headers, { "Content-Type": "application/json", "Cache-Control": "no-store" })
    });
  }
};
