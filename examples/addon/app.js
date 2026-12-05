/**
 * trzsz: https://github.com/trzsz/trzsz.js
 * Copyright(c) 2022-2026 Lonny Wong <lonnywong@qq.com>
 * @license MIT
 */

const os = require("os");
const pty = require("node-pty");
const express = require("express");

const app = express();
require("express-ws")(app);

app.use(express.json());
app.use(express.static("."));

let shellID = 0;
const shellArr = [];

app.post("/shell/create", (_req, res) => {
  const id = shellID + 1;
  console.log(`create shell: id=${id}`);

  const cmd = os.platform() === "win32" ? "powershell.exe" : "bash";
  let shell;

  try {
    shell = pty.spawn(cmd, [], { name: "xterm-color", encoding: null });
  } catch (err) {
    console.error(`failed to spawn shell: id=${id}, command=${cmd}`, err);
    return res.status(500).json({ error: "Failed to start shell" });
  }

  shellID = id;
  shellArr[id] = shell;

  shell.onExit(({ exitCode, signal }) => {
    console.log(`shell exited: id=${id}, exitCode=${exitCode}, signal=${signal}`);
    delete shellArr[id];
  });

  res.json({ id: id, is_win: os.platform() === "win32" });
});

app.post("/shell/resize/:id", (req, res) => {
  const id = Number(req.params.id);
  const { cols, rows } = req.body;
  console.log(`resize shell: id=${id}, cols=${cols}, rows=${rows}`);

  const shell = shellArr[id];
  if (!shell) {
    return res.status(404).json({ error: "Shell not found" });
  }

  shell.resize(cols, rows);

  res.json({ id: id, cols: cols, rows: rows });
});

app.ws("/shell/ws/:id", function (ws, req) {
  const id = Number(req.params.id);

  ws.on("error", (err) => {
    console.error(`websocket error: id=${id}`, err);
  });

  const shell = shellArr[id];
  if (!shell) {
    ws.close(1008, "Shell not found");
    return;
  }

  let shellExited = false;

  shell.on("data", (data) => {
    if (ws.readyState === 1) {
      ws.send(data);
    }
  });

  shell.onExit(() => {
    shellExited = true;
    if (ws.readyState === 1) {
      ws.close();
    }
  });

  ws.on("message", (message) => {
    if (!shellExited) {
      shell.write(message);
    }
  });

  ws.on("close", () => {
    console.log(`close shell: id=${id}`);
    if (!shellExited) {
      shell.destroy();
    }
  });
});

const port = process.env.PORT || 8081;
app.listen(port, "127.0.0.1", function () {
  console.log(`Started at http://localhost:${port}`);
});
