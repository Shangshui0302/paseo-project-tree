import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const pickDirectoryRpc = defineRpc({
  name: "project-tree.pick-directory",
  input: z.object({
    initialPath: z.string().optional(),
    title: z.string().optional(),
  }),
  output: z.object({
    path: z.string().nullable(),
    cancelled: z.boolean(),
  }),
});

export const inspectPathRpc = defineRpc({
  name: "project-tree.inspect-path",
  input: z.object({
    parentPath: z.string().min(1),
    targetPath: z.string().min(1),
  }),
  output: z.object({
    resolvedPath: z.string(),
    exists: z.boolean(),
    isDirectory: z.boolean(),
    isGitRepo: z.boolean(),
    alreadyRegisteredProjectId: z.string().nullable(),
  }),
});

export const registerProjectRpc = defineRpc({
  name: "project-tree.register-project",
  input: z.object({
    parentPath: z.string().min(1),
    targetPath: z.string().min(1),
    createIfMissing: z.boolean().default(false),
  }),
  output: z.object({
    projectId: z.string().nullable(),
    rootPath: z.string(),
    createdDir: z.boolean(),
  }),
});

export const deleteProjectRpc = defineRpc({
  name: "project-tree.delete-project",
  input: z.object({
    projectId: z.string().min(1),
  }),
  output: z.object({
    projectId: z.string(),
  }),
});

export const renameProjectRpc = defineRpc({
  name: "project-tree.rename-project",
  input: z.object({
    projectId: z.string().min(1),
    name: z.string().nullable(),
  }),
  output: z.object({
    projectId: z.string(),
  }),
});

export const openInFileManagerRpc = defineRpc({
  name: "project-tree.open-in-file-manager",
  input: z.object({
    targetPath: z.string().min(1),
  }),
  output: z.object({
    opened: z.boolean(),
  }),
});
