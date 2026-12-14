const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const workflow = fs.readFileSync(
  path.join(__dirname, "..", ".github", "workflows", "publish-staging.yml"),
  "utf8",
);

test("template updates publish beneath staging without staging production files", () => {
  assert.match(workflow, /- dreams-pos-main\/\*\*/);
  assert.match(
    workflow,
    /cp -R source\/dreams-pos-main\/\. site\/staging\//,
  );
  assert.match(workflow, /rm -rf site\/staging\/dreams-pos-main/);
  assert.match(workflow, /git add staging\//);
});
