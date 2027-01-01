/* eslint-disable @typescript-eslint/no-floating-promises */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  generateTemplate,
  TemplateFields,
  LOG_TEMPLATE,
  SHOW_TEMPLATE,
  STATUS_TEMPLATE,
  buildLogTemplate,
  buildDetailsTemplate,
  buildOperationTemplate,
  buildFileLogTemplate,
  CONFLICTED_FILES_TEMPLATE,
  PATH_LOG_TEMPLATE,
  WORKSPACE_LIST_TEMPLATE,
} from "../template-builder";

describe("TemplateBuilder Test Suite", () => {
  it("generateTemplate with string field", () => {
    const fields: TemplateFields = {
      email: { type: "string", expr: "author.email()" },
    };
    const result = generateTemplate(fields);
    assert.strictEqual(result, `"{" ++ "\\"email\\": " ++ stringify(author.email()).escape_json() ++ "}\\n"`);
  });

  it("generateTemplate with multiple string fields (sorted alphabetically)", () => {
    const fields: TemplateFields = {
      zebra: { type: "string", expr: "a" },
      alpha: { type: "string", expr: "z" },
    };
    const result = generateTemplate(fields);
    assert.strictEqual(
      result,
      `"{" ++ "\\"alpha\\": " ++ stringify(z).escape_json() ++ "," ++ "\\"zebra\\": " ++ stringify(a).escape_json() ++ "}\\n"`,
    );
  });

  it("generateTemplate with raw field", () => {
    const fields: TemplateFields = {
      description: { type: "raw", expr: "description.escape_json()" },
    };
    const result = generateTemplate(fields);
    assert.strictEqual(result, `"{" ++ "\\"description\\": " ++ description.escape_json() ++ "}\\n"`);
  });

  it("generateTemplate with boolean field", () => {
    const fields: TemplateFields = {
      conflict: { type: "boolean", expr: "self.conflict()" },
    };
    const result = generateTemplate(fields);
    assert.strictEqual(result, `"{" ++ "\\"conflict\\": " ++ if(self.conflict(), "true", "false") ++ "}\\n"`);
  });

  it("generateTemplate with number field", () => {
    const fields: TemplateFields = {
      count: { type: "number", expr: "files.len()" },
    };
    const result = generateTemplate(fields);
    assert.strictEqual(result, `"{" ++ "\\"count\\": " ++ files.len() ++ "}\\n"`);
  });

  it("generateTemplate with dict field", () => {
    const fields: TemplateFields = {
      author: {
        type: "dict",
        contents: {
          email: { type: "string", expr: "author.email()" },
          name: { type: "raw", expr: "author.name()" },
        },
      },
    };
    const result = generateTemplate(fields);
    assert.strictEqual(
      result,
      `"{" ++ "\\"author\\": {" ++ "\\"email\\": " ++ stringify(author.email()).escape_json() ++ "," ++ "\\"name\\": " ++ author.name() ++ "}" ++ "}\\n"`,
    );
  });

  it("generateTemplate with array field", () => {
    const fields: TemplateFields = {
      files: {
        type: "array",
        expr: "self.diff().files()",
        loopVar: "x",
        contents: {
          path: { type: "string", expr: "x.path()" },
        },
      },
    };
    const result = generateTemplate(fields);
    assert.strictEqual(
      result,
      `"{" ++ "\\"files\\": [" ++ self.diff().files().map(|x| "{" ++ "\\"path\\": " ++ stringify(x.path()).escape_json() ++ "}").join(",") ++ "]" ++ "}\\n"`,
    );
  });

  it("generateTemplate with array field using custom loopVar", () => {
    const fields: TemplateFields = {
      parents: {
        type: "array",
        expr: "parents",
        loopVar: "p",
        contents: {
          id: { type: "string", expr: "p.change_id()" },
        },
      },
    };
    const result = generateTemplate(fields);
    assert.strictEqual(
      result,
      `"{" ++ "\\"parents\\": [" ++ parents.map(|p| "{" ++ "\\"id\\": " ++ stringify(p.change_id()).escape_json() ++ "}").join(",") ++ "]" ++ "}\\n"`,
    );
  });

  it("generateTemplate with string_array field", () => {
    const fields: TemplateFields = {
      tags: {
        type: "string_array",
        expr: "tags",
        loopVar: "t",
        value: "t.name()",
      },
    };
    const result = generateTemplate(fields);
    assert.strictEqual(
      result,
      `"{" ++ "\\"tags\\": [" ++ tags.map(|t| stringify(t.name()).escape_json()).join(",") ++ "]" ++ "}\\n"`,
    );
  });

  it("generateTemplate escapes quotes in field names", () => {
    const fields: TemplateFields = {
      'field"with"quotes': { type: "string", expr: "x" },
    };
    const result = generateTemplate(fields);
    assert.strictEqual(result, `"{" ++ "\\"field\\"with\\"quotes\\": " ++ stringify(x).escape_json() ++ "}\\n"`);
  });

  it("generateTemplate escapes backslashes in field names", () => {
    const fields: TemplateFields = {
      "field\\with\\backslash": { type: "string", expr: "x" },
    };
    const result = generateTemplate(fields);
    assert.strictEqual(result, `"{" ++ "\\"field\\\\with\\\\backslash\\": " ++ stringify(x).escape_json() ++ "}\\n"`);
  });

  it("generateTemplate with complex nested structure", () => {
    const fields: TemplateFields = {
      change_id: { type: "string", expr: "change_id" },
      author: {
        type: "dict",
        contents: {
          email: { type: "string", expr: "author.email()" },
          name: { type: "string", expr: "author.name()" },
        },
      },
      empty: { type: "boolean", expr: "self.empty()" },
    };
    const result = generateTemplate(fields);
    assert.strictEqual(
      result,
      `"{" ++ "\\"author\\": {" ++ "\\"email\\": " ++ stringify(author.email()).escape_json() ++ "," ++ "\\"name\\": " ++ stringify(author.name()).escape_json() ++ "}" ++ "," ++ "\\"change_id\\": " ++ stringify(change_id).escape_json() ++ "," ++ "\\"empty\\": " ++ if(self.empty(), "true", "false") ++ "}\\n"`,
    );
  });

  it("LOG_TEMPLATE produces valid output", () => {
    assert.ok(LOG_TEMPLATE.startsWith(`"{"`));
    assert.ok(LOG_TEMPLATE.endsWith(`"}\\n"`));
    assert.ok(LOG_TEMPLATE.includes(`change_id`));
    assert.ok(LOG_TEMPLATE.includes(`description`));
  });

  it("buildLogTemplate() (no args) excludes diff_files and conflicted_files", () => {
    const result = buildLogTemplate();
    assert.ok(!result.includes("diff_files"));
    assert.ok(!result.includes("conflicted_files"));
    assert.ok(result.includes("change_id"));
  });

  it("buildLogTemplate() matches LOG_TEMPLATE const", () => {
    assert.strictEqual(buildLogTemplate(), LOG_TEMPLATE);
  });

  it("buildLogTemplate({ includeFiles: true }) includes diff_files fragment", () => {
    const result = buildLogTemplate({ includeFiles: true });
    assert.ok(result.includes("diff_files"));
    assert.ok(result.includes("entry.status_char()"));
    assert.ok(result.includes("entry.source().path().display()"));
    assert.ok(result.includes("entry.target().path().display()"));
    assert.ok(result.includes("entry.target().conflict()"));
  });

  it("buildLogTemplate({ includeFiles: true }) includes conflicted_files fragment", () => {
    const result = buildLogTemplate({ includeFiles: true });
    assert.ok(result.includes("conflicted_files"));
    assert.ok(result.includes("self.conflicted_files()"));
    assert.ok(result.includes("f.path().display()"));
  });

  it("buildLogTemplate({ includeFiles: true }) omits per-file line counts unless requested", () => {
    const filenamesOnly = buildLogTemplate({ includeFiles: true });
    assert.ok(!filenamesOnly.includes("diff_stat_files"));
    assert.ok(!filenamesOnly.includes("self.diff().stat().files()"));

    const withLines = buildLogTemplate({ includeFiles: true, includeLineCounts: true });
    assert.ok(withLines.includes("diff_stat_files"));
    assert.ok(withLines.includes("self.diff().stat().files()"));
    assert.ok(withLines.includes("stat.lines_added()"));
    assert.ok(withLines.includes("stat.lines_removed()"));
    assert.ok(!buildLogTemplate().includes("diff_stat_files"), "no line counts unless files are included");
    assert.ok(!buildDetailsTemplate().includes("diff_stat_files"));
  });

  it("buildLogTemplate({ includeFiles: true }) skips file data for elided immutable commits heuristically", () => {
    const template = buildLogTemplate({ includeFiles: true, includeLineCounts: true });
    assert.ok(template.includes("!self.immutable()"), "mutable commits always include file data");
    assert.ok(template.includes("self.current_working_copy()"), "working-copy commits include file data");
    assert.ok(template.includes("self.local_bookmarks().len() > 0"), "bookmarked commits include file data");
    assert.ok(template.includes("self.remote_bookmarks().len() > 0"), "remote-bookmarked commits include file data");
    assert.ok(template.includes("self.local_tags().len() > 0"), "tagged commits include file data");
    assert.ok(template.includes("self.remote_tags().len() > 0"), "remote-tagged commits include file data");
    assert.ok(
      template.includes('self.contained_in("ancestors(mutable(), 2)")'),
      "the default one visible immutable parent is included",
    );
    assert.ok(
      template.includes(
        "if((!self.immutable() || self.current_working_copy() || self.working_copies().len() > 0 || " +
          "self.local_bookmarks().len() > 0 || self.remote_bookmarks().len() > 0 || " +
          "self.local_tags().len() > 0 || self.remote_tags().len() > 0 || " +
          'self.contained_in("ancestors(mutable(), 2)")), self.diff().files().map(',
      ),
      "diff_files is conditionally evaluated",
    );
    assert.ok(
      template.includes("self.diff().stat().files().map(") && template.includes("self.conflicted_files().map("),
      "line counts and conflicted files are also gated",
    );
    assert.strictEqual(
      template.match(/if\(\(!self\.immutable\(\)/g)?.length,
      3,
      "the condition gates diff_files, conflicted_files, and diff_stat_files",
    );
  });

  it("buildLogTemplate() can disable the elision heuristic and configure visible immutable parents", () => {
    const allFiles = buildLogTemplate({ includeFiles: true, elideImmutableCommits: false });
    assert.ok(!allFiles.includes("!self.immutable()"));
    assert.ok(!allFiles.includes("self.contained_in("));

    const twoParents = buildLogTemplate({ includeFiles: true, elidedVisibleImmutableParents: 2 });
    assert.ok(twoParents.includes('self.contained_in("ancestors(mutable(), 3)")'));

    const zeroParents = buildLogTemplate({ includeFiles: true, elidedVisibleImmutableParents: 0 });
    assert.ok(!zeroParents.includes("ancestors(mutable(),"));
  });

  it("buildLogTemplate() includes revealed change IDs in the file-data condition", () => {
    const template = buildLogTemplate({
      includeFiles: true,
      revealedChangeIds: new Set(["abc123", "def456"]),
    });
    assert.ok(template.includes('self.contained_in("present(abc123) | present(def456)")'));
  });

  it("every template listing diff files flags git submodules via file_type() on both sides", () => {
    const isSubmoduleFragment =
      '\\"is_submodule\\": " ++ ' +
      'if(entry.source().file_type() == "git-submodule" || entry.target().file_type() == "git-submodule", "true", "false")';
    const templates: [string, string][] = [
      ["SHOW_TEMPLATE", SHOW_TEMPLATE],
      ["STATUS_TEMPLATE", STATUS_TEMPLATE],
      ["buildLogTemplate({ includeFiles: true })", buildLogTemplate({ includeFiles: true })],
      ["buildDetailsTemplate()", buildDetailsTemplate()],
      ["buildFileLogTemplate()", buildFileLogTemplate("child")],
    ];
    for (const [name, template] of templates) {
      assert.ok(template.includes(isSubmoduleFragment), `${name} emits the is_submodule diff entry key`);
    }
    assert.ok(!buildLogTemplate().includes("is_submodule"), "no diff data unless files are included");
    assert.ok(!buildLogTemplate().includes("file_type()"), "no submodule lookup unless files are included");
  });

  it("CONFLICTED_FILES_TEMPLATE emits only the conflicted_files array", () => {
    assert.strictEqual(
      CONFLICTED_FILES_TEMPLATE,
      `"{" ++ "\\"conflicted_files\\": [" ++ self.conflicted_files().map(|f| stringify(f.path().display()).escape_json()).join(",") ++ "]" ++ "}\\n"`,
    );
  });

  it("WORKSPACE_LIST_TEMPLATE emits name and root per line", () => {
    assert.strictEqual(
      WORKSPACE_LIST_TEMPLATE,
      `"{" ++ "\\"name\\": " ++ stringify(self.name()).escape_json() ++ "," ++ "\\"root\\": " ++ stringify(self.root()).escape_json() ++ "}\\n"`,
    );
  });

  it("buildOperationTemplate() (no version) defaults to deprecated self.tags()", () => {
    const result = buildOperationTemplate();
    assert.ok(result.includes("self.tags()"), "expected deprecated tags() expression");
    assert.ok(!result.includes("self.attributes()"), "must not emit attributes() when version is unknown");
    // JSON key is `attributes` regardless of the underlying expression.
    assert.ok(result.includes('\\"attributes\\"'), "JSON key is 'attributes'");
  });

  it("buildOperationTemplate(undefined) defaults to deprecated self.tags()", () => {
    const result = buildOperationTemplate(undefined);
    assert.ok(result.includes("self.tags()"));
    assert.ok(!result.includes("self.attributes()"));
    assert.ok(result.includes('\\"attributes\\"'), "JSON key is 'attributes'");
  });

  it("buildOperationTemplate(< 0.41) uses deprecated self.tags()", () => {
    const result = buildOperationTemplate({ major: 0, minor: 38, patch: 0 });
    assert.ok(result.includes("self.tags()"));
    assert.ok(!result.includes("self.attributes()"));
    assert.ok(result.includes('\\"attributes\\"'), "JSON key is 'attributes'");
  });

  it("buildOperationTemplate(0.40.x) uses deprecated self.tags()", () => {
    const result = buildOperationTemplate({ major: 0, minor: 40, patch: 5 });
    assert.ok(result.includes("self.tags()"));
    assert.ok(!result.includes("self.attributes()"));
    assert.ok(result.includes('\\"attributes\\"'), "JSON key is 'attributes'");
  });

  it("buildOperationTemplate(>= 0.41) uses self.attributes() with the attributes JSON key", () => {
    const result = buildOperationTemplate({ major: 0, minor: 41, patch: 0 });
    assert.ok(result.includes("self.attributes()"), "expected attributes() on 0.41");
    assert.ok(!result.includes("self.tags()"), "must not emit deprecated tags() on >= 0.41");
    assert.ok(result.includes('\\"attributes\\"'), "JSON key is 'attributes'");
  });

  it("buildOperationTemplate(0.42.0) uses self.attributes()", () => {
    const result = buildOperationTemplate({ major: 0, minor: 42, patch: 0 });
    assert.ok(result.includes("self.attributes()"));
    assert.ok(!result.includes("self.tags()"));
    assert.ok(result.includes('\\"attributes\\"'), "JSON key is 'attributes'");
  });

  it("buildOperationTemplate(1.0.0) uses self.attributes()", () => {
    const result = buildOperationTemplate({ major: 1, minor: 0, patch: 0 });
    assert.ok(result.includes("self.attributes()"));
    assert.ok(!result.includes("self.tags()"));
    assert.ok(result.includes('\\"attributes\\"'), "JSON key is 'attributes'");
  });

  it("PATH_LOG_TEMPLATE emits one JSON object per commit with a UTC author date", () => {
    assert.ok(PATH_LOG_TEMPLATE.endsWith('++ "}\\n"'), "each commit is printed on its own line");
    for (const key of [
      "change_id",
      "change_id_shortest",
      "change_offset",
      "divergent",
      "commit_id",
      "author",
      "authored_date",
      "description",
      "current_working_copy",
      "immutable",
      "conflict",
      "merge",
      "mine",
      "local_bookmarks",
      "local_tags",
    ]) {
      assert.ok(PATH_LOG_TEMPLATE.includes(`\\"${key}\\": `), `JSON key '${key}' is emitted`);
    }
    assert.ok(
      PATH_LOG_TEMPLATE.includes('if(self.parents().len() > 1, "true", "false")'),
      "the merge flag comes from the parent count",
    );
    assert.ok(
      PATH_LOG_TEMPLATE.includes('author.timestamp().utc().format("%FT%H:%M:%SZ")'),
      "the author date is a parseable UTC timestamp",
    );
    assert.ok(
      PATH_LOG_TEMPLATE.includes('author.timestamp().local().format("%Y-%m-%d %H:%M:%S")'),
      "the author timestamp is formatted by jj for display",
    );
    assert.ok(!PATH_LOG_TEMPLATE.includes("diff_files"), "no diff data unless a file is logged");
  });

  it("buildFileLogTemplate() adds the diff entry of the given file only", () => {
    const result = buildFileLogTemplate("src/a.ts");
    assert.ok(result.endsWith('++ "}\\n"'), "each commit is printed on its own line");
    assert.ok(!result.includes("self.diff().files().map("), "the unfiltered diff is never listed");
    assert.ok(
      result.includes(
        `self.diff().files().filter(|e| e.source().path().display() == "src/a.ts" ` +
          `|| e.target().path().display() == "src/a.ts").map(|entry| `,
      ),
      "diff entries are filtered to the file by jj",
    );
    for (const key of ["status_char", "source_path", "target_path", "is_conflict", "is_submodule"]) {
      assert.ok(result.includes(`\\"${key}\\": `), `diff entry key '${key}' is emitted`);
    }
  });

  it("buildFileLogTemplate() escapes quotes and backslashes in the path", () => {
    const result = buildFileLogTemplate('d\\ir/q".txt');
    assert.ok(
      result.includes(`e.target().path().display() == "d\\\\ir/q\\".txt"`),
      "the path is embedded as an escaped jj string literal",
    );
  });
});
