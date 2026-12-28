import { describe, expect, it } from "vitest";
import { MemoryDirectory } from "./filesystem";
import { writeFile } from "../src/utils/fs";
import {
  deviceSpaceMessage,
  directorySize,
  formatMiB,
  isMissingFile,
  isOutOfSpace,
  temporarySpaceMessage,
} from "../src/utils/storage";

describe("storage space", () => {
  it("recognizes a full disk through wrapped errors", () => {
    const quota = new DOMException("Quota", "QuotaExceededError");
    expect(isOutOfSpace(quota)).toBe(true);
    const wrapped = new Error("ZIP", { cause: new Error("x", { cause: quota }) });
    expect(isOutOfSpace(wrapped)).toBe(true);
    expect(isOutOfSpace(new DOMException("Missing", "NotFoundError"))).toBe(
      false,
    );
    expect(isOutOfSpace(new Error("Disk full"))).toBe(false);
  });
  it("recognizes a missing file through wrapped errors", () => {
    const missing = new DOMException("Missing", "NotFoundError");
    expect(isMissingFile(new Error("assets", { cause: missing }))).toBe(true);
    expect(isMissingFile(new DOMException("Quota", "QuotaExceededError"))).toBe(
      false,
    );
  });
  it("adds up the size of a prepared pack", async () => {
    const dir = new MemoryDirectory("prepared");
    await writeFile(dir.handle(), "ni", new Uint8Array(10), true);
    await writeFile(dir.handle(), "sf/000/00000000", new Uint8Array(32), true);
    expect(await directorySize(dir.handle())).toBe(42);
  });
  it("reports sizes in rounded-up megabytes", () => {
    expect(formatMiB(1)).toBe("1 Mo");
    expect(formatMiB(1.5 * 1024 * 1024)).toBe("2 Mo");
    expect(temporarySpaceMessage(1024 * 1024, 3 * 1024 * 1024)).toContain(
      "1 Mo disponibles, au moins 3 Mo nécessaires",
    );
    expect(deviceSpaceMessage(5 * 1024 * 1024)).toContain("environ 5 Mo");
  });
});
