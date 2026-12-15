import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  deleteProject,
  inspectPath,
  openInFileManager,
  pickDirectory,
  registerProject,
  renameProject,
} from "./server/projects";
import {
  deleteProjectRpc,
  inspectPathRpc,
  openInFileManagerRpc,
  pickDirectoryRpc,
  registerProjectRpc,
  renameProjectRpc,
} from "./shared/rpc";
import { treeConfigSettings } from "./shared/settings";

export default function contribute(server: PluginServerContext) {
  server.registerSettings(treeConfigSettings);
  server.handle(pickDirectoryRpc, pickDirectory);
  server.handle(inspectPathRpc, inspectPath);
  server.handle(registerProjectRpc, registerProject);
  server.handle(deleteProjectRpc, deleteProject);
  server.handle(renameProjectRpc, renameProject);
  server.handle(openInFileManagerRpc, openInFileManager);

  return () => {};
}
