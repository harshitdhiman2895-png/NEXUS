"use strict";
const http = require("node:http");
const crypto = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs");

function credentials() {
  const file = path.join(process.env.LOCALAPPDATA, "NEXUS", "credentials", "google-desktop.json");
  const client = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")).installed;
  if (client?.project_id !== "nexux-93741" ||
      !/^994390414132-[\w-]+\.apps\.googleusercontent\.com$/.test(client.client_id)) {
    throw Error("Wrong desktop client");
  }
  return client;
}

async function authorize(openBrowser, client = credentials(), timeout = 180000, remember = false) {
  const verifier = crypto.randomBytes(48).toString("base64url");
  const state = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  let redirect, timer, used = false;
  const server = http.createServer();
  try {
    const code = await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(Error("Sign-in timed out")), timeout);
      server.on("error", reject);
      server.on("request", (req, res) => {
        const reply = (status, text) => {
          res.writeHead(status, {"Content-Type":"text/plain; charset=utf-8",
            "Cache-Control":"no-store","Referrer-Policy":"no-referrer","Connection":"close"});
          res.end(text);
        };
        if (used || req.method !== "GET" || req.headers.host !== new URL(redirect).host ||
            !req.url.startsWith("/?")) return reply(404, "Invalid callback");
        const query = new URLSearchParams(req.url.slice(2));
        if (query.get("state") !== state) return reply(403, "Invalid state");
        used = true;
        if (query.has("error") || !query.get("code")) {
          reply(400, "Sign-in cancelled. Return to NEXUS.");
          return reject(Error("Google denied or cancelled sign-in"));
        }
        reply(200, "Google returned to NEXUS. Close this tab and check the NEXUS test result.");
        resolve(query.get("code"));
      });
      server.listen(0, "127.0.0.1", () => {
        redirect = "http://127.0.0.1:" + server.address().port + "/";
        const params = new URLSearchParams({
          client_id:client.client_id, redirect_uri:redirect, response_type:"code",
          scope:"openid email profile", state, code_challenge:challenge,
          code_challenge_method:"S256", prompt:remember ? "select_account consent" : "select_account", access_type:remember ? "offline" : "online"
        });
        Promise.resolve().then(() => openBrowser("https://accounts.google.com/o/oauth2/v2/auth?" + params)).catch(reject);
      });
    });
    clearTimeout(timer);
    server.close();
    const fields = {client_id:client.client_id, code, code_verifier:verifier,
      redirect_uri:redirect, grant_type:"authorization_code"};
    if (client.client_secret) fields.client_secret = client.client_secret;
    const result = await fetch("https://oauth2.googleapis.com/token", {
      method:"POST", redirect:"error", body:new URLSearchParams(fields),
      signal:AbortSignal.timeout(30000)
    });
    if (!result.ok) throw Error("Google exchange HTTP " + result.status);
    const data = await result.json();
    if (!data.id_token) throw Error("Missing Google ID token");
    return data;
  } finally {
    clearTimeout(timer);
    if (server.listening) server.close();
    server.closeAllConnections();
  }
}
module.exports = {authorize,credentials};
