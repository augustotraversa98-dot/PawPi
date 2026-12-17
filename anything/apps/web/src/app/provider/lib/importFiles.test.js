// @vitest-environment node
import { describe, expect, it } from "vitest";
import { deflateRawSync } from "node:zlib";
import { MAX_FILE_BYTES, sortFiles } from "./importFiles";

/** A real zip, as a program writes one: each entry, then the directory, then the end record. */
function zip(entries, { locked = false } = {}) {
  const parts = [];
  const directory = [];
  let at = 0;
  for (const [path, content, { stored = false, size } = {}] of entries) {
    const name = Buffer.from(path);
    const data = Buffer.from(content);
    const packed = stored ? data : deflateRawSync(data);
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(0x800 | (locked ? 1 : 0), 2);
    common.writeUInt16LE(stored ? 0 : 8, 4);
    common.writeUInt32LE(packed.length, 14);
    common.writeUInt32LE(size ?? data.length, 18);
    common.writeUInt16LE(name.length, 22);
    const central = Buffer.alloc(14);
    central.writeUInt32LE(at, 10);
    directory.push(Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), common, central, name);
    parts.push(Buffer.from([0x50, 0x4b, 3, 4]), common, name, packed);
    at += 30 + name.length + packed.length;
  }
  const list = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, list, end]);
}
const file = (name, bytes = "x") => new File([bytes], name);

describe("what was dropped", () => {
  it("takes CSV and Excel as they are, and names the rest", async () => {
    const { files, left } = await sortFiles([file("a.csv"), file("B.XLSX"), file("radiografia.jpg"), file("sin_extension"), file("vacio.csv", "")]);
    expect(files.map((one) => one.name)).toEqual(["a.csv", "B.XLSX"]);
    expect(left).toEqual([{ name: "radiografia.jpg", why: "kind" }, { name: "sin_extension", why: "kind" }, { name: "vacio.csv", why: "empty" }]);
  });

  it("opens a zip: the tables in it come out whole, whatever folder they were in", async () => {
    const text = "Dueño,Mascota\nMuñoz,Ñandú\n".repeat(500);
    const bytes = zip([
      ["export/", ""],
      ["export/01_clientes.csv", text],
      ["export/02.xlsx", "PK-not-really", { stored: true }],
      ["export/vacio.csv", ""],
      ["export/rx/Coco.dcm", "0101"],
      ["__MACOSX/export/._01_clientes.csv", "junk"],
      ["export/.DS_Store", "junk"],
    ]);
    const { files, left } = await sortFiles([file("todo.zip", bytes)]);
    expect(files.map((one) => [one.name, one.type])).toEqual([
      ["01_clientes.csv", "text/csv"],
      ["02.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    ]);
    expect(await files[0].text()).toBe(text);
    expect(await files[1].text()).toBe("PK-not-really");
    expect(left).toEqual([{ name: "vacio.csv", why: "empty" }, { name: "Coco.dcm", why: "kind" }]);
  });

  it("says why a zip or something in it could not be opened", async () => {
    const left = async (bytes) => (await sortFiles([file("z.zip", bytes)])).left;
    expect(await left("this is not a zip")).toEqual([{ name: "z.zip", why: "broken" }]);
    expect(await left(zip([["a.csv", "x"]], { locked: true }))).toEqual([{ name: "a.csv", why: "locked" }]);
    expect(await left(zip([["a.csv", "x", { size: MAX_FILE_BYTES + 1 }]]))).toEqual([{ name: "a.csv", why: "big" }]);
    // One that lies about its size is stopped while it unpacks.
    expect(await left(zip([["a.csv", Buffer.alloc(MAX_FILE_BYTES + 10, 65), { size: 5 }]]))).toEqual([{ name: "a.csv", why: "broken" }]);
  });
});
