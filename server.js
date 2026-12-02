import express from "express";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 10000;

// 1. በ public ፎልደር ውስጥ ያሉትን ፋይሎች ሁሉ ማገልገል (CSS, JS, ፎቶዎች)
app.use(express.static(path.join(__dirname, "public")));

// 2. ወደ ዋናው ገጽ (/) ሲመጡ index.html እንዲከፈት ማድረግ
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// 3. ወደ /admin ሲመጡ admin.html እንዲከፈት ማድረግ
app.get("/admin", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "admin.html"));
});

// ሰርቨሩን ማስጀመር
app.listen(PORT, "0.0.0.0", () => {
  console.log(`✅ Server is running on port ${PORT}`);
});