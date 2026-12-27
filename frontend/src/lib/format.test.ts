// @vitest-environment node

import { describe, expect, it } from "vitest";

import { formatTimestamp, formatXlm, shortenAddress } from "./format";

const ACCOUNT_ADDRESS =
  "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const CONTRACT_ADDRESS =
  "CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB";
const EMPTY_LABEL = "—";

const I128_MAX = "170141183460469231731687303715884105727";
const I128_MIN = "-170141183460469231731687303715884105728";

describe("formatXlm", () => {
  it("formats zero stroops", () => {
    expect(formatXlm("0")).toBe("0 XLM");
  });

  it("formats small stroop values with exact fractional digits", () => {
    expect(formatXlm("1")).toBe("0.0000001 XLM");
    expect(formatXlm("10")).toBe("0.000001 XLM");
    expect(formatXlm("1000000")).toBe("0.1 XLM");
    expect(formatXlm("9999999")).toBe("0.9999999 XLM");
  });

  it("formats whole and fractional XLM values", () => {
    expect(formatXlm("10000000")).toBe("1 XLM");
    expect(formatXlm("123456789")).toBe("12.3456789 XLM");
    expect(formatXlm("12300000")).toBe("1.23 XLM");
    expect(formatXlm("19999999")).toBe("1.9999999 XLM");
  });

  it("formats negative values with the sign before the amount", () => {
    expect(formatXlm("-10000000")).toBe("-1 XLM");
    expect(formatXlm("-1")).toBe("-0.0000001 XLM");
    expect(formatXlm("-123456789")).toBe("-12.3456789 XLM");
    expect(formatXlm("-9999999")).toBe("-0.9999999 XLM");
  });

  it("accepts leading zeros and normalizes the output", () => {
    expect(formatXlm("00010000000")).toBe("1 XLM");
    expect(formatXlm("-00010000000")).toBe("-1 XLM");
    expect(formatXlm("00000000")).toBe("0 XLM");
    expect(formatXlm("-0")).toBe("0 XLM");
  });

  it("groups integer digits by default", () => {
    expect(formatXlm("1234567890000000")).toBe("123,456,789 XLM");
    expect(formatXlm("12345678900000000000000")).toBe(
      "1,234,567,890,000,000 XLM",
    );
  });

  it("can omit grouping separators", () => {
    expect(formatXlm("1234567890000000", { useGrouping: false })).toBe(
      "123456789 XLM",
    );
    expect(
      formatXlm("1234567890000000", {
        useGrouping: false,
        trimTrailingZeros: false,
        includeSymbol: false,
      }),
    ).toBe("123456789.0000000");
  });

  it("includes the XLM suffix by default and can omit it", () => {
    expect(formatXlm("10000000", { includeSymbol: false })).toBe("1");
    expect(formatXlm("12300000", { includeSymbol: false })).toBe("1.23");
    expect(formatXlm("-10000000", { includeSymbol: false })).toBe("-1");
  });

  it("trims trailing fractional zeros by default", () => {
    expect(formatXlm("12300000")).toBe("1.23 XLM");
    expect(formatXlm("10000000")).toBe("1 XLM");
    expect(formatXlm("1")).toBe("0.0000001 XLM");
  });

  it("shows exactly seven fractional digits when trimming is disabled", () => {
    expect(formatXlm("0", { trimTrailingZeros: false })).toBe(
      "0.0000000 XLM",
    );
    expect(formatXlm("10000000", { trimTrailingZeros: false })).toBe(
      "1.0000000 XLM",
    );
    expect(formatXlm("12300000", { trimTrailingZeros: false })).toBe(
      "1.2300000 XLM",
    );
    expect(formatXlm("-1", { trimTrailingZeros: false })).toBe(
      "-0.0000001 XLM",
    );
  });

  it("preserves precision above Number.MAX_SAFE_INTEGER without rounding", () => {
    expect(formatXlm("9007199254740993")).toBe(
      "900,719,925.4740993 XLM",
    );
    expect(formatXlm("-9007199254740993")).toBe(
      "-900,719,925.4740993 XLM",
    );
    expect(formatXlm("9999999999999999")).toBe("999,999,999.9999999 XLM");
  });

  it("formats the signed i128 boundaries exactly", () => {
    expect(formatXlm(I128_MAX)).toBe(
      "17,014,118,346,046,923,173,168,730,371,588.4105727 XLM",
    );
    expect(formatXlm(I128_MIN)).toBe(
      "-17,014,118,346,046,923,173,168,730,371,588.4105728 XLM",
    );
    expect(
      formatXlm(I128_MAX, { useGrouping: false, includeSymbol: false }),
    ).toBe("17014118346046923173168730371588.4105727");
  });

  it("rejects values outside the signed i128 range", () => {
    expect(() =>
      formatXlm("170141183460469231731687303715884105728"),
    ).toThrowError(/signed i128 range/);
    expect(() =>
      formatXlm("-170141183460469231731687303715884105729"),
    ).toThrowError(/signed i128 range/);
    expect(() => formatXlm("999999999999999999999999999999999999999")).toThrowError(
      /signed i128 range/,
    );
  });

  it("rejects malformed decimal strings", () => {
    const invalidValues = [
      "",
      " ",
      "  1",
      "1 ",
      "1\n",
      "1.0",
      "0.1",
      "1e7",
      "1E7",
      "+1",
      "1_000",
      "abc",
      "--1",
      "-",
      "12 34",
      "0x10",
      "NaN",
      "Infinity",
    ];

    for (const value of invalidValues) {
      expect(() => formatXlm(value), value).toThrowError(
        /signed decimal integer string/,
      );
    }
  });
});

