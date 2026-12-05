/**
 * trzsz: https://github.com/trzsz/trzsz.js
 * Copyright(c) 2022-2026 Lonny Wong <lonnywong@qq.com>
 * @license MIT
 */

/* eslint-disable require-jsdoc */
const fs = requireSafely("fs");
const path = requireSafely("path");
import {
  isRunningInWindows,
  TrzszError,
  TrzszFileReader,
  TrzszFileWriter,
  parseDirectoryMetadata,
  validatePathComponent,
} from "./comm";

function requireSafely(name: string) {
  try {
    return require(name);
  } catch (err) {
    return {};
  }
}

function promisify1(fs: any, funcs: string[]) {
  for (const func of funcs) {
    fs[func + "Async"] = (...args: any) => {
      return new Promise((resolve) => {
        fs[func](...args, (err: Error) => resolve(!err));
      });
    };
  }
}

promisify1(fs, ["access"]);

function promisify2(fs: any, funcs: string[]) {
  for (const func of funcs) {
    fs[func + "Async"] = (...args: any) => {
      return new Promise((resolve, reject) => {
        fs[func](...args, (err: Error, data: any) => {
          if (err) {
            reject(err);
          } else {
            resolve(data);
          }
        });
      });
    };
  }
}

promisify2(fs, ["stat", "lstat", "mkdir", "readdir", "close", "open", "realpath", "write", "rm", "rmdir", "unlink"]);

async function fsRead(
  fd: number,
  buffer: Uint8Array,
  offset: number,
  length: number,
  position: number | null,
): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    fs.read(fd, buffer, offset, length, position, (err: Error, bytesRead: number, buffer: Buffer) => {
      if (err) {
        reject(err);
      } else {
        resolve(buffer.subarray(0, bytesRead));
      }
    }),
  );
}

export async function checkPathWritable(filePath: string) {
  if (!filePath) {
    return false;
  }

  if (!(await fs.accessAsync(filePath))) {
    throw new TrzszError(`No such directory: ${filePath}`);
  }
  const stats = await fs.statAsync(filePath);
  if (!stats.isDirectory()) {
    throw new TrzszError(`Not a directory: ${filePath}`);
  }
  if (!(await fs.accessAsync(filePath, fs.constants.W_OK))) {
    throw new TrzszError(`No permission to write: ${filePath}`);
  }

  return true;
}

class NodefsFileReader implements TrzszFileReader {
  private pathId: number;
  private absPath: string;
  private relPath: string[];
  private dir: boolean;
  private size: number;
  private closed: boolean = false;
  private fd: number | null = null;

  constructor(pathId: number, absPath: string, relPath: string[], dir: boolean, size: number) {
    this.pathId = pathId;
    this.absPath = absPath;
    this.relPath = relPath;
    this.dir = dir;
    this.size = size;
  }

  public getPathId(): number {
    return this.pathId;
  }

  public getRelPath(): string[] {
    return this.relPath;
  }

  public isDir(): boolean {
    return this.dir;
  }

  public getSize(): number {
    return this.size;
  }

  public async readFile(buf: ArrayBuffer) {
    if (this.closed) {
      throw new TrzszError(`File closed: ${this.absPath}`, null, true);
    }
    if (this.fd === null) {
      this.fd = await fs.openAsync(this.absPath, "r");
    }
    const uint8 = new Uint8Array(buf);
    return fsRead(this.fd, uint8, 0, uint8.length, null);
  }

  public async closeFile() {
    if (!this.closed) {
      this.closed = true;
      if (this.fd !== null) {
        await fs.closeAsync(this.fd);
        this.fd = null;
      }
    }
  }
}

async function checkPathReadable(
  pathId: number,
  absPath: string,
  stats: any,
  fileList: NodefsFileReader[],
  relPath: string[],
  visitedDir: Set<string>,
) {
  if (!stats.isDirectory()) {
    if (!stats.isFile()) {
      throw new TrzszError(`Not a regular file: ${absPath}`);
    }
    if (!(await fs.accessAsync(absPath, fs.constants.R_OK))) {
      throw new TrzszError(`No permission to read: ${absPath}`);
    }
    fileList.push(new NodefsFileReader(pathId, absPath, relPath, false, stats.size));
    return;
  }

  const realPath = await fs.realpathAsync(absPath);
  if (visitedDir.has(realPath)) {
    throw new TrzszError(`Duplicate link: ${absPath}`);
  }
  visitedDir.add(realPath);
  fileList.push(new NodefsFileReader(pathId, absPath, relPath, true, 0));
  const arr = await fs.readdirAsync(absPath);
  for (const file of arr) {
    const filePath = path.join(absPath, file);
    const stat = await fs.statAsync(filePath);
    await checkPathReadable(pathId, filePath, stat, fileList, [...relPath, file], visitedDir);
  }
}

