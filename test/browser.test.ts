/**
 * trzsz: https://github.com/trzsz/trzsz.js
 * Copyright(c) 2022-2026 Lonny Wong <lonnywong@qq.com>
 * @license MIT
 */

// @ts-nocheck

import { File } from "web-file-polyfill";
import { strToUint8 } from "../src/comm";
import { selectSendFiles, selectSendDirectories, selectSaveDirectory, openSaveFile } from "../src/browser";

const showOpenFilePicker = window.showOpenFilePicker;
const showSaveFilePicker = window.showSaveFilePicker;

afterAll(() => {
  if (!showOpenFilePicker) {
    delete window.showOpenFilePicker;
  } else {
    window.showOpenFilePicker = showOpenFilePicker;
  }
  if (!showSaveFilePicker) {
    delete window.showSaveFilePicker;
  } else {
    window.showSaveFilePicker = showSaveFilePicker;
  }
});

test("browser doesn't support", async () => {
  delete window.showOpenFilePicker;
  await expect(selectSendFiles()).rejects.toThrow("File System Access API");
  delete window.showDirectoryPicker;
  await expect(selectSendDirectories()).rejects.toThrow("File System Access API");
  await expect(selectSaveDirectory()).rejects.toThrow("File System Access API");
});

test("showOpenFilePicker return null", async () => {
  window.showOpenFilePicker = jest.fn();
  window.showOpenFilePicker.mockReturnValueOnce(undefined).mockReturnValueOnce([]);
  expect(await selectSendFiles()).toBe(undefined);
  expect(await selectSendFiles()).toBe(undefined);
  expect(window.showOpenFilePicker.mock.calls.length).toBe(2);
});

test("showOpenFilePicker user cancel", async () => {
  window.showOpenFilePicker = jest.fn();
  const abortError = new Error("user cancelled");
  abortError.name = "AbortError";
  window.showOpenFilePicker.mockRejectedValue(abortError);
  expect(await selectSendFiles()).toBe(undefined);
  window.showOpenFilePicker.mockRejectedValue(new Error("other error"));
  await expect(selectSendFiles()).rejects.toThrow("other error");
  expect(window.showOpenFilePicker.mock.calls.length).toBe(2);
});

test("showOpenFilePicker and read", async () => {
  const file = new File(["test file content"], "test.txt", { type: "text/plain" });
  window.showOpenFilePicker = jest.fn();
  window.showOpenFilePicker.mockReturnValueOnce([{ getFile: async () => file }]);

  const tfr = (await selectSendFiles())[0];

  expect(tfr.getPathId()).toBe(0);
  expect(tfr.getRelPath()).toStrictEqual(["test.txt"]);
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
});

test("showOpenFilePicker and no permission", async () => {
  const file = new File(["test file content"], "test.txt", { type: "text/plain" });
  window.showOpenFilePicker = jest.fn();
  window.showOpenFilePicker.mockReturnValueOnce([{ getFile: async () => file }]);

  const tfr = (await selectSendFiles())[0];

  expect(tfr.getPathId()).toBe(0);
  expect(tfr.getRelPath()).toStrictEqual(["test.txt"]);
  expect(tfr.isDir()).toBe(false);
  expect(tfr.getSize()).toBe(17);

  const abMock = jest.fn().mockRejectedValueOnce(new Error("error"));
  const fileMock = jest.spyOn(file, "slice").mockReturnValueOnce({
    arrayBuffer: abMock,
  });

  const buf = new ArrayBuffer(17);
  await expect(tfr.readFile(buf)).rejects.toThrow("error");

  fileMock.mockRestore();
  tfr.closeFile();
});

function makeMetadata(pathName: string[], isDir: boolean, pathId: number = 0) {
  return JSON.stringify({ path_id: pathId, path_name: pathName, is_dir: isDir });
}

test("browser download rejects invalid file names before accessing the directory handle", async () => {
  const rootHandle: any = {
    name: "Downloads",
    getFileHandle: jest.fn(),
  };

  for (const fileName of ["", ".", "..", "../outside", "a/b", "a\\b", "bad\0name"]) {
    await expect(openSaveFile({ handle: rootHandle }, fileName, false, true)).rejects.toThrow();
  }
  expect(rootHandle.getFileHandle).not.toHaveBeenCalled();
});

