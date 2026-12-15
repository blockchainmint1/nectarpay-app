import { describe, expect, it } from "vitest";
import { csvCell, neutralizeCsvText, toCsv } from "./csv";

describe("csv writer", () => {
  it("defuses text starting with a formula character", () => {
    for (const lead of ["=", "+", "-", "@", "\t", "\r"]) {
      expect(neutralizeCsvText(`${lead}cmd|' /C calc'!A0`).startsWith("'")).toBe(true);
    }
    expect(csvCell("=HYPERLINK(\"http://x\",\"y\")")).toBe(`"'=HYPERLINK(""http://x"",""y"")"`);
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell("-2+3")).toBe("'-2+3");
  });

  it("keeps real negative numbers numeric", () => {
    expect(csvCell(-12.5)).toBe("-12.5");
    expect(csvCell(-0)).toBe("0");
    expect(csvCell("-12.50")).toBe("-12.50");
  });

  it("leaves ordinary text alone and quotes commas, quotes and line breaks", () => {
    expect(csvCell("Limon Urban Kitchen")).toBe("Limon Urban Kitchen");
    expect(csvCell('He said "hi", twice')).toBe('"He said ""hi"", twice"');
    expect(csvCell("line1\nline2")).toBe('"line1\nline2"');
    expect(csvCell("a\rb")).toBe('"a\rb"');
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(true)).toBe("true");
  });

  it("builds rows with headers", () => {
    expect(toCsv(["name", "amount"], [["=1+1", -5], ["Shop, Inc", 10]])).toBe(
      `name,amount\n'=1+1,-5\n"Shop, Inc",10`,
    );
  });
});
