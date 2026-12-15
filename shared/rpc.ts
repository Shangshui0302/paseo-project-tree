import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const SubdirectoryEntrySchema = z.object({
  name: z.string(),
  path: z.string(),
  isGitRepo: z.boolean(),
});

export type SubdirectoryEntry = z.infer<typeof SubdirectoryEntrySchema>;

export const listSubdirectoriesRpc = defineRpc({
  name: "project-tree.list-subdirs",
  input: z.object({
    parentPath: z.string().min(1),
  }),
  output: z.object({
    parentPath: z.string(),
    entries: z.array(SubdirectoryEntrySchema),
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
