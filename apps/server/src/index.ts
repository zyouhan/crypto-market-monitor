import "./env";

import express from "express";
import compression from "compression";
import cookieParser from "cookie-parser";

import { requireAuth } from "./api/auth";
import {
  apiOriginGuard,
  errorHandler,
  notFoundHandler,
  success
} from "./api/middleware";
import { authRouter } from "./api/routes/auth";
import { conditionsRouter } from "./api/routes/conditions";
import { casesRouter } from "./api/routes/cases";
import { monitorsRouter } from "./api/routes/monitors";
import { notesRouter } from "./api/routes/notes";
import { selfChecksRouter } from "./api/routes/self-checks";
import { tradesRouter } from "./api/routes/trades";
import { settingsRouter } from "./api/routes/settings";
import { signalsRouter } from "./api/routes/signals";
import { db, resolvedDatabasePath } from "./db";
import {
  getWorkerHealth,
  startWorker,
  stopWorker
} from "./engine/worker";

const app = express();

const PORT = Number(process.env.PORT) || 4000;
const HOST = process.env.HOST || "0.0.0.0";

app.disable("x-powered-by");

// Caddy 从 127.0.0.1 反代，信任 loopback 传来的 X-Forwarded-For，登录限流才能拿到真实客户端 IP。
app.set("trust proxy", "loopback");

app.use(compression());
app.use(cookieParser());

app.use("/api", apiOriginGuard);

/**
 * 健康检查
 */
app.get("/api/health", (_req, res) => {
  res.json(
    success({
      status: "ok",
      timestamp: Date.now(),
      worker: getWorkerHealth()
    })
  );
});

/**
 * 登录 / 退出 / 登录状态。
 * 登录接口只需要小体积 JSON，单独限制，避免大请求体打到这里。
 */
app.use("/api/auth", express.json({ limit: "1mb" }), authRouter);

/**
 * 以下接口全部需要登录。
 * 先鉴权再解析请求体：未登录的大体积上传不会进入 JSON 解析。
 */
app.use("/api", requireAuth);

/**
 * 案例图片上传单独放宽到 150MB（100MB 二进制转 base64 约 133MB）。
 * 其余接口保持 8MB 上限。
 */
app.use(
  "/api/cases/:id/images",
  express.json({ limit: "150mb" })
);
app.use("/api", express.json({ limit: "8mb" }));

app.use("/api/monitors", monitorsRouter);
app.use("/api/conditions", conditionsRouter);
app.use("/api/signals", signalsRouter);
app.use("/api/notes", notesRouter);
app.use("/api/cases", casesRouter);
app.use("/api/self-checks", selfChecksRouter);
app.use("/api/trades", tradesRouter);
app.use("/api/settings", settingsRouter);

app.use("/api", notFoundHandler);

app.use(errorHandler);

const server = app.listen(PORT, HOST, () => {
  console.log(
    `[Server] API 服务已启动: http://${HOST}:${PORT}`
  );

  console.log(`[Server] 数据库: ${resolvedDatabasePath}`);

  startWorker();
});

let shuttingDown = false;

function shutdown(signal: string): void {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;

  console.log(`[Server] 收到 ${signal}，准备关闭`);

  stopWorker();

  server.close(() => {
    db.close();

    console.log("[Server] 服务已关闭");

    process.exit(0);
  });

  setTimeout(() => {
    console.error("[Server] 关闭超时，强制退出");
    process.exit(1);
  }, 10000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
