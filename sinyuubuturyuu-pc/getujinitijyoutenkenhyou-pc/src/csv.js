export function parseCsv(text, { strict = false, includeEmptyRows = false } = {}) {
  const rows = [];
  let row = [];
  let value = "";
  let inQuotes = false;
  let closedQuote = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];

    if (inQuotes) {
      if (char === "\"") {
        if (text[index + 1] === "\"") {
          value += "\"";
          index += 1;
        } else {
          inQuotes = false;
          closedQuote = true;
        }
      } else {
        value += char;
      }
      continue;
    }

    if (strict && ((closedQuote && ![",", "\r", "\n"].includes(char)) || (char === "\"" && value))) {
      throw new Error(`CSVの引用符の位置が不正です（レコード ${rows.length + 1}）`);
    }

    if (char === "\"") {
      inQuotes = true;
      continue;
    }

    if (char === ",") {
      row.push(value);
      value = "";
      closedQuote = false;
      continue;
    }

    if (char === "\r" || char === "\n") {
      row.push(value);
      rows.push(row);
      row = [];
      value = "";
      closedQuote = false;
      if (char === "\r" && text[index + 1] === "\n") {
        index += 1;
      }
      continue;
    }

    value += char;
  }

  if (inQuotes) {
    throw new Error("CSVの引用符が閉じられていません");
  }

  if (value || row.length) {
    row.push(value);
    rows.push(row);
  }

  return includeEmptyRows ? rows : rows.filter((csvRow) => csvRow.some((cell) => cell !== ""));
}