describe("formatTimestamp", () => {
  it("returns the em dash for unset timestamp values", () => {
    expect(formatTimestamp("0")).toBe(EMPTY_LABEL);
    expect(formatTimestamp("0000")).toBe(EMPTY_LABEL);
    expect(formatTimestamp(null)).toBe(EMPTY_LABEL);
    expect(formatTimestamp(undefined)).toBe(EMPTY_LABEL);
  });

  it("supports a custom empty label", () => {
    expect(formatTimestamp("0", { emptyLabel: "Not set" })).toBe("Not set");
    expect(formatTimestamp(null, { emptyLabel: "Not set" })).toBe("Not set");
    expect(formatTimestamp(undefined, { emptyLabel: "" })).toBe("");
  });

  it("formats known UTC date and time values with the default options", () => {
    expect(formatTimestamp("1700000000")).toBe("14 Nov 2023, 22:13:20");
    expect(formatTimestamp("1704067199")).toBe("31 Dec 2023, 23:59:59");
    expect(formatTimestamp("1704067200")).toBe("01 Jan 2024, 00:00:00");
  });

  it("formats a leap day in UTC", () => {
    expect(formatTimestamp("1709210096")).toBe("29 Feb 2024, 12:34:56");
    expect(formatTimestamp("1709210096", { includeTime: false })).toBe(
      "29 Feb 2024",
    );
  });

  it("normalizes leading zeros in the timestamp input", () => {
    expect(formatTimestamp("0001700000000")).toBe("14 Nov 2023, 22:13:20");
  });

  it("uses a caller-supplied timezone", () => {
    expect(
      formatTimestamp("1700000000", { timeZone: "America/New_York" }),
    ).toBe("14 Nov 2023, 17:13:20");
    expect(
      formatTimestamp("1700000000", {
        timeZone: "America/New_York",
        includeTime: false,
      }),
    ).toBe("14 Nov 2023");
  });

  it("uses a caller-supplied locale", () => {
    expect(formatTimestamp("1700000000", { locale: "en-US" })).toBe(
      "Nov 14, 2023, 22:13:20",
    );
  });

  it("shows only the date when includeTime is false", () => {
    expect(formatTimestamp("1700000000", { includeTime: false })).toBe(
      "14 Nov 2023",
    );
    expect(formatTimestamp("1704067200", { includeTime: false })).toBe(
      "01 Jan 2024",
    );
  });

  it("rejects malformed, negative, fractional, and scientific-notation values", () => {
    const invalidValues = [
      "",
      " ",
      "  1",
      "1 ",
      "1\n",
      "-1",
      "-0",
      "+1",
      "1.5",
      "1e9",
      "1E9",
      "0x10",
      "abc",
      "1_000",
    ];

    for (const value of invalidValues) {
      expect(() => formatTimestamp(value), value).toThrowError(
        /unsigned decimal integer string/,
      );
    }
  });

  it("rejects timestamps outside the supported Date range", () => {
    expect(() => formatTimestamp("8640000000001")).toThrowError(
      /supported Date range/,
    );
    expect(() => formatTimestamp("9007199254740993")).toThrowError(
      /supported Date range/,
    );
    expect(() => formatTimestamp("18446744073709551615")).toThrowError(
      /supported Date range/,
    );
  });

  it("rejects invalid time zones with a clear error", () => {
    expect(() =>
      formatTimestamp("1700000000", { timeZone: "Mars/Olympus" }),
    ).toThrowError(/invalid time zone/);
    expect(() =>
      formatTimestamp("1700000000", { timeZone: "" }),
    ).toThrowError(/timeZone must be a non-empty string/);
  });

  it("rejects invalid locales with a clear error", () => {
    expect(() =>
      formatTimestamp("1700000000", { locale: "not_a_locale" }),
    ).toThrowError(/invalid locale/);
    expect(() =>
      formatTimestamp("1700000000", { locale: "xx" }),
    ).toThrowError(/invalid locale/);
    expect(() =>
      formatTimestamp("1700000000", { locale: "" }),
    ).toThrowError(/locale must be a non-empty string/);
  });
});