test("browser download rejects invalid directory metadata before accessing the directory handle", async () => {
  const rootHandle: any = {
    name: "Downloads",
    getDirectoryHandle: jest.fn(),
    getFileHandle: jest.fn(),
  };

  for (const fileName of [
    "{",
    makeMetadata([], false),
    makeMetadata(["root", "..", "file.txt"], false),
    makeMetadata(["root", "nested/file.txt"], false),
    makeMetadata(["root", "nested\\file.txt"], false),
    JSON.stringify({ path_id: -1, path_name: ["root"], is_dir: true }),
    JSON.stringify({ path_id: 1.5, path_name: ["root"], is_dir: true }),
    JSON.stringify({ path_id: 0, path_name: ["root"], is_dir: "true" }),
  ]) {
    await expect(openSaveFile({ handle: rootHandle, maps: new Map() }, fileName, true, true)).rejects.toThrow();
  }
  expect(rootHandle.getDirectoryHandle).not.toHaveBeenCalled();
  expect(rootHandle.getFileHandle).not.toHaveBeenCalled();
});

test("browser non-overwrite naming follows the destination file system's case rules", async () => {
  const writable = { write: jest.fn(), close: jest.fn() };
  const existingFileHandle = { createWritable: jest.fn() };
  const newFileHandle = { createWritable: jest.fn().mockResolvedValue(writable) };
  const notFound = () => {
    const err = new Error("Not found");
    err.name = "NotFoundError";
    return err;
  };
  const rootHandle: any = {
    name: "Downloads",
    getFileHandle: jest.fn(async (name: string, options?: any) => {
      if (name.toLowerCase() === "report.txt" && !options?.create) {
        return existingFileHandle;
      }
      if (name === "Report.txt.0" && options?.create) {
        return newFileHandle;
      }
      throw notFound();
    }),
    getDirectoryHandle: jest.fn(),
  };

  const file = await openSaveFile({ handle: rootHandle }, "Report.txt", false, false);

  expect(file.getLocalName()).toBe("Report.txt.0");
  expect(rootHandle.getFileHandle).toHaveBeenCalledWith("Report.txt.0", { create: true });
  expect(rootHandle.getDirectoryHandle).not.toHaveBeenCalled();
  expect(existingFileHandle.createWritable).not.toHaveBeenCalled();
  expect(newFileHandle.createWritable).toHaveBeenCalled();
});

test("browser non-overwrite naming treats an existing directory as occupied", async () => {
  const writable = { write: jest.fn(), close: jest.fn() };
  const newFileHandle = { createWritable: jest.fn().mockResolvedValue(writable) };
  const typeMismatch = () => {
    const err = new Error("Type mismatch");
    err.name = "TypeMismatchError";
    return err;
  };
  const notFound = () => {
    const err = new Error("Not found");
    err.name = "NotFoundError";
    return err;
  };
  const rootHandle: any = {
    name: "Downloads",
    getFileHandle: jest.fn(async (name: string, options?: any) => {
      if (name === "existing-dir" && !options?.create) {
        throw typeMismatch();
      }
      if (name === "existing-dir.0" && !options?.create) {
        throw notFound();
      }
      if (name === "existing-dir.0" && options?.create) {
        return newFileHandle;
      }
      throw notFound();
    }),
    getDirectoryHandle: jest.fn(),
  };

  const file = await openSaveFile({ handle: rootHandle }, "existing-dir", false, false);

  expect(file.getLocalName()).toBe("existing-dir.0");
  expect(rootHandle.getFileHandle).toHaveBeenNthCalledWith(1, "existing-dir");
  expect(rootHandle.getFileHandle).toHaveBeenNthCalledWith(2, "existing-dir.0");
  expect(rootHandle.getDirectoryHandle).not.toHaveBeenCalled();
});

test("browser download creates nested directories using directory handles", async () => {
  const writable = { write: jest.fn(), close: jest.fn() };
  const fileDirectoryHandle: any = {
    getFileHandle: jest.fn().mockResolvedValue({ createWritable: jest.fn().mockResolvedValue(writable) }),
  };
  const rootDirectoryHandle: any = {
    getDirectoryHandle: jest.fn().mockResolvedValue(fileDirectoryHandle),
  };
  const rootHandle: any = {
    name: "Downloads",
    getDirectoryHandle: jest.fn().mockResolvedValue(rootDirectoryHandle),
  };

  const file = await openSaveFile(
    { handle: rootHandle, maps: new Map<number, string>() },
    makeMetadata(["root", "nested", "file.txt"], false),
    true,
    true,
  );

  expect(rootHandle.getDirectoryHandle).toHaveBeenCalledWith("root", { create: true });
  expect(rootDirectoryHandle.getDirectoryHandle).toHaveBeenCalledWith("nested", { create: true });
  expect(fileDirectoryHandle.getFileHandle).toHaveBeenCalledWith("file.txt", { create: true });
  expect(file.getFileName()).toBe("file.txt");
  expect(file.getLocalName()).toBe("root");
});
