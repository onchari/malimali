function fmtN(n) {
  return Number(n || 0).toLocaleString();
}

function escapeHtml(s) {
  if (s == null) return "";
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitiseCode(raw) {
  return (raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\-.]/g, "");
}

function fmt(n) {
  const cur = typeof currency !== "undefined" ? currency : "KES";
  const val = parseFloat(n) || 0;
  return (
    cur +
    " " +
    val.toLocaleString("en-KE", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    })
  );
}
