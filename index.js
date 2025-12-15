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
// function extractAmount(text) {
//   if (typeof text !== "string") return null;
//   // console.log(text);

//   const match = text.match(/-?\d{1,3}(?:,\d{3})*\.\d{2}/);
//   // const match = text.match(/,(\"?-?\d+(?:,\d{3})*\.\d{2}\"?)$/);

//   if (!match) return null;

//   const value = parseFloat(match[0].replace(/,/g, ""));
//   if (isNaN(value) || value === 0) return null;
//   // console.log(value);
//   console.log(value);
//   return value;
// }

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
    // console.log("line");
    console.log(line);
    const amount = extractAmount(line);

    if (!date || !amount) continue;
    if (lower.includes("credit") && !lower.includes("balance")) continue;

    data.push({ date, supplier, amount });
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
    debitIdx = -1;

  for (let i = 0; i < Math.min(lines.length, 40); i++) {
    const cells = lines[i].split(",").map((c) => c.toLowerCase());
    if (
      cells.some((c) => c.includes("date")) &&
      cells.some((c) => c.includes("debit"))
    ) {
      header = i;
      dateIdx = cells.findIndex((c) => c.includes("date"));
      debitIdx = cells.findIndex((c) => c.includes("debit"));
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
    // console.log(cells[debitIdx]);
    const amount = extractAmount(cells[debitIdx]);

    if (!date || !amount) continue;
    if (lower.includes("credit") && !lower.includes("balance")) continue;

    data.push({ date, supplier, amount });
  }

  return data;
}

function formatDateDDMMYYYY(isoDate) {
  if (!isoDate) return null;
  const [y, m, d] = isoDate.split("-");
  return `${d}/${m}/${y}`;
}

// ================= ROUTE =================
// ================= ROUTE =================
app.post("/convert", async (req, res) => {
  // Add async here
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });

  const pdfPath = req.file.path;
  const csvPath = path.join(__dirname, "uploads", `tabula-${Date.now()}.csv`);
  const filename = req.file.originalname;

  try {
    const cmd = `java -Djava.awt.headless=true -jar "${path.join(
      __dirname,
      "tabula/tabula.jar"
    )}" --pages all --guess --format CSV "${pdfPath}" > "${csvPath}"`;

    // Use await instead of execSync
    await execAsync(cmd, { windowsHide: true });

    const csvText = fs.readFileSync(csvPath, "utf8");
    // console.log(csvText);
    const data = parseCSVWithColumns(csvText, filename);

    // console.log(data);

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
