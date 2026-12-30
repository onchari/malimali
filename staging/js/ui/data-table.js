// The one table used by every list and report: search, filters, dates, sorting,
// pages, totals, CSV and printing. On phones each row becomes a card.

import { escapeHtml, fmt, fmtN, todayDateStr, jsArg } from "../core/format.js?build=3d98d81207b7";
import { downloadCsv } from "../core/csv.js?build=3d98d81207b7";
import { _historyFilterRange } from "../sales/history-range.js?build=3d98d81207b7";
import { printDocument } from "./print.js?build=3d98d81207b7";

const PAGE_SIZE = 20;
const tableStates = new Map(); // key -> what the user searched, sorted and filtered
const openTables = new Map(); // key -> { box, config }

const PERIODS = [
  ["all", "All dates"],
  ["today", "Today"],
  ["yesterday", "Yesterday"],
  ["week", "This week"],
  ["month", "This month"],
  ["prev_month", "Last month"],
  ["custom", "Custom dates"],
];

function tableState(key, config) {
  if (!tableStates.has(key))
    tableStates.set(key, { search: "", sort: config.sort || null, page: 0, filters: {}, period: config.period || "all", from: "", to: "" });
  return tableStates.get(key);
}

/** The dates chosen above a table, for reports that must add up before listing. */
export function tablePeriod(key, fallback = "month") {
  const state = tableStates.get(key);
  const range = _historyFilterRange(state?.period || fallback, todayDateStr(), state?.from || "", state?.to || "");
  return { from: range.from || "", to: range.to || "9999-12-31" };
}

const cellText = (column, row) => {
  const value = column.value(row);
  if (value == null || value === "") return "";
  if (column.type === "money") return fmt(value);
  if (column.type === "number") return fmtN(value);
  if (column.type === "date") return tableDate(value);
  return String(value);
};

