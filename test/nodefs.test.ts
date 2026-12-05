/**
 * trzsz: https://github.com/trzsz/trzsz.js
 * Copyright(c) 2022-2026 Lonny Wong <lonnywong@qq.com>
 * @license MIT
 */

const os = require("os");
const fs = require("fs");
const path = require("path");
import { strToUint8, TrzszFileReader } from "../src/comm";
import {
  checkPathWritable,
  checkPathsReadable,
  openSaveFile,
  ensureDestinationPath,
  isPathWithinDir,
} from "../src/nodefs";

let tmpDir: string;
let tmpFile: string;
let linkPath: string;
let notExistFile: string;

beforeEach(() => {
  jest.resetModules();
});

beforeAll(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nodefs-test-"));
  tmpFile = path.join(tmpDir, "test.txt");
  fs.closeSync(fs.openSync(tmpFile, "w"));
  linkPath = path.join(tmpDir, "link.txt");
  fs.linkSync(tmpFile, linkPath);
  notExistFile = path.join(tmpDir, "not_exist.txt");
});

afterAll(() => {
  try {
    fs.rmSync(tmpDir, { recursive: true });
  } catch (err) {
    if (process.platform === "win32") {
      require("child_process").spawn("cmd", ["/c", "rmdir", "/s", "/q", tmpDir]);
    } else {
      require("child_process").spawn("rm", ["-rf", tmpDir]);
    }
  }
});

test("require fs and path", () => {
  jest.doMock("fs", () => {
    throw new Error("no require in browser");
  });
  jest.doMock("path", () => {
    throw new Error("no require in browser");
  });
  require("../src/nodefs");
});

test("check paths readable", async () => {
  expect(await checkPathsReadable(undefined)).toBe(undefined);
  expect(await checkPathsReadable([])).toBe(undefined);

  fs.chmodSync(tmpFile, 0o444);
  expect(((await checkPathsReadable([tmpFile])) as TrzszFileReader[]).length).toBe(1);
  expect(((await checkPathsReadable([linkPath])) as TrzszFileReader[]).length).toBe(1);

  await expect(checkPathsReadable([notExistFile])).rejects.toThrow("No such file");
  await expect(checkPathsReadable([tmpFile, notExistFile])).rejects.toThrow("No such file");

  await expect(checkPathsReadable([tmpDir])).rejects.toThrow("Is a directory");
  await expect(checkPathsReadable([tmpFile, tmpDir])).rejects.toThrow("Is a directory");

  if (process.platform !== "win32" && require("os").userInfo().uid != 0) {
    await expect(checkPathsReadable(["/dev/stdin"])).rejects.toThrow("Not a regular file");
    await expect(checkPathsReadable([tmpFile, "/dev/stdin"])).rejects.toThrow("Not a regular file");

    fs.chmodSync(tmpFile, 0o222);
    await expect(checkPathsReadable([tmpFile])).rejects.toThrow("No permission to read");
    fs.chmodSync(tmpFile, 0o444);
  }
});

test("check path writable", async () => {
  expect(await checkPathWritable(undefined as any)).toBe(false);
  expect(await checkPathWritable(null as any)).toBe(false);

  const originalMode = fs.statSync(tmpDir).mode & 0o777;
  try {
    fs.chmodSync(tmpDir, 0o777);
    expect(await checkPathWritable(tmpDir)).toBe(true);

    await expect(checkPathWritable(notExistFile)).rejects.toThrow("No such directory");
    await expect(checkPathWritable(tmpFile)).rejects.toThrow("Not a directory");

    if (process.platform !== "win32" && require("os").userInfo().uid != 0) {
      fs.chmodSync(tmpDir, 0o444);
      await expect(checkPathWritable(tmpDir)).rejects.toThrow("No permission to write");
    }
  } finally {
    fs.chmodSync(tmpDir, originalMode);
  }
});

