// The app's own yes-or-no question. It opens above everything else, so it can
// be asked from inside a form, and it answers "no" to Escape, Back and a tap
// beside it.

const VERBS = "Sell|Save|Use|Replace|Delete|Remove|Archive|Discard|Cancel|Clear|Undo|Reset|Sign|Uninstall|Revert|Move|Take|Record|Leave";
const LOSES = /^(Replace|Delete|Remove|Archive|Discard|Clear|Reset|Uninstall)/;

/**
 * Splits a message in the question and what explains it. The question is the
 * first line, or the last line when only that one asks something.
 */
export function readQuestion(message) {
  const lines = String(message).split("\n").map((line) => line.trim()).filter(Boolean);
  const at = lines[0]?.includes("?") || !lines.at(-1)?.endsWith("?") ? 0 : lines.length - 1;
  return { question: lines[at] || "", rest: lines.filter((_line, i) => i !== at) };
}

/** What the "yes" button says: the question itself when it is short, or its verb. */
export function yesText(question) {
  const asked = question.split(/(?<=[.!:])\s+/).at(-1);
  if (new RegExp(`^(${VERBS})\\b[^"]{0,18}\\?$`).test(asked)) return asked.slice(0, -1);
  return asked.match(new RegExp(`^(${VERBS})\\b`))?.[1].replace(/^Sign$/, "Sign out") || "Yes";
}

let answerOpen = null;
export const questionIsOpen = () => !!answerOpen;
/** Answer the open question with "no". */
export const refuseQuestion = () => answerOpen?.(false);

/**
 * Resolves true or false. `message` is a question, with lines that explain it. The buttons say what happens, unless `yes` and `no` are given.
 */
export function askYesNo(message, { yes = yesText(readQuestion(message).question), no = /^(Cancel|Leave)/.test(yes) ? "Go back" : "Cancel", danger = LOSES.test(yes) } = {}) {
  answerOpen?.(false);
  if (document.body.hasAttribute("data-locked")) return Promise.resolve(false);
  const { question, rest } = readQuestion(message);
  return new Promise((resolve) => {
    const box = document.createElement("dialog");
    box.className = "ask-box";
    box.setAttribute("aria-labelledby", "ask-question");
    const title = document.createElement("h2");
    title.id = "ask-question";
    title.textContent = question;
    box.append(title);
    for (const line of rest) {
      const text = document.createElement("p");
      text.textContent = line;
      box.append(text);
    }
    const actions = document.createElement("div");
    actions.className = "form-actions";
    const before = document.activeElement;
    const answer = (value) => {
      if (answerOpen !== answer) return;
      answerOpen = null;
      box.close();
      box.remove();
      if (before?.isConnected) before.focus?.({ preventScroll: true });
      resolve(value);
    };
    answerOpen = answer;
    for (const [text, value, look] of [[no, false, ""], [yes, true, danger ? " btn-danger" : " btn-filled"]]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn" + look;
      button.textContent = text;
      button.addEventListener("click", () => answer(value));
      actions.append(button);
    }
    box.append(actions);
    box.addEventListener("cancel", (event) => {
      event.preventDefault();
      answer(false);
    });
    box.addEventListener("click", (event) => event.target === box && answer(false));
    document.body.append(box);
    box.showModal();
  });
}
