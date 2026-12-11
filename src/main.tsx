import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { WorkspaceGate } from "./storage/WorkspaceGate";
import { WorkspaceProvider } from "./storage/workspaceContext";
import { CharacterProvider } from "./features/character/characterContext";
import { WorldBookProvider } from "./features/worldbook/worldbookContext";
import { PresetProvider } from "./features/preset/presetContext";
import { RegexProvider } from "./features/regex/regexContext";
import { ProtocolProvider } from "./features/protocol/protocolContext";
import "./styles/global.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <WorkspaceGate><WorkspaceProvider>
      <CharacterProvider>
        <WorldBookProvider>
          <RegexProvider><PresetProvider><ProtocolProvider><App /></ProtocolProvider></PresetProvider></RegexProvider>
        </WorldBookProvider>
      </CharacterProvider>
    </WorkspaceProvider></WorkspaceGate>
  </React.StrictMode>,
);