test("open send files success", async () => {
  const testPath = path.join(tmpDir, "send.txt");
  const fd = fs.openSync(testPath, "w");
  fs.writeSync(fd, "test file content");
  fs.closeSync(fd);

  const tfr = ((await checkPathsReadable([testPath])) as TrzszFileReader[])[0];

  expect(tfr.getPathId()).toBe(0);
  expect(tfr.getRelPath()).toStrictEqual(["send.txt"]);
  expect(tfr.isDir()).toBe(false);
  expect(tfr.getSize()).toBe(17);

  let buf = new ArrayBuffer(4);
  expect(await tfr.readFile(buf)).toStrictEqual(strToUint8("test"));
  buf = new ArrayBuffer(1);
  expect(await tfr.readFile(buf)).toStrictEqual(strToUint8(" "));
  buf = new ArrayBuffer("file content".length);
  expect(await tfr.readFile(buf)).toStrictEqual(strToUint8("file content"));
  expect(await tfr.readFile(buf)).toStrictEqual(strToUint8(""));

  tfr.closeFile();
  await expect(tfr.readFile(buf)).rejects.toThrow("File closed");
});

test("open send files error", async () => {
  await expect(checkPathsReadable([notExistFile])).rejects.toThrow("No such file");
  await expect(checkPathsReadable([tmpFile, notExistFile])).rejects.toThrow("No such file");
});

test("open save file success", async () => {
  const saveParam = { path: tmpDir, maps: new Map<string, string>() };
  let tfr = await openSaveFile(saveParam, "save.txt", false, false);
  expect(tfr.getFileName()).toBe("save.txt");
  expect(tfr.getLocalName()).toBe("save.txt");
  expect(tfr.isDir()).toBe(false);
  tfr.closeFile();

  tfr = await openSaveFile(saveParam, "save.txt", false, false);
  expect(tfr.getFileName()).toBe("save.txt");
  expect(tfr.getLocalName()).toBe("save.txt.0");
  expect(tfr.isDir()).toBe(false);
  tfr.closeFile();

  tfr = await openSaveFile(saveParam, "save.txt", false, true);
  expect(tfr.getFileName()).toBe("save.txt");
  expect(tfr.getLocalName()).toBe("save.txt");
  expect(tfr.isDir()).toBe(false);
  await tfr.writeFile(strToUint8("test "));
  await tfr.writeFile(strToUint8("file content"));
  tfr.closeFile();
  expect(fs.readFileSync(path.join(tmpDir, "save.txt")).toString()).toBe("test file content");

  // getNewName uses lstat so dangling symlinks are treated as occupied names.
  // Pretend every candidate exists to exercise the name-exhaustion path.
  const lstat = fs.lstat;
  const existingStats = fs.lstatSync(tmpDir);
  const mockedLstat = jest.fn((_path: string, callback: Function) => callback(null, existingStats));
  fs.lstat = mockedLstat;
  try {
    await expect(openSaveFile(saveParam, "save.txt", false, false)).rejects.toThrow("Fail to assign new file name");
    // One lookup for the original name and 1000 numbered candidates.
    expect(mockedLstat).toHaveBeenCalledTimes(1001);
  } finally {
    fs.lstat = lstat;
  }
});

test("open save file error", async () => {
  const saveParam = { path: tmpDir, maps: new Map<string, string>() };
  if (process.platform !== "win32" && require("os").userInfo().uid != 0) {
    const originalMode = fs.statSync(tmpDir).mode & 0o777;
    try {
      fs.chmodSync(tmpDir, 0o444);
      await expect(openSaveFile(saveParam, "error.txt", false, false)).rejects.toThrow("No permission to write");
    } finally {
      // Restore permissions even if the assertion fails, so later tests can create files.
      fs.chmodSync(tmpDir, originalMode);
    }
  }

  fs.mkdirSync(path.join(tmpDir, "isdir"));
  await expect(openSaveFile(saveParam, "isdir", false, true)).rejects.toThrow("Is a directory");

  const open = fs.open;
  fs.open = (_path: string, _flags: string, callback: Function) => callback(new Error("other error"));
  try {
    await expect(openSaveFile(saveParam, "other.txt", false, false)).rejects.toThrow("other error");
  } finally {
    fs.open = open;
  }
});