export async function checkPathsReadable(
  filePaths: string[] | undefined,
  directory: boolean = false,
): Promise<TrzszFileReader[] | undefined> {
  if (!filePaths || !filePaths.length) {
    return undefined;
  }
  const fileList: NodefsFileReader[] = [];
  const entries = filePaths.entries();
  for (const [idx, filePath] of entries) {
    const absPath = path.resolve(filePath);
    if (!(await fs.accessAsync(absPath))) {
      throw new TrzszError(`No such file: ${absPath}`);
    }
    const stats = await fs.statAsync(absPath);
    if (!directory && stats.isDirectory()) {
      throw new TrzszError(`Is a directory: ${absPath}`);
    }
    const visitedDir = new Set<string>();
    await checkPathReadable(idx, absPath, stats, fileList, [path.basename(absPath)], visitedDir);
  }
  return fileList;
}

class NodefsFileWriter implements TrzszFileWriter {
  private absPath: string;
  private fileName: string;
  private localName: string;
  private fd: number | null;
  private dir: boolean;
  private closed: boolean = false;

  constructor(absPath: string, fileName: string, localName: string, fd: number | null, dir: boolean = false) {
    this.absPath = absPath;
    this.fileName = fileName;
    this.localName = localName;
    this.fd = fd;
    this.dir = dir;
  }

  public getFileName(): string {
    return this.fileName;
  }

  public getLocalName(): string {
    return this.localName;
  }

  public isDir(): boolean {
    return this.dir;
  }

  public async writeFile(buf: Uint8Array) {
    await fs.writeAsync(this.fd, buf);
  }

  public async closeFile() {
    if (!this.closed) {
      this.closed = true;
      if (this.fd !== null) {
        await fs.closeAsync(this.fd);
        this.fd = null;
      }
    }
  }

  public async deleteFile() {
    if (!this.absPath) {
      return "";
    }
    try {
      await this.closeFile();
      const stats = await lstatOrNull(this.absPath);
      if (!stats) {
        return "";
      }
      if (typeof fs.rm === "function") {
        await fs.rmAsync(this.absPath, { recursive: true });
      } else if (stats.isSymbolicLink()) {
        await removeSymlink(this.absPath);
      } else if (this.isDir) {
        await fs.rmdirAsync(this.absPath, { recursive: true });
      } else {
        await fs.unlinkAsync(this.absPath);
      }
      return this.absPath;
    } catch (err) {
      console.log(`delete [${this.absPath}] failed`, err);
    }
    return "";
  }
}

async function lstatOrNull(absPath: string) {
  try {
    return await fs.lstatAsync(absPath);
  } catch (err) {
    if (err.code === "ENOENT") {
      return null;
    }
    throw err;
  }
}