describe("shortenAddress", () => {
  it("shortens standard Stellar account and contract addresses", () => {
    expect(shortenAddress(ACCOUNT_ADDRESS)).toBe("GAAZI4...CWN7");
    expect(shortenAddress(CONTRACT_ADDRESS)).toBe("CBX3GW...UDKB");
  });

  it("returns an empty string for empty input", () => {
    expect(shortenAddress("")).toBe("");
    expect(shortenAddress("", { leading: 2, trailing: 2 })).toBe("");
  });

  it("leaves addresses of length 12 or less unchanged", () => {
    const lengthTwelve = "GABCDEFGHIJK";
    expect(lengthTwelve).toHaveLength(12);
    expect(shortenAddress(lengthTwelve)).toBe(lengthTwelve);
    expect(shortenAddress("GABC")).toBe("GABC");
    expect(
      shortenAddress(lengthTwelve, { leading: 10, trailing: 10 }),
    ).toBe(lengthTwelve);
  });

  it("shortens an address of length 13 with the default sizes", () => {
    const lengthThirteen = "GABCDEFGHIJKL";
    expect(lengthThirteen).toHaveLength(13);
    expect(shortenAddress(lengthThirteen)).toBe("GABCDE...IJKL");
  });

  it("supports custom leading and trailing lengths", () => {
    expect(shortenAddress(ACCOUNT_ADDRESS, { leading: 4, trailing: 4 })).toBe(
      "GAAZ...CWN7",
    );
    expect(
      shortenAddress("ABCDEFGHIJKLMNOPQRST", { leading: 2, trailing: 2 }),
    ).toBe("AB...ST");
    expect(shortenAddress("ABCDEFGHIJKLMNOPQRST", { leading: 0, trailing: 4 })).toBe(
      "...QRST",
    );
    expect(shortenAddress("ABCDEFGHIJKLMNOPQRST", { leading: 4, trailing: 0 })).toBe(
      "ABCD...",
    );
  });

  it("returns the original address when the requested portions overlap", () => {
    const lengthThirteen = "GABCDEFGHIJKL";
    expect(
      shortenAddress(lengthThirteen, { leading: 8, trailing: 5 }),
    ).toBe(lengthThirteen);
    expect(
      shortenAddress(lengthThirteen, { leading: 7, trailing: 6 }),
    ).toBe(lengthThirteen);
    expect(
      shortenAddress(ACCOUNT_ADDRESS, { leading: 30, trailing: 30 }),
    ).toBe(ACCOUNT_ADDRESS);
  });

  it("does not validate or mutate the address content", () => {
    const arbitrary = "NOT_A_STELLAR_ADDRESS";
    expect(shortenAddress(arbitrary)).toBe("NOT_A_...RESS");
    expect(arbitrary).toBe("NOT_A_STELLAR_ADDRESS");
  });

  it("rejects invalid custom lengths", () => {
    const invalidLeading = [
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      "6" as unknown as number,
      null as unknown as number,
    ];
    for (const leading of invalidLeading) {
      expect(() => shortenAddress(ACCOUNT_ADDRESS, { leading })).toThrowError(
        /leading must be a non-negative integer/,
      );
    }

    const invalidTrailing = [
      -1,
      0.5,
      Number.NaN,
      Number.NEGATIVE_INFINITY,
      "4" as unknown as number,
      null as unknown as number,
    ];
    for (const trailing of invalidTrailing) {
      expect(() => shortenAddress(ACCOUNT_ADDRESS, { trailing })).toThrowError(
        /trailing must be a non-negative integer/,
      );
    }
  });
});
