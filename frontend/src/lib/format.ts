const STROOPS_PER_XLM = BigInt("10000000");
const I128_MIN = BigInt("-170141183460469231731687303715884105728");
const I128_MAX = BigInt("170141183460469231731687303715884105727");
const MAX_DATE_TIMESTAMP_SECONDS = BigInt("8640000000000");
const ZERO = BigInt("0");

const DEFAULT_EMPTY_LABEL = "—";
const DEFAULT_TIMESTAMP_TIME_ZONE = "UTC";
const DEFAULT_TIMESTAMP_LOCALE = "en-GB";

const DEFAULT_ADDRESS_LEADING = 6;
const DEFAULT_ADDRESS_TRAILING = 4;
const UNCHANGED_ADDRESS_LENGTH = 12;

function validateTimeZone(timeZone: string): void {
  if (typeof timeZone !== "string" || timeZone.trim().length === 0) {
    throw new RangeError(
      "formatTimestamp: timeZone must be a non-empty string.",
    );
  }

  try {
    Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    throw new RangeError(`formatTimestamp: invalid time zone "${timeZone}".`);
  }
}

function validateLocale(locale: string): void {
  if (typeof locale !== "string" || locale.trim().length === 0) {
    throw new RangeError("formatTimestamp: locale must be a non-empty string.");
  }

  let supportedLocales: string[];
  try {
    supportedLocales = Intl.DateTimeFormat.supportedLocalesOf(locale);
  } catch {
    throw new RangeError(`formatTimestamp: invalid locale "${locale}".`);
  }

  if (supportedLocales.length === 0) {
    throw new RangeError(`formatTimestamp: invalid locale "${locale}".`);
  }
}

export function formatXlm(
  stroops: string,
  options: {
    trimTrailingZeros?: boolean;
    useGrouping?: boolean;
    includeSymbol?: boolean;
  } = {},
): string {
  if (typeof stroops !== "string") {
    throw new TypeError(
      "formatXlm: stroops must be a signed decimal integer string.",
    );
  }
  if (!/^-?\d+$/.test(stroops)) {
    throw new RangeError(
      "formatXlm: stroops must be a signed decimal integer string.",
    );
  }

  const value = BigInt(stroops);
  if (value < I128_MIN || value > I128_MAX) {
    throw new RangeError(
      "formatXlm: stroops is outside the signed i128 range.",
    );
  }

  const trimTrailingZeros = options.trimTrailingZeros ?? true;
  const useGrouping = options.useGrouping ?? true;
  const includeSymbol = options.includeSymbol ?? true;

  const negative = value < ZERO;
  const absolute = negative ? -value : value;
  const wholeValue = absolute / STROOPS_PER_XLM;
  const fractionValue = absolute % STROOPS_PER_XLM;

  let whole = wholeValue.toString();
  if (useGrouping) {
    whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }

  let fraction = fractionValue.toString().padStart(7, "0");
  if (trimTrailingZeros) {
    fraction = fraction.replace(/0+$/, "");
  }

  const sign = negative ? "-" : "";
  const amount =
    fraction.length > 0
      ? `${sign}${whole}.${fraction}`
      : `${sign}${whole}`;

  return includeSymbol ? `${amount} XLM` : amount;
}

export function formatTimestamp(
  timestamp: string | null | undefined,
  options: {
    timeZone?: string;
    locale?: string;
    includeTime?: boolean;
    emptyLabel?: string;
  } = {},
): string {
  const emptyLabel = options.emptyLabel ?? DEFAULT_EMPTY_LABEL;

  if (timestamp === null || timestamp === undefined) {
    return emptyLabel;
  }
  if (typeof timestamp !== "string") {
    throw new RangeError(
      "formatTimestamp: timestamp must be an unsigned decimal integer string.",
    );
  }
  if (!/^\d+$/.test(timestamp)) {
    throw new RangeError(
      "formatTimestamp: timestamp must be an unsigned decimal integer string.",
    );
  }

  const seconds = BigInt(timestamp);
  if (seconds === ZERO) {
    return emptyLabel;
  }
  if (seconds > MAX_DATE_TIMESTAMP_SECONDS) {
    throw new RangeError(
      "formatTimestamp: timestamp is outside the supported Date range.",
    );
  }

  const timeZone = options.timeZone ?? DEFAULT_TIMESTAMP_TIME_ZONE;
  const locale = options.locale ?? DEFAULT_TIMESTAMP_LOCALE;
  const includeTime = options.includeTime ?? true;

  validateTimeZone(timeZone);
  validateLocale(locale);

  const formatOptions: Intl.DateTimeFormatOptions = includeTime
    ? {
        timeZone,
        year: "numeric",
        month: "short",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      }
    : {
        timeZone,
        year: "numeric",
        month: "short",
        day: "2-digit",
      };

  const date = new Date(Number(seconds) * 1000);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(
      "formatTimestamp: timestamp is outside the supported Date range.",
    );
  }

  return new Intl.DateTimeFormat(locale, formatOptions).format(date);
}

export function shortenAddress(
  address: string,
  options: {
    leading?: number;
    trailing?: number;
  } = {},
): string {
  if (typeof address !== "string") {
    throw new TypeError("shortenAddress: address must be a string.");
  }

  const leading =
    options.leading === undefined ? DEFAULT_ADDRESS_LEADING : options.leading;
  const trailing =
    options.trailing === undefined
      ? DEFAULT_ADDRESS_TRAILING
      : options.trailing;

  if (!Number.isInteger(leading) || leading < 0) {
    throw new RangeError(
      "shortenAddress: leading must be a non-negative integer.",
    );
  }
  if (!Number.isInteger(trailing) || trailing < 0) {
    throw new RangeError(
      "shortenAddress: trailing must be a non-negative integer.",
    );
  }

  if (address.length === 0 || address.length <= UNCHANGED_ADDRESS_LENGTH) {
    return address;
  }
  if (leading + trailing >= address.length) {
    return address;
  }

  const start = leading > 0 ? address.slice(0, leading) : "";
  const end = trailing > 0 ? address.slice(-trailing) : "";
  return `${start}...${end}`;
}
