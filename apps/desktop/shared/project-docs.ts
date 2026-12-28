/** Names shared by the project notes tools, their risk rating and how a call is shown. */

/** The model-facing tool that changes a linked project's notes. */
export const PROJECT_DOCS_EDIT_TOOL_NAME = "project_docs_edit";

/** The run engine operation a `project_docs_edit` call becomes. */
export const PROJECT_DOC_WRITE_OPERATION = "write_project_doc";

export const PROJECT_DOC_ACTIONS = ["edit", "append", "create"] as const;

export type ProjectDocAction = typeof PROJECT_DOC_ACTIONS[number];

/** The most text one call may carry in any one argument. */
export const MAX_PROJECT_DOC_WRITE_CHARS = 50_000;