test("open directory success", async () => {
  const testDir = path.join(tmpDir, "testdir");
  fs.mkdirSync(testDir);
  const testPath = path.join(testDir, "send.txt");
  const fd = fs.openSync(testPath, "w");
  fs.writeSync(fd, "test file content");
  fs.closeSync(fd);

  const fileList = (await checkPathsReadable([testDir], true)) as TrzszFileReader[];
  expect(fileList[0].getPathId()).toBe(0);
  expect(fileList[0].getRelPath()).toStrictEqual(["testdir"]);
  expect(fileList[0].isDir()).toBe(true);
  expect(fileList[0].getSize()).toBe(0);

  expect(fileList[1].getPathId()).toBe(0);
  expect(fileList[1].getRelPath()).toStrictEqual(["testdir", "send.txt"]);
  expect(fileList[1].isDir()).toBe(false);
  expect(fileList[1].getSize()).toBe(17);

  let buf = new ArrayBuffer(4);
  expect(await fileList[1].readFile(buf)).toStrictEqual(strToUint8("test"));
  buf = new ArrayBuffer(1);
  expect(await fileList[1].readFile(buf)).toStrictEqual(strToUint8(" "));
  buf = new ArrayBuffer("file content".length);
  expect(await fileList[1].readFile(buf)).toStrictEqual(strToUint8("file content"));
  expect(await fileList[1].readFile(buf)).toStrictEqual(strToUint8(""));

  fileList[1].closeFile();
  await expect(fileList[1].readFile(buf)).rejects.toThrow("File closed");
});

test("open directory error", async () => {
  const testDir = path.join(tmpDir, "errdir");
  fs.mkdirSync(testDir);
  if (process.platform !== "win32") {
    const linkDir = path.join(testDir, "link");
    fs.symlinkSync(testDir, linkDir);
    await expect(checkPathsReadable([testDir], true)).rejects.toThrow("Duplicate link");
  }
});

test("save directory success", async () => {
  const testDir = path.join(tmpDir, "savedir");
  fs.mkdirSync(testDir);
  const fileName = {
    path_id: 0,
    path_name: ["a"],
    is_dir: true,
  };

  const saveParam = { path: testDir, maps: new Map<string, string>() };
  expect(fs.existsSync(path.join(testDir, "a"))).toBe(false);
  let file = await openSaveFile(saveParam, JSON.stringify(fileName), true, false);
  expect(file.getFileName()).toBe("a");
  expect(file.getLocalName()).toBe("a");
  expect(file.isDir()).toBe(true);
  file.closeFile();
  expect(fs.existsSync(path.join(testDir, "a"))).toBe(true);

  fileName.path_id = 1;
  expect(fs.existsSync(path.join(testDir, "a.0"))).toBe(false);
  file = await openSaveFile(saveParam, JSON.stringify(fileName), true, false);
  expect(file.getFileName()).toBe("a");
  expect(file.getLocalName()).toBe("a.0");
  expect(file.isDir()).toBe(true);
  file.closeFile();
  expect(fs.existsSync(path.join(testDir, "a.0"))).toBe(true);

  fileName.path_id = 2;
  file = await openSaveFile(saveParam, JSON.stringify(fileName), true, true);
  expect(file.getFileName()).toBe("a");
  expect(file.getLocalName()).toBe("a");
  expect(file.isDir()).toBe(true);
  file.closeFile();
  expect(fs.existsSync(path.join(testDir, "a"))).toBe(true);

  fileName.path_id = 0;
  fileName.path_name = ["a", "b"];
  expect(fs.existsSync(path.join(testDir, "a/b"))).toBe(false);
  file = await openSaveFile(saveParam, JSON.stringify(fileName), true, false);
  expect(file.getFileName()).toBe("b");
  expect(file.getLocalName()).toBe("a");
  expect(file.isDir()).toBe(true);
  file.closeFile();
  expect(fs.existsSync(path.join(testDir, "a/b"))).toBe(true);

  fileName.path_id = 0;
  fileName.path_name = ["a", "b", "c"];
  fileName.is_dir = false;
  expect(fs.existsSync(path.join(testDir, "a/b/c"))).toBe(false);
  file = await openSaveFile(saveParam, JSON.stringify(fileName), true, false);
  expect(file.getFileName()).toBe("c");
  expect(file.getLocalName()).toBe("a");
  expect(file.isDir()).toBe(false);
  file.closeFile();
  expect(fs.existsSync(path.join(testDir, "a/b/c"))).toBe(true);
  expect(fs.statSync(path.join(testDir, "a/b/c")).isFile()).toBe(true);
});

