import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { Client } from "@stellar/stellar-sdk/contract";
import { BindingGenerator } from "@soroban-devkit/core";

describe("BindingGenerator output file permissions", () => {
  it("writes generated bindings with readable, non-executable permissions", async () => {
    const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), "sdev-bindings-"));
    const generator = new BindingGenerator({
      contractId: "C123456789ABCDEFG",
      outputDir,
      network: "testnet",
    });
    const fromSpy = jest.spyOn(Client, "from").mockResolvedValue({
      spec: { funcs: () => [] },
    } as Awaited<ReturnType<typeof Client.from>>);

    try {
      await generator.generate();

      const permissions = fs.statSync(generator.outputPath()).mode & 0o777;
      expect(permissions).toBe(0o644);
    } finally {
      fromSpy.mockRestore();
      fs.rmSync(outputDir, { recursive: true, force: true });
    }
  });
});
