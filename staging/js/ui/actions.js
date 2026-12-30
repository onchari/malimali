// Runs what a button or field names in the HTML: data-click="openSheet(5)".
//
// The security policy does not let the page run code that is written in the
// HTML, so text that slips in from a product name or an answer from outside can
// never run either. Here only named functions of the app can be called, with
// plain values:
//   "text"  'text'  12  true  false  null     as they are
//   this  event  this.value  this.checked     of the element
//   #some-id                                  the value of that field
//
// data-click, data-change, data-input, data-keydown, data-focus, data-submit
// data-enter   Enter on the element itself (or Space, when it is not a field)
// data-row     a tap on a row, except on a button, link or field inside it

const CALL = /\s*(event\.stopPropagation|event\.preventDefault|\w+)\(((?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^"'()])*)\)\s*(?:;|$)\s*/y;
const VALUE = /\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^,"']+?)\s*(?:,|$)/y;
const known = new Map();

function readValues(text) {
  const values = [];
  VALUE.lastIndex = 0;
  while (VALUE.lastIndex < text.length && text.trim()) {
    const match = VALUE.exec(text);
    if (!match) throw new Error("Cannot read the values: " + text);
    values.push(match[1]);
  }
  return values;
}

/** "a(1); b('x')" as [["a", ["1"]], ["b", ["'x'"]]]. */
export function readCalls(text) {
  if (known.has(text)) return known.get(text);
  const calls = [];
  CALL.lastIndex = 0;
  while (CALL.lastIndex < text.trimEnd().length) {
    const match = CALL.exec(text);
    if (!match) throw new Error("Cannot read the action: " + text);
    calls.push([match[1], readValues(match[2])]);
  }
  if (known.size > 2000) known.clear();
  known.set(text, calls);
  return calls;
}

function valueOf(word, element, event) {
  if (word[0] === '"') return JSON.parse(word);
  if (word[0] === "'") return word.slice(1, -1).replace(/\\(.)/g, "$1");
  if (word[0] === "#") return document.getElementById(word.slice(1))?.value;
  if (/^-?\d+(\.\d+)?$/.test(word)) return Number(word);
  switch (word) {
    case "true": return true;
    case "false": return false;
    case "null": return null;
    case "undefined": return undefined;
    case "this": return element;
    case "event": return event;
    case "this.value": return element.value;
    case "this.checked": return element.checked;
    case "!this.checked": return !element.checked;
    default: throw new Error("Unknown value in an action: " + word);
  }
}

function run(text, element, event, stop) {
  for (const [name, values] of readCalls(text)) {
    if (name === "event.stopPropagation") stop();
    else if (name === "event.preventDefault") event.preventDefault();
    else if (Object.hasOwn(window, name) && typeof window[name] === "function") window[name](...values.map((word) => valueOf(word, element, event)));
    else throw new Error("Unknown action: " + name);
  }
}

const isField = (element) => /^(INPUT|SELECT|TEXTAREA)$/.test(element.tagName);

function actionFor(element, event) {
  const { dataset } = element;
  if (!dataset) return undefined;
  if (event.type === "click" && dataset.row && !event.target.closest("button, a, input, select, label")) return dataset.row;
  if (event.type === "keydown" && dataset.enter && event.target === element && (event.key === "Enter" || (event.key === " " && !isField(element)))) {
    if (!isField(element)) event.preventDefault();
    return dataset.enter;
  }
  return dataset[event.type === "focusin" ? "focus" : event.type];
}

/** From the element that was touched outwards, as the browser does it. */
function handle(event) {
  let stopped = false;
  for (const element of event.composedPath()) {
    if (stopped || element === document) return;
    const text = actionFor(element, event);
    if (event.type === "submit" && text != null) event.preventDefault();
    if (!text) continue;
    try {
      run(text, element, event, () => (stopped = true));
    } catch (error) {
      console.error("[action]", error);
      setTimeout(() => {
        throw error; // Reported like any other fault.
      });
    }
  }
}
for (const type of ["click", "change", "input", "keydown", "submit", "focusin"]) document.addEventListener(type, handle);
