import "./env.js";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { dirname } from "node:path";
import { apiRoutes } from "./routes.js";
import { isConfigured, loadConfig } from "./llm/client.js";
import { isRwkvConfigured, loadRwkvConfig } from "./llm/rwkv.js";
import { BASE_PATH } from "./base-path.js";
import { RUNS_DIR } from "./storage/run-store.js";

function stripBase(path: string): string {
  return BASE_PATH && path.startsWith(BASE_PATH) ? path.slice(BASE_PATH.length) || "/" : path;
}

const sub = new Hono();

sub.route("/api", apiRoutes);
sub.use(
  "/runs/*",
  serveStatic({
    root: dirname(RUNS_DIR),
    rewriteRequestPath: (path) => stripBase(path),
  }),
);
sub.get("/", (c) => c.redirect("/rwkv?mode=ppt"));

const app = new Hono();
app.route(BASE_PATH || "/", sub);
if (BASE_PATH) {
  app.get(`${BASE_PATH}/`, (c) => c.redirect("/rwkv?mode=ppt"));
  app.get("/", (c) => c.redirect(`${BASE_PATH}/`));
}

const port = Number(process.env.SLIDEPILOT_PORT) || Number(process.env.PORT) || 4321;

serve({ fetch: app.fetch, port }, () => {
  console.log(`SlidePilot running at http://127.0.0.1:${port}${BASE_PATH}/`);
  if (isConfigured()) {
    const cfg = loadConfig();
    console.log(`Main agent (DeepSeek): ${cfg.model} @ ${cfg.baseURL}`);
  } else {
    console.log("Main agent (DeepSeek): not configured (using mock data). Set DEEPSEEK_API_KEY in .env.local.");
  }
  if (isRwkvConfigured()) {
    const rwkv = loadRwkvConfig();
    console.log(
      `Worker (RWKV): ${rwkv.model} @ ${rwkv.baseURL} · batch=${rwkv.batchSize} concurrency=${rwkv.batchConcurrency}`,
    );
  } else {
    console.log("Worker (RWKV): not configured, page generation falls back to the DeepSeek main agent.");
  }
});

export default app;
