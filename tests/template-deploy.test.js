const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const workflow = fs.readFileSync(
  path.join(__dirname, "..", ".github", "workflows", "publish-staging.yml"),
  "utf8",
);
const stagingIndex = fs.readFileSync(
  path.join(__dirname, "..", "staging", "index.html"),
  "utf8",
);

test("template updates publish staging and its scoped root fallback", () => {
  assert.match(stagingIndex, /__STAGING_BUILD_ID__/);
  assert.match(workflow, /- dreams-pos-main\/\*\*/);
  assert.match(workflow, /- staging\/sw\.js/);
  assert.match(workflow, /cp source\/staging\/sw\.js site\/staging\/sw\.js/);
  assert.match(
    workflow,
    /cp -R source\/dreams-pos-main\/\. site\/staging\//,
  );
  assert.ok(
    workflow.indexOf("cp -R source/dreams-pos-main/. site/staging/") <
      workflow.indexOf("cp source/staging/index.html site/staging/index.html"),
  );
  assert.match(workflow, /rm -rf site\/staging\/dreams-pos-main/);
  assert.match(
    workflow,
    /find site\/staging -maxdepth 1 -type f -name '\*\.html' ! -name 'index\.html' -delete/,
  );
  assert.match(workflow, /cp source\/404\.html site\/404\.html/);
  assert.match(workflow, /git add staging\/ 404\.html/);
});
