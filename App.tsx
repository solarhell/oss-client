import { mount } from "nsh";
import { Window } from "nsh/desktop";
import { WorkspaceShell } from "./src/features/shell/WorkspaceShell";

mount(() => (
  <Window id="main" title="OSS Client">
    <WorkspaceShell />
  </Window>
));
