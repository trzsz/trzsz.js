/**
 * trzsz: https://github.com/trzsz/trzsz.js
 * Copyright(c) 2022-2026 Lonny Wong <lonnywong@qq.com>
 * @license MIT
 */

const os = require("os");
const pty = require("node-pty");
const express = require("express");
const base64js = require("base64-js");

const app = express();
require("express-ws")(app);

app.use(express.static("."));

app.get("/is_win", function (_req, res) {
  res.send(os.platform() === "win32");
});

app.ws("/ws/shell", function (ws, req) {
  console.log("create shell");

  ws.on("error", (err) => {
    console.error("websocket error:", err);
  });

  const cmd = os.platform() === "win32" ? "powershell.exe" : "bash";
  let shell;

  try {
    shell = pty.spawn(cmd, [], {
      name: "xterm-color",
      cols: Number(req.query.cols),
      rows: Number(req.query.rows),
      encoding: null,
    });
  } catch (err) {
    console.error(`failed to spawn shell [${cmd}]:`, err);
    ws.close(1011, "Failed to start shell");
    return;
  }

  let shellExited = false;

  shell.on("data", (data) => {
    if (ws.readyState === 1) {
      ws.send(data);
    }
  });

  shell.onExit(({ exitCode, signal }) => {
    shellExited = true;
    console.log(`shell exited: exitCode=${exitCode}, signal=${signal}`);
    if (ws.readyState === 1) {
      ws.close();
    }
  });

  ws.on("message", (message) => {
    if (shellExited) {
      return;
    }
    const data = JSON.parse(message.toString());
    if (data.input) {
      shell.write(data.input);
    } else if (data.binary) {
      shell.write(base64js.toByteArray(data.binary));
    } else if (data.cols && data.rows) {
      console.log(`resize shell: cols=${data.cols}, rows=${data.rows}`);
      shell.resize(data.cols, data.rows);
    }
  });

  ws.on("close", () => {
    if (!shellExited) {
      shell.destroy();
    }
  });
});

const port = process.env.PORT || 8082;
app.listen(port, "127.0.0.1", function () {
  console.log(`Started at http://localhost:${port}`);
});