test("save directory error", async () => {
  const testDir = path.join(tmpDir, "direrror");
  fs.mkdirSync(testDir);
  const testFile = path.join(testDir, "a");
  fs.closeSync(fs.openSync(testFile, "w"));

  const fileName = {
    path_id: 0,
    path_name: ["a"],
    is_dir: true as boolean | undefined,
  };
  const saveParam = { path: testDir, maps: new Map<string, string>() };
  await expect(openSaveFile(saveParam, JSON.stringify(fileName), true, true)).rejects.toThrow("Not a directory");

  fileName.path_name = [];
  await expect(openSaveFile(saveParam, JSON.stringify(fileName), true, true)).rejects.toThrow("Invalid name");

  delete fileName.is_dir;
  fileName.path_name = ["b"];
  await expect(openSaveFile(saveParam, JSON.stringify(fileName), true, true)).rejects.toThrow("Invalid name");
});

function makeMetadata(pathName: string[], isDir: boolean, pathId: number = 0) {
  return JSON.stringify({ path_id: pathId, path_name: pathName, is_dir: isDir });
}

function removeTree(filePath: string) {
  let stats: any;
  try {
    stats = fs.lstatSync(filePath);
  } catch (err) {
    if (err.code === "ENOENT") {
      return;
    }
    throw err;
  }
  if (stats.isDirectory() && !stats.isSymbolicLink()) {
    for (const name of fs.readdirSync(filePath)) {
      removeTree(path.join(filePath, name));
    }
    fs.rmdirSync(filePath);
  } else {
    fs.unlinkSync(filePath);
  }
}

function createSymlink(target: string, linkPath: string, directory: boolean = false) {
  try {
    const type = process.platform === "win32" ? (directory ? "junction" : "file") : undefined;
    fs.symlinkSync(target, linkPath, type as any);
    return true;
  } catch (err) {
    if (process.platform === "win32" && ["EPERM", "EACCES", "ENOTSUP", "UNKNOWN"].includes(err.code)) {
      return false;
    }
    throw err;
  }
}

async function writeAndClose(file: any, content: string) {
  await file.writeFile(Buffer.from(content, "utf8"));
  await file.closeFile();
}