export function tableDate(value) {
  const date = new Date(String(value).length === 10 ? value + "T12:00:00Z" : value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString("en-GB", { timeZone: "Africa/Nairobi", day: "2-digit", month: "short", year: "numeric" });
}

function visibleRows(config, state) {
  const words = state.search.toLowerCase().split(/\s+/).filter(Boolean);
  let rows = config.rows;
  if (config.date && !config.ownDates) {
    const range = _historyFilterRange(state.period, todayDateStr(), state.from, state.to);
    if (range.from)
      rows = rows.filter((row) => {
        const date = String(config.date(row) || "").slice(0, 10);
        return date >= range.from && date <= range.to;
      });
  }
  for (const filter of config.filters || []) {
    const chosen = state.filters[filter.key];
    if (chosen) rows = rows.filter((row) => String(filter.value(row) ?? "") === chosen);
  }
  if (words.length)
    rows = rows.filter((row) => {
      const text = config.columns.map((column) => cellText(column, row)).join(" ").toLowerCase();
      return words.every((word) => text.includes(word));
    });
  const column = state.sort && config.columns.find((entry) => entry.key === state.sort.key);
  if (column) {
    const sortKey = (row) => (column.sortValue || column.value)(row) ?? "";
    rows = [...rows].sort((a, b) => {
      const [left, right] = [sortKey(a), sortKey(b)];
      const order =
        typeof left === "number" && typeof right === "number"
          ? left - right
          : String(left).localeCompare(String(right), undefined, { numeric: true });
      return order * state.sort.dir;
    });
  }
  return rows;
}

const totalOf = (column, rows) =>
  rows.reduce((sum, row) => sum + (Number(column.value(row)) || 0), 0);

/**
 * config: { rows, columns: [{ key, label, type, value(row), html(row), total, sortValue }],
 *   date(row), filters: [{ key, label, value(row), text(value) }], open: "fnName",
 *   actions(row) => html, empty: { icon, title, note, button }, title, sort, period,
 *   ownDates, onPeriod }
 */
export function renderDataTable(box, key, config) {
  openTables.set(key, { box, config });
  const state = tableState(key, config);
  box.innerHTML = `<div class="card table-card">
    <div class="table-tools">
      <div class="search-wrap"><i class="fa-solid fa-magnifying-glass s-icon" aria-hidden="true"></i>
        <input class="search-input" type="search" placeholder="${escapeHtml(config.searchHint || "Search")}" aria-label="Search this list" value="${escapeHtml(state.search)}" data-input="tableSearch('${key}', this.value)" /></div>
      ${
        config.date || config.ownDates
          ? `<select aria-label="Dates" data-change="tableChoosePeriod('${key}', this.value)">${PERIODS.map(([value, text]) => `<option value="${value}"${state.period === value ? " selected" : ""}>${text}</option>`).join("")}</select>`
          : ""
      }
      ${(config.filters || [])
        .map((filter) => {
          const values = [...new Set(config.rows.map((row) => String(filter.value(row) ?? "")))].filter(Boolean).sort();
          return `<select aria-label="${escapeHtml(filter.label)}" data-change="tableFilter('${key}', '${filter.key}', this.value)"><option value="">${escapeHtml(filter.label)}: all</option>${values
            .map((value) => `<option value="${escapeHtml(value)}"${state.filters[filter.key] === value ? " selected" : ""}>${escapeHtml(filter.text ? filter.text(value) : value)}</option>`)
            .join("")}</select>`;
        })
        .join("")}
      <div class="table-exports">
        <button type="button" class="icon-btn" data-click="tableCsv('${key}')" aria-label="Download as a spreadsheet file" title="Download (CSV)"><i class="fa-solid fa-file-csv" aria-hidden="true"></i></button>
        <button type="button" class="icon-btn" data-click="tablePrint('${key}')" aria-label="Print or save as PDF" title="Print or save as PDF"><i class="fa-solid fa-print" aria-hidden="true"></i></button>
      </div>
      ${
        state.period === "custom" && (config.date || config.ownDates)
          ? `<div class="table-dates"><label>From <input type="date" value="${state.from}" data-change="tableCustomDates('${key}', 'from', this.value)" /></label><label>To <input type="date" value="${state.to}" data-change="tableCustomDates('${key}', 'to', this.value)" /></label></div>`
          : ""
      }
    </div>
    <div data-table-body></div></div>`;
  drawTable(key);
}

function drawTable(key) {
  const { box, config } = openTables.get(key);
  const state = tableStates.get(key);
  const body = box.querySelector("[data-table-body]");
  if (!body) return;
  const rows = visibleRows(config, state);
  if (!rows.length) {
    const narrowed = config.rows.length > 0;
    const empty = config.empty || {};
    body.innerHTML = `<div class="empty-state"><i class="fa-solid fa-${narrowed ? "magnifying-glass" : empty.icon || "folder-open"}" aria-hidden="true"></i>
      <strong>${escapeHtml(narrowed ? "Nothing matches" : empty.title || "Nothing here yet")}</strong>
      <span>${escapeHtml(narrowed ? "Try another search, filter or date." : empty.note || "")}</span></div>`;
    return;
  }
  const pages = Math.ceil(rows.length / PAGE_SIZE);
  state.page = Math.min(state.page, pages - 1);
  const start = state.page * PAGE_SIZE;
  const shown = rows.slice(start, start + PAGE_SIZE);
  const cls = (column) => (column.type === "money" || column.type === "number" ? ' class="num"' : "");
  const hasTotals = config.columns.some((column) => column.total);
  body.innerHTML = `<div class="table-scroll"><table class="data-table">
    <thead><tr>${config.columns
      .map((column) => {
        const active = state.sort?.key === column.key;
        return `<th scope="col"${cls(column)} aria-sort="${active ? (state.sort.dir === 1 ? "ascending" : "descending") : "none"}"><button type="button" data-click="tableSort('${key}', '${column.key}')">${escapeHtml(column.label)}<i class="fa-solid fa-${active ? (state.sort.dir === 1 ? "arrow-up" : "arrow-down") : "sort"}" aria-hidden="true"></i></button></th>`;
      })
      .join("")}${config.actions ? '<th scope="col"><span class="is-screen-reader-only">Actions</span></th>' : ""}</tr></thead>
    <tbody>${shown
      .map(
        (row) =>
          `<tr${config.open ? ` class="is-link" tabindex="0" data-row="${config.open}(${jsArg(row.id)})" data-enter="${config.open}(${jsArg(row.id)})"` : ""}>${config.columns
            .map((column) => `<td${cls(column)} data-label="${escapeHtml(column.label)}">${column.html ? column.html(row) : escapeHtml(cellText(column, row)) || '<span class="is-blank">-</span>'}</td>`)
            .join("")}${config.actions ? `<td class="row-actions">${config.actions(row)}</td>` : ""}</tr>`,
      )
      .join("")}</tbody>
    ${
      hasTotals
        ? `<tfoot><tr>${config.columns
            .map((column, i) => `<td${cls(column)} data-label="${escapeHtml(column.label)}">${column.total ? escapeHtml(cellText({ ...column, value: () => totalOf(column, rows) }, {})) : i === 0 ? "Total" : ""}</td>`)
            .join("")}${config.actions ? "<td></td>" : ""}</tr></tfoot>`
        : ""
    }</table></div>
    <div class="table-pages"><span>${fmtN(start + 1)}–${fmtN(start + shown.length)} of ${fmtN(rows.length)}</span>
      <button type="button" class="icon-btn" data-click="tablePage('${key}', -1)" aria-label="Previous page"${state.page === 0 ? " disabled" : ""}><i class="fa-solid fa-chevron-left" aria-hidden="true"></i></button>
      <button type="button" class="icon-btn" data-click="tablePage('${key}', 1)" aria-label="Next page"${state.page >= pages - 1 ? " disabled" : ""}><i class="fa-solid fa-chevron-right" aria-hidden="true"></i></button></div>`;
}

function changeTable(key, change, redraw = false) {
  const state = tableStates.get(key);
  state.page = 0;
  change(state);
  const { box, config } = openTables.get(key);
  if (redraw && config.onPeriod) config.onPeriod();
  else if (redraw) renderDataTable(box, key, config);
  else drawTable(key);
}

function exportRows(key) {
  const { config } = openTables.get(key);
  const rows = visibleRows(config, tableStates.get(key));
  const name = config.title || "MaliMali list";
  return { config, rows, name };
}

Object.assign(window, {
  tableSearch: (key, value) => changeTable(key, (state) => { state.search = value; }),
  tableFilter: (key, filter, value) => changeTable(key, (state) => { state.filters[filter] = value; }),
  tableChoosePeriod: (key, value) => changeTable(key, (state) => { state.period = value; }, true),
  tableCustomDates: (key, end, value) => changeTable(key, (state) => { state[end] = value; }, true),
  tablePage: (key, step) => { tableStates.get(key).page += step; drawTable(key); },
  tableSort: (key, column) =>
    changeTable(key, (state) => { state.sort = { key: column, dir: state.sort?.key === column ? -state.sort.dir : 1 }; }),
  tableCsv(key) {
    const { config, rows, name } = exportRows(key);
    downloadCsv(name.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + todayDateStr() + ".csv", [
      config.columns.map((column) => column.label),
      ...rows.map((row) => config.columns.map((column) => (column.type === "date" ? tableDate(column.value(row) || "") : (column.value(row) ?? "")))),
    ]);
  },
  tablePrint(key) {
    const { config, rows, name } = exportRows(key);
    const cells = (row) => config.columns.map((column) => `<td${column.type === "money" || column.type === "number" ? ' class="num"' : ""}>${escapeHtml(cellText(column, row))}</td>`).join("");
    printDocument(
      `<h1>${escapeHtml(name)}</h1><p>${escapeHtml(tableDate(todayDateStr()))} · ${fmtN(rows.length)} rows</p><table><thead><tr>${config.columns.map((column) => `<th>${escapeHtml(column.label)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${cells(row)}</tr>`).join("")}</tbody></table>`,
    );
  },
});
