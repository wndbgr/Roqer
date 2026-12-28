import { lexCodeLine, type LexState, type SyntaxToken } from "./diff-view";

/**
 * The code an approval is really asking about.
 *
 * A tool that runs code is approved on that code, not on a one-line summary of
 * it: the person deciding sees every line that would run.
 */
export type ApprovalCode = {
  /** Accessible name of the code block. */
  label: string;
  subtitle: string;
  /** One entry per line, already highlighted; the text is never altered. */
  lines: SyntaxToken[][];
};

type CodeTool = {
  argument: string;
  /** What to show in place of the argument, when the change is in more than one. */
  compose?: (args: Record<string, unknown>) => string | undefined;
  language: string;
  label: string;
  subtitle: (args: Record<string, unknown>) => string;
};

/** Each line of a passage behind a diff mark. */
const marked = (mark: string, text: unknown): string[] =>
  typeof text === "string" && text !== "" ? text.split(/\r?\n/).map((line) => `${mark} ${line}`) : [];

const CODE_TOOLS: Readonly<Record<string, CodeTool>> = {
  write_project_doc: {
    argument: "content",
    // An edit is approved on both sides of it: what goes and what replaces it.
    compose: (args) => args.action === "edit"
      ? [...marked("-", args.oldText), ...marked("+", args.newText)].join("\n")
      : typeof args.content === "string" ? args.content : undefined,
    language: "markdown",
    label: "Project notes change",
    subtitle: (args) => {
      const file = typeof args.path === "string" ? args.path : "a project note";
      const what = args.action === "create" ? `Creates ${file}` : args.action === "append" ? `Adds this to the end of ${file}` : `Replaces text in ${file}`;
      return file === "AGENTS.md" ? `${what}, which is sent with every later run` : `${what} in your project folder`;
    },
  },
  run_blender_script: {
    argument: "script",
    language: "python",
    label: "Blender script",
    subtitle: (args) => args.preview_in_studio === true
      ? "Runs this Python in Blender on your computer, with your permissions, then copies its textures into your Roblox Studio install to preview them"
      : "Runs this Python in Blender on your computer, with your permissions",
  },
  execute_luau: {
    argument: "code",
    language: "luau",
    label: "Luau code",
    subtitle: (args) => typeof args.target === "string" && args.target !== "" && args.target !== "edit"
      ? `Runs this Luau on the playtest's ${args.target} peer`
      : "Runs this Luau in Studio. It cannot be undone from Studio",
  },
  eval_server_runtime: {
    argument: "code",
    language: "luau",
    label: "Luau code",
    subtitle: () => "Runs this Luau on the running game's server",
  },
  eval_client_runtime: {
    argument: "code",
    language: "luau",
    label: "Luau code",
    subtitle: () => "Runs this Luau in a running game client",
  },
  capture_moments: {
    argument: "code",
    language: "luau",
    label: "Luau code",
    subtitle: (args) => args.runtime === "client"
      ? "Runs this Luau in a running game client to start an effect, then screenshots it at several moments and stops it"
      : "Runs this Luau in Studio to start an effect, then screenshots it at several moments and stops it. It cannot be undone from Studio",
  },
};

export function approvalCode(tool: string, args: Record<string, unknown>): ApprovalCode | undefined {
  const spec = Object.hasOwn(CODE_TOOLS, tool) ? CODE_TOOLS[tool] : undefined;
  const code = spec === undefined ? undefined : spec.compose === undefined ? args[spec.argument] : spec.compose(args);
  if (spec === undefined || typeof code !== "string") return undefined;

  let state: LexState = null;
  const lines = code.split(/\r?\n/).map((line) => {
    const lexed = lexCodeLine(line, spec.language, state);
    state = lexed.state;
    return lexed.tokens;
  });
  return { label: spec.label, subtitle: spec.subtitle(args), lines };
}