/** Check lexical path containment without resolving symlinks. */
export function isPathWithinDir(absPath: string, dirPath: string, allowSame: boolean) {
  if (typeof absPath !== "string" || !absPath || typeof dirPath !== "string" || !dirPath) {
    return false;
  }

  const relative = path.relative(path.resolve(dirPath), path.resolve(absPath));
  if (!relative) {
    return allowSame;
  }
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

/** Match the Go receiver's two-level destination containment checks. */
export function ensureDestinationPath(absPath: string, rootPath: string, localName: string) {
  const localPath = path.join(rootPath, localName);
  if (!isPathWithinDir(localPath, rootPath, false) || !isPathWithinDir(absPath, localPath, true)) {
    throw new TrzszError(`Invalid destination path: ${absPath}`);
  }
}

async function removeSymlink(absPath: string) {
  try {
    await fs.unlinkAsync(absPath);
  } catch (unlinkError) {
    if (!isRunningInWindows) {
      throw unlinkError;
    }
    // Windows may require rmdir for directory symlinks and junctions
    // on some Node versions.
    try {
      await fs.rmdirAsync(absPath);
    } catch {
      throw unlinkError;
    }
  }
}

function isPermissionError(err: any) {
  return err && (err.code === "EACCES" || err.code === "EPERM" || err.errno === -13 || err.errno === -4048);
}

async function getNewName(savePath: string, fileName: string) {
  const absPath = path.join(savePath, fileName);
  try {
    if (!(await lstatOrNull(absPath))) {
      return fileName;
    }
    for (let i = 0; i < 1000; i++) {
      const saveName = `${fileName}.${i}`;
      if (!(await lstatOrNull(path.join(savePath, saveName)))) {
        return saveName;
      }
    }
  } catch (err) {
    // lstat can fail before doCreateFile runs, for example when the receive
    // directory has no search permission. Keep the same error as open().
    if (isPermissionError(err)) {
      throw new TrzszError(`No permission to write: ${absPath}`);
    }
    throw err;
  }
  throw new TrzszError("Fail to assign new file name");
}

async function doCreateFile(absPath: string, rootPath: string, localName: string) {
  ensureDestinationPath(absPath, rootPath, localName);

  try {
    const stats = await lstatOrNull(absPath);
    if (stats && stats.isSymbolicLink()) {
      await removeSymlink(absPath);
    } else if (stats && stats.isDirectory()) {
      throw new TrzszError(`Is a directory: ${absPath}`);
    } else if (stats && !stats.isFile()) {
      throw new TrzszError(`Not a regular file: ${absPath}`);
    }

    return await fs.openAsync(absPath, "w");
  } catch (err) {
    if (isPermissionError(err)) {
      throw new TrzszError(`No permission to write: ${absPath}`);
    } else if (err.code === "EISDIR" || err.errno === -21 || err.errno === -4068) {
      throw new TrzszError(`Is a directory: ${absPath}`);
    }
    throw err;
  }
}

async function doCreateDirectory(absPath: string, rootPath: string, localName: string) {
  ensureDestinationPath(absPath, rootPath, localName);

  const stats = await lstatOrNull(absPath);
  if (stats && stats.isSymbolicLink()) {
    await removeSymlink(absPath);
  } else if (stats) {
    if (!stats.isDirectory()) {
      throw new TrzszError(`Not a directory: ${absPath}`);
    }
    return false;
  }

  // Create one component at a time. Never use recursive mkdir on an untrusted path.
  await fs.mkdirAsync(absPath, { mode: 0o755 });
  return true;
}

async function createFile(savePath: string, fileName: string, overwrite: boolean) {
  validatePathComponent(fileName);
  const rootPath = path.resolve(savePath);
  const localName = overwrite ? fileName : await getNewName(rootPath, fileName);
  validatePathComponent(localName);
  const absPath = path.join(rootPath, localName);
  const fd = await doCreateFile(absPath, rootPath, localName);
  return new NodefsFileWriter(absPath, fileName, localName, fd);
}

export async function openSaveFile(saveParam: any, fileName: string, directory: boolean, overwrite: boolean) {
  if (!saveParam || typeof saveParam.path !== "string" || !saveParam.path) {
    throw new TrzszError("Invalid save directory");
  }

  const rootPath = path.resolve(saveParam.path);
  if (!directory) {
    return createFile(rootPath, fileName, overwrite);
  }

  const file = parseDirectoryMetadata(fileName);
  let localName: string;
  if (overwrite) {
    localName = file.path_name[0];
  } else {
    if (
      !saveParam.maps ||
      typeof saveParam.maps.has !== "function" ||
      typeof saveParam.maps.set !== "function" ||
      typeof saveParam.maps.get !== "function"
    ) {
      throw new TrzszError("Invalid directory name map");
    }
    if (saveParam.maps.has(file.path_id)) {
      localName = saveParam.maps.get(file.path_id);
    } else {
      localName = await getNewName(rootPath, file.path_name[0]);
      saveParam.maps.set(file.path_id, localName);
    }
  }
  validatePathComponent(localName);

  let parentPath = rootPath;
  if (file.path_name.length > 1) {
    parentPath = path.join(rootPath, localName);
    await doCreateDirectory(parentPath, rootPath, localName);
    for (let i = 1; i < file.path_name.length - 1; i++) {
      parentPath = path.join(parentPath, file.path_name[i]);
      await doCreateDirectory(parentPath, rootPath, localName);
    }
  }

  const absPath =
    file.path_name.length > 1
      ? path.join(parentPath, file.path_name[file.path_name.length - 1])
      : path.join(rootPath, localName);

  if (file.is_dir) {
    let createdPath = "";
    if (await doCreateDirectory(absPath, rootPath, localName)) {
      createdPath = absPath;
    }
    return new NodefsFileWriter(createdPath, file.path_name[file.path_name.length - 1], localName, null, true);
  }

  const fd = await doCreateFile(absPath, rootPath, localName);
  return new NodefsFileWriter(absPath, file.path_name[file.path_name.length - 1], localName, fd);
}
