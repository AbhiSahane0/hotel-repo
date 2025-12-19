import express from "express";
import multer from "multer";
import cors from "cors";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

import { exec } from "child_process";
import { promisify } from "util";

const execAsync = promisify(exec);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(cors());

// ================= MULTER =================
const upload = multer({ dest: path.join(__dirname, "uploads") });

// Accept any field name
app.use((req, res, next) => {
  upload.any()(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    req.file = req.files && req.files[0];
    next();
  });
});

// ================= DATE =================
function normalizeDate(raw) {
  if (typeof raw !== "string") return null;
  const str = raw.trim();

  const slash = str.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  if (slash) return `${slash[3]}-${slash[2]}-${slash[1]}`;

  const dash = str.match(/(\d{2})-([A-Za-z]{3})-(\d{4})/);
  if (dash) {
    const map = {
      Jan: "01",
      Feb: "02",
      Mar: "03",
      Apr: "04",
      May: "05",
      Jun: "06",
      Jul: "07",
      Aug: "08",
      Sep: "09",
      Oct: "10",
      Nov: "11",
      Dec: "12",
    };
    return `${dash[3]}-${map[dash[2]]}-${dash[1]}`;
  }

  return null;
}

// ================= AMOUNT (SAFE) =================
function extractAmount(text) {
  if (typeof text !== "string") return null;

  // Take only the last 2 CSV fields (Original + Unpaid)
  const tail = text.split(",").slice(-2).join(",");

  // SAME regex
  const match = tail.match(/-?\d{1,3}(?:,\d{3})*\.\d{2}/);

  if (!match) return null;

  const value = parseFloat(match[0].replace(/,/g, ""));
  if (isNaN(value) || value === 0) return null;

  return value;
}

