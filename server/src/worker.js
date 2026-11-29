// Cloudflare entry point. One Worker serves the React build (static assets) and the Express API.
// The API runs inside a Durable Object so the MongoDB connection can stay open between requests.
import { DurableObject } from "cloudflare:workers";
import { httpServerHandler } from "cloudflare:node";
import { createApp } from "./app.js";
import { setStorage, r2Driver } from "./lib/storage.js";
import { setRateStore, kvStore } from "./middleware/rateLimit.js";

const PORT = 8080;
let handler; // created once per process, never twice

// Used until an R2 bucket is bound: reads return nothing, uploads fail with a clear message.
const noStorage = {
  async put() { throw new Error("File uploads are not enabled yet."); },
  async get() { return null; },
  async delete() {},
};

function start(env) {
  if (handler) return handler;
  // Secrets and vars become process.env (MONGODB_URI, IP_HASH_SECRET, CLIENT_ORIGIN, ...).
  for (const [k, v] of Object.entries(env)) if (typeof v === "string") process.env[k] = v;
  setStorage(env.MEDIA ? r2Driver(env.MEDIA) : noStorage);
  if (env.RATE_LIMIT) setRateStore(kvStore(env.RATE_LIMIT));
  createApp().listen(PORT);
  handler = httpServerHandler({ port: PORT });
  return handler;
}

export class ApiDO extends DurableObject {
  fetch(request) {
    return start(this.env).fetch(request, this.env, this.ctx);
  }
}

const API_PATHS = [/^\/api\//, /^\/media\//, /^\/sitemap\.xml$/, /^\/robots\.txt$/];

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (API_PATHS.some((re) => re.test(pathname))) {
      return env.API_DO.get(env.API_DO.idFromName("api")).fetch(request);
    }
    return env.ASSETS.fetch(request);
  },
};