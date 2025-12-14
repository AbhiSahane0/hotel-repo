// import express from "express";
// import multer from "multer";
// import cors from "cors";
// import fs from "fs";
// import path from "path";
// import { fileURLToPath } from "url";
// import { execSync } from "child_process";

// const __filename = fileURLToPath(import.meta.url);
// const __dirname = path.dirname(__filename);

// const app = express();
// app.use(cors());

// // ================= MULTER =================
// const upload = multer({ dest: path.join(__dirname, "uploads") });

// // Accept any field name (PDF)
// app.use((req, res, next) => {
//   upload.any()(req, res, (err) => {
//     if (err) return res.status(400).json({ error: err.message });
//     req.file = req.files && req.files[0];
//     next();
//   });
// });

// // ================= DATE UTILITIES =================

// function normalizeDate(raw) {
//   if (!raw) return null;
//   const str = String(raw).trim();
//   if (!str) return null;

//   const slashPattern = /(\d{1,2})\/(\d{1,2})\/(\d{4})/;
//   const dashPattern = /(\d{1,2})-([A-Za-z]{3})-(\d{4})/;

//   let match = str.match(slashPattern);
//   if (match) {
//     const [_, d, m, y] = match;
//     return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
//   }

//   match = str.match(dashPattern);
//   if (match) {
//     const monthMap = {
//       Jan: "01",
//       Feb: "02",
//       Mar: "03",
//       Apr: "04",
//       May: "05",
//       Jun: "06",
//       Jul: "07",
//       Aug: "08",
//       Sep: "09",
//       Oct: "10",
//       Nov: "11",
//       Dec: "12",
//     };
//     return `${match[3]}-${monthMap[match[2]]}-${match[1].padStart(2, "0")}`;
//   }

//   return null;
// }

// function extractAmount(text) {
//   const patterns = [
//     /[€â¬]\s*(\d{1,3}(?:,\d{3})*\.\d{2})/g,
//     /(\d{1,3}(?:,\d{3})*\.\d{2})/g,
//   ];

//   for (const p of patterns) {
//     const m = text.match(p);
//     if (m?.length) {
//       const num = parseFloat(m[0].replace(/[€â¬,\s]/g, ""));
//       if (!isNaN(num) && num > 0) return num;
//     }
//   }
//   return null;
// }

// // ================= SUPPLIER =================

// function extractSupplierFromFilename(filename) {
//   let name = filename.replace(/\.pdf$/i, "").replace(/^tabula-?/i, "");

//   const patterns = [
//     /-\s*([A-Z][A-Za-z\s]+?)\s*-/,
//     /-\s*([A-Z][A-Za-z\s]+?)\s+statement/i,
//     /^([A-Z][A-Za-z\s]+?)\s*-/,
//   ];

//   for (const p of patterns) {
//     const m = name.match(p);
//     if (m) return m[1].trim();
//   }

//   return name.trim() || "Unknown Supplier";
// }

// // ================= CSV PARSER (CONCATENATED) =================

// function parseCSV(csvText, filename) {
//   const lines = csvText
//     .split("\n")
//     .map((l) => l.trim())
//     .filter(Boolean);
//   if (lines.length < 2) return [];

//   const supplier = extractSupplierFromFilename(filename);
//   const transactions = [];

//   for (const line of lines) {
//     const lower = line.toLowerCase();

//     // ✅ skip page headers (Page 2, Page 3…)
//     if (/^page\s+\d+/i.test(lower)) continue;

//     // ✅ real document footer → stop
//     if (
//       lower.includes("total") ||
//       lower.includes("amount due") ||
//       lower.includes("thank you") ||
//       lower.includes("aged")
//     )
//       break;

//     if (/date.*debit|date.*amount|reference.*description/i.test(lower))
//       continue;

//     const date = normalizeDate(line);
//     const amount = extractAmount(line);

//     if (!date || !amount) continue;
//     if (lower.includes("credit") && !lower.includes("balance")) continue;

//     transactions.push({ date, supplier, amount });
//   }

//   return transactions;
// }

// // ================= CSV PARSER (COLUMNS) =================

