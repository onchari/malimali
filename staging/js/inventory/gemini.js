// Sends requests to Google's Gemini AI.

// Google retires models every few months, so newer ones are tried first and a
// retired one (404) falls through to the next.
const MODELS = ["gemini-flash-latest", "gemini-3.8-flash", "gemini-3.6-flash", "gemini-2.5-flash"];

/** Returns the reply text. `body` is a generateContent request. */
export async function askGemini(key, body) {
  let message = "";
  for (const model of MODELS) {
    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(body),
      },
    );
    const data = await response.json().catch(() => ({}));
    if (response.ok && !data.error)
      return (data.candidates?.[0]?.content?.parts || [])
        .filter((part) => !part.thought)
        .map((part) => part.text || "")
        .join("");
    message = data.error?.message || "Gemini request failed (HTTP " + response.status + ")";
    if (response.status !== 404) break;
  }
  throw new Error(message);
}