describe("nodefs.openSaveFile", () => {
  let tempPath: string;
  let savePath: string;

  beforeEach(() => {
    tempPath = fs.mkdtempSync(path.join(os.tmpdir(), "trzsz-nodefs-test-"));
    savePath = path.join(tempPath, "download");
    fs.mkdirSync(savePath);
  });

  afterEach(() => {
    removeTree(tempPath);
  });

  test("fails when no unused local file name is available", async () => {
    const originalLstat = fs.lstat;
    const existingStats = fs.statSync(savePath);

    // getNewName must use lstat so dangling symlinks also count as occupied names.
    // Report every candidate as existing to exercise the exhaustion path.
    (fs as any).lstat = (_filePath: string, callback: Function) => {
      callback(null, existingStats);
    };
    try {
      await expect(openSaveFile({ path: savePath }, "save.txt", false, false)).rejects.toThrow(
        "Fail to assign new file name",
      );
    } finally {
      (fs as any).lstat = originalLstat;
    }
  });

  test("maps lstat permission errors to no permission to write", async () => {
    if (process.platform === "win32" || os.userInfo().uid === 0) {
      return;
    }

    const originalMode = fs.statSync(savePath).mode & 0o777;
    try {
      // Without search permission, lstat of a child fails with EACCES.
      fs.chmodSync(savePath, 0o444);
      await expect(openSaveFile({ path: savePath }, "error.txt", false, true)).rejects.toThrow(
        "No permission to write",
      );
    } finally {
      // Always restore permissions, even when the assertion fails.
      fs.chmodSync(savePath, originalMode);
    }
  });

  test("checks destination paths against the selected top-level directory", () => {
    const rootPath = path.resolve(savePath);
    const localPath = path.join(rootPath, "root");

    expect(isPathWithinDir(localPath, rootPath, false)).toBe(true);
    expect(isPathWithinDir(rootPath, rootPath, false)).toBe(false);
    expect(isPathWithinDir(rootPath, rootPath, true)).toBe(true);
    expect(isPathWithinDir(path.join(localPath, "nested", "file.txt"), localPath, true)).toBe(true);
    expect(isPathWithinDir(path.join(rootPath, "rooted", "file.txt"), localPath, true)).toBe(false);
    expect(isPathWithinDir(path.join(tempPath, "outside.txt"), localPath, true)).toBe(false);

    expect(() => ensureDestinationPath(path.join(localPath, "nested", "file.txt"), rootPath, "root")).not.toThrow();
    expect(() => ensureDestinationPath(path.join(rootPath, "other", "file.txt"), rootPath, "root")).toThrow(
      `Invalid destination path: ${path.join(rootPath, "other", "file.txt")}`,
    );
    expect(() => ensureDestinationPath(path.join(rootPath, "file.txt"), rootPath, "..")).toThrow(
      `Invalid destination path: ${path.join(rootPath, "file.txt")}`,
    );
  });

  test("creates nested directories and a file", async () => {
    const file = await openSaveFile(
      { path: savePath, maps: new Map<number, string>() },
      makeMetadata(["root", "nested", "file.txt"], false),
      true,
      false,
    );

    expect(file.getFileName()).toBe("file.txt");
    expect(file.getLocalName()).toBe("root");
    await writeAndClose(file, "contents");
    expect(fs.readFileSync(path.join(savePath, "root", "nested", "file.txt"), "utf8")).toBe("contents");
  });

  test("allows the selected receive root to be a symlink", async () => {
    const realRoot = path.join(tempPath, "real-root");
    const rootLink = path.join(tempPath, "root-link");
    fs.mkdirSync(realRoot);
    if (!createSymlink(realRoot, rootLink, true)) {
      console.warn("Skipping root symlink test: symlink creation is not permitted");
      return;
    }

    const file = await openSaveFile(
      { path: rootLink, maps: new Map<number, string>() },
      makeMetadata(["root", "nested", "file.txt"], false),
      true,
      false,
    );
    await writeAndClose(file, "contents");

    expect(fs.readFileSync(path.join(realRoot, "root", "nested", "file.txt"), "utf8")).toBe("contents");
  });

  test("replaces a top-level directory symlink without touching its target", async () => {
    const outside = path.join(tempPath, "outside");
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, "keep.txt"), "keep");
    const linkPath = path.join(savePath, "root");
    if (!createSymlink(outside, linkPath, true)) {
      console.warn("Skipping directory symlink test: symlink creation is not permitted");
      return;
    }

    const file = await openSaveFile(
      { path: savePath, maps: new Map<number, string>() },
      makeMetadata(["root", "file.txt"], false),
      true,
      true,
    );
    await writeAndClose(file, "new file");

    expect(fs.lstatSync(linkPath).isSymbolicLink()).toBe(false);
    expect(fs.readFileSync(path.join(linkPath, "file.txt"), "utf8")).toBe("new file");
    expect(fs.readFileSync(path.join(outside, "keep.txt"), "utf8")).toBe("keep");
  });

  test("replaces a nested directory symlink without touching its target", async () => {
    const outside = path.join(tempPath, "outside");
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, "keep.txt"), "keep");
    const rootDir = path.join(savePath, "root");
    fs.mkdirSync(rootDir);
    const linkPath = path.join(rootDir, "nested");
    if (!createSymlink(outside, linkPath, true)) {
      console.warn("Skipping nested directory symlink test: symlink creation is not permitted");
      return;
    }

    const file = await openSaveFile(
      { path: savePath, maps: new Map<number, string>() },
      makeMetadata(["root", "nested", "file.txt"], false),
      true,
      true,
    );
    await writeAndClose(file, "new file");

    expect(fs.lstatSync(linkPath).isSymbolicLink()).toBe(false);
    expect(fs.readFileSync(path.join(linkPath, "file.txt"), "utf8")).toBe("new file");
    expect(fs.readFileSync(path.join(outside, "keep.txt"), "utf8")).toBe("keep");
  });

  test("replaces a final file symlink without touching its target", async () => {
    const outsideFile = path.join(tempPath, "outside.txt");
    fs.writeFileSync(outsideFile, "keep");
    const rootDir = path.join(savePath, "root");
    fs.mkdirSync(rootDir);
    const linkPath = path.join(rootDir, "file.txt");
    if (!createSymlink(outsideFile, linkPath)) {
      console.warn("Skipping file symlink test: symlink creation is not permitted");
      return;
    }

    const file = await openSaveFile(
      { path: savePath, maps: new Map<number, string>() },
      makeMetadata(["root", "file.txt"], false),
      true,
      true,
    );
    await writeAndClose(file, "new file");

    expect(fs.lstatSync(linkPath).isSymbolicLink()).toBe(false);
    expect(fs.readFileSync(linkPath, "utf8")).toBe("new file");
    expect(fs.readFileSync(outsideFile, "utf8")).toBe("keep");
  });

  test("replaces a final directory symlink without touching its target", async () => {
    const outside = path.join(tempPath, "outside");
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, "keep.txt"), "keep");
    const rootDir = path.join(savePath, "root");
    fs.mkdirSync(rootDir);
    const linkPath = path.join(rootDir, "nested");
    if (!createSymlink(outside, linkPath, true)) {
      console.warn("Skipping final directory symlink test: symlink creation is not permitted");
      return;
    }

    const dir = await openSaveFile(
      { path: savePath, maps: new Map<number, string>() },
      makeMetadata(["root", "nested"], true),
      true,
      true,
    );

    expect(dir.isDir()).toBe(true);
    expect(fs.lstatSync(linkPath).isSymbolicLink()).toBe(false);
    expect(fs.statSync(linkPath).isDirectory()).toBe(true);
    expect(fs.readFileSync(path.join(outside, "keep.txt"), "utf8")).toBe("keep");
  });

  test("deletes a dangling symlink during cleanup", async () => {
    const file = await openSaveFile({ path: savePath }, "file.txt", false, true);
    await file.closeFile();

    const filePath = path.join(savePath, "file.txt");
    fs.unlinkSync(filePath);
    const missingTarget = path.join(tempPath, "missing-target.txt");
    if (!createSymlink(missingTarget, filePath)) {
      console.warn("Skipping dangling symlink cleanup test: symlink creation is not permitted");
      return;
    }

    expect(fs.lstatSync(filePath).isSymbolicLink()).toBe(true);
    await expect(file.deleteFile()).resolves.toBe(filePath);
    expect(() => fs.lstatSync(filePath)).toThrow();
    expect(fs.existsSync(missingTarget)).toBe(false);
  });

  test("does not treat a dangling symlink as an unused name", async () => {
    const linkPath = path.join(savePath, "file.txt");
    if (!createSymlink(path.join(tempPath, "missing.txt"), linkPath)) {
      console.warn("Skipping dangling symlink test: symlink creation is not permitted");
      return;
    }

    const file = await openSaveFile({ path: savePath }, "file.txt", false, false);
    expect(file.getLocalName()).toBe("file.txt.0");
    await writeAndClose(file, "new file");

    expect(fs.lstatSync(linkPath).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(path.join(savePath, "file.txt.0"), "utf8")).toBe("new file");
  });

  test("rejects path traversal and invalid metadata before writing", async () => {
    await expect(openSaveFile({ path: savePath }, "../outside.txt", false, true)).rejects.toThrow();
    await expect(
      openSaveFile(
        { path: savePath, maps: new Map<number, string>() },
        makeMetadata(["root", "..", "outside.txt"], false),
        true,
        true,
      ),
    ).rejects.toThrow();
    expect(fs.existsSync(path.join(tempPath, "outside.txt"))).toBe(false);
  });

  test("rejects a regular file where an intermediate directory is required", async () => {
    const rootDir = path.join(savePath, "root");
    fs.mkdirSync(rootDir);
    fs.writeFileSync(path.join(rootDir, "nested"), "not a directory");

    await expect(
      openSaveFile(
        { path: savePath, maps: new Map<number, string>() },
        makeMetadata(["root", "nested", "file.txt"], false),
        true,
        true,
      ),
    ).rejects.toThrow("Not a directory");
  });
});