// function parseCSVWithColumns(csvText, filename) {
//   const lines = csvText
//     .split("\n")
//     .map((l) => l.trim())
//     .filter(Boolean);
//   if (lines.length < 2) return [];

//   const supplier = extractSupplierFromFilename(filename);

//   let headerIdx = -1;
//   let dateColIdx = -1;
//   let debitColIdx = -1;

//   for (let i = 0; i < Math.min(lines.length, 50); i++) {
//     const cells = lines[i].split(",").map((c) => c.toLowerCase());
//     if (
//       cells.some((c) => c.includes("date")) &&
//       cells.some((c) => c.includes("debit") || c.includes("amount"))
//     ) {
//       headerIdx = i;
//       dateColIdx = cells.findIndex((c) => c.includes("date"));
//       debitColIdx = cells.findIndex(
//         (c) => c.includes("debit") || c.includes("amount")
//       );
//       break;
//     }
//   }

//   if (headerIdx === -1) return parseCSV(csvText, filename);

//   const transactions = [];

//   for (let i = headerIdx + 1; i < lines.length; i++) {
//     const line = lines[i];
//     const lower = line.toLowerCase();

//     // ✅ skip page headers
//     if (/^page\s+\d+/i.test(lower)) continue;

//     // ✅ real footer → stop
//     if (
//       lower.includes("total") ||
//       lower.includes("amount due") ||
//       lower.includes("thank you") ||
//       lower.includes("aged")
//     )
//       break;

//     const cells = line.split(",");
//     const date = normalizeDate(cells[dateColIdx]);
//     const amount = extractAmount(cells[debitColIdx]);

//     if (!date || !amount) continue;
//     if (lower.includes("credit") && !lower.includes("balance")) continue;

//     transactions.push({ date, supplier, amount });
//   }

//   return transactions;
// }

// // ================= ROUTE =================

// app.post("/convert", (req, res) => {
//   if (!req.file) return res.status(400).json({ error: "No file uploaded" });

//   const pdfPath = req.file.path;
//   const filename = req.file.originalname;
//   const csvPath = path.join(__dirname, "uploads", `tabula-${Date.now()}.csv`);

//   try {
//     const command = `java -jar "${path.join(
//       __dirname,
//       "tabula/tabula.jar"
//     )}" --pages all --guess --format CSV "${pdfPath}" > "${csvPath}"`;

//     execSync(command);

//     const csvText = fs.readFileSync(csvPath, "utf8");
//     const transactions = parseCSVWithColumns(csvText, filename);

//     fs.unlinkSync(pdfPath);
//     fs.unlinkSync(csvPath);

//     res.json({
//       supplier:
//         transactions[0]?.supplier || extractSupplierFromFilename(filename),
//       count: transactions.length,
//       data: transactions,
//     });
//   } catch (err) {
//     if (fs.existsSync(pdfPath)) fs.unlinkSync(pdfPath);
//     if (fs.existsSync(csvPath)) fs.unlinkSync(csvPath);

//     res.status(500).json({
//       error: "PDF processing failed",
//       details: err.message,
//     });
//   }
// });

// // ================= START =================

// const PORT = 3000;
// app.listen(PORT, () => {
//   console.log(`🚀 Server running on http://localhost:${PORT}`);
//   console.log("📤 Upload PDF: POST /convert");
// });

import express from "express";
import multer from "multer";
import cors from "cors";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { execSync } from "child_process";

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

  const match = text.match(/-?\d{1,3}(?:,\d{3})*\.\d{2}/);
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

    const date = normalizeDate(cells[dateIdx]);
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
app.post("/convert", (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });

  const pdfPath = req.file.path;
  const csvPath = path.join(__dirname, "uploads", `tabula-${Date.now()}.csv`);
  const filename = req.file.originalname;

  try {
    // ADD -Djava.awt.headless=true to prevent Java from creating GUI windows
    const cmd = `java -Djava.awt.headless=true -jar "${path.join(
      __dirname,
      "tabula/tabula.jar"
    )}" --pages all --guess --format CSV "${pdfPath}" > "${csvPath}"`;

    execSync(cmd, { windowsHide: true }); // Also hide window on Windows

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