// ================= REFERENCE EXTRACTION =================
function extractReference(line) {
  if (typeof line !== "string") return null;

  // Split by comma and check each cell
  const cells = line.split(",").map((c) => c.trim());

  for (const cell of cells) {
    // Skip empty cells
    if (!cell) continue;

    // Clean the cell first
    let cleanCell = cell.replace(/^["']|["']$/g, "").trim();

    // PRIORITY CHECK: If cell contains "date + space + number" pattern (e.g., "15-Aug-2025 2626108")
    // Extract ONLY the number part
    const dateWithRef = cleanCell.match(
      /\d{1,2}[-\/](Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[-\/]\d{4}\s+(\d+)/i
    );
    if (dateWithRef && dateWithRef[2]) {
      const refNum = dateWithRef[2];
      if (refNum.length >= 4) {
        return refNum;
      }
    }

    // Skip if it's a standalone date (both formats)
    if (normalizeDate(cleanCell)) continue;

    // Skip if it's an amount
    if (/^-?\d{1,3}(?:,\d{3})*\.\d{2}$/.test(cleanCell)) continue;

    // Skip if it contains month names but no number after (pure date)
    if (
      /(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/i.test(cleanCell) &&
      !/\s+\d+/.test(cleanCell)
    )
      continue;

    // Skip date patterns without trailing numbers
    if (/\d{2}[\/\-]\d{2}[\/\-]\d{4}$/.test(cleanCell)) continue;

    // Skip common column headers and keywords
    if (
      /^(debit|credit|balance|total|date|amount|description|type|status|paid|unpaid|due|reference|ref)/i.test(
        cleanCell
      )
    )
      continue;

    // Skip cells that are just small numbers (but not reference-like)
    if (/^\d+$/.test(cleanCell) && cell.length < 4) continue;

    // Look for reference-like patterns
    // 1. Pure numeric codes that are longer (likely reference numbers)
    const isLongNumber = /^\d{4,}$/.test(cleanCell);

    // 2. Contains mix of letters and numbers (like INV12345, REF-123, etc.)
    const hasLetters = /[A-Za-z]/.test(cleanCell);
    const hasNumbers = /\d/.test(cleanCell);
    const isAlphanumeric = hasLetters && hasNumbers;

    if (isLongNumber || isAlphanumeric) {
      // Additional validation: reasonable length
      if (cleanCell.length > 0 && cleanCell.length < 50) {
        return cleanCell;
      }
    }
  }

  return null;
}

// ================= SUPPLIER =================
function extractSupplierFromFilename(filename) {
  return (
    filename
      .replace(/\.pdf$/i, "")
      .replace(/^tabula-?/i, "")
      .trim() || "Unknown Supplier"
  );
}

// ================= CSV PARSER (CONCATENATED) =================
function parseCSV(csvText, filename) {
  const lines = csvText
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const supplier = extractSupplierFromFilename(filename);
  const data = [];

  for (const line of lines) {
    const lower = line.toLowerCase();

    if (/^page\s+\d+/i.test(lower)) continue;

    if (
      lower.includes("total") ||
      lower.includes("amount due") ||
      lower.includes("thank you") ||
      lower.includes("allocated")
    )
      break;

    const date = normalizeDate(line);
    console.log(line);
    const amount = extractAmount(line);
    const reference = extractReference(line);

    if (!date || !amount) continue;
    if (lower.includes("credit") && !lower.includes("balance")) continue;

    data.push({ date, supplier, amount, reference });
  }

  return data;
}

// ================= CSV PARSER (COLUMNS) =================
function parseCSVWithColumns(csvText, filename) {
  const lines = csvText
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const supplier = extractSupplierFromFilename(filename);

  let header = -1,
    dateIdx = -1,
    debitIdx = -1,
    refIdx = -1;

  for (let i = 0; i < Math.min(lines.length, 40); i++) {
    const cells = lines[i].split(",").map((c) => c.toLowerCase());
    if (
      cells.some((c) => c.includes("date")) &&
      cells.some((c) => c.includes("debit"))
    ) {
      header = i;
      dateIdx = cells.findIndex((c) => c.includes("date"));
      debitIdx = cells.findIndex((c) => c.includes("debit"));

      // Look for reference column
      refIdx = cells.findIndex(
        (c) =>
          c.includes("ref") || c.includes("reference") || c.includes("our ref")
      );

      break;
    }
  }

  if (header === -1) return parseCSV(csvText, filename);

  const data = [];

  for (let i = header + 1; i < lines.length; i++) {
    const line = lines[i];
    const lower = line.toLowerCase();

    if (/^page\s+\d+/i.test(lower)) continue;

    if (
      lower.includes("total") ||
      lower.includes("amount due") ||
      lower.includes("thank you") ||
      lower.includes("allocated")
    )
      break;

    const cells = line.split(",");
    console.log(line);

    const date = normalizeDate(cells[dateIdx]);
    const amount = extractAmount(cells[debitIdx]);

    // Extract reference from specific column or fallback to line search
    let reference = null;
    if (refIdx !== -1 && cells[refIdx]) {
      let refCell = cells[refIdx].replace(/^["']|["']$/g, "").trim();

      // Check if this cell contains date+reference pattern (e.g., "15-Aug-2025 2626108")
      const dateRefPattern = refCell.match(
        /\d{1,2}[-\/](Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[-\/]\d{4}\s+(\d+)/i
      );
      if (dateRefPattern && dateRefPattern[2]) {
        reference = dateRefPattern[2];
      } else if (
        refCell &&
        !/\d{1,2}[-\/](Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[-\/]\d{4}/i.test(
          refCell
        )
      ) {
        // Use the cell value if it doesn't contain a date pattern
        reference = refCell;
      }
    }

    // Fallback to line search if no reference found from column
    if (!reference) {
      reference = extractReference(line);
    }

    if (!date || !amount) continue;
    if (lower.includes("credit") && !lower.includes("balance")) continue;

    data.push({ date, supplier, amount, reference });
  }

  return data;
}

function formatDateDDMMYYYY(isoDate) {
  if (!isoDate) return null;
  const [y, m, d] = isoDate.split("-");
  return `${d}/${m}/${y}`;
}

// ================= ROUTE =================
app.post("/convert", async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });

  const pdfPath = req.file.path;
  const csvPath = path.join(__dirname, "uploads", `tabula-${Date.now()}.csv`);
  const filename = req.file.originalname;

  try {
    const cmd = `java -Djava.awt.headless=true -jar "${path.join(
      __dirname,
      "tabula/tabula.jar"
    )}" --pages all --guess --format CSV "${pdfPath}" > "${csvPath}"`;

    await execAsync(cmd, { windowsHide: true });

    const csvText = fs.readFileSync(csvPath, "utf8");
    const data = parseCSVWithColumns(csvText, filename);

    const formattedData = data.map((row) => ({
      ...row,
      date: formatDateDDMMYYYY(row.date),
    }));

    fs.unlinkSync(pdfPath);
    fs.unlinkSync(csvPath);

    res.json({
      supplier:
        formattedData[0]?.supplier || extractSupplierFromFilename(filename),
      count: formattedData.length,
      data: formattedData,
    });
  } catch (err) {
    if (fs.existsSync(pdfPath)) fs.unlinkSync(pdfPath);
    if (fs.existsSync(csvPath)) fs.unlinkSync(csvPath);

    res.status(500).json({
      error: "PDF processing failed",
      details: err.message,
    });
  }
});

// ================= START =================
app.listen(3000, () => {
  console.log("🚀 Server running on http://localhost:3000");
  console.log("📤 POST /convert (PDF)");
});
