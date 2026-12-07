import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { WorkspaceProvider } from "./storage/workspaceContext";
import { CharacterProvider } from "./features/character/characterContext";
import { WorldBookProvider } from "./features/worldbook/worldbookContext";
import { PresetProvider } from "./features/preset/presetContext";
import { RegexProvider } from "./features/regex/regexContext";
import { ProtocolProvider } from "./features/protocol/protocolContext";
import "./styles/global.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <WorkspaceProvider>
      <CharacterProvider>
        <WorldBookProvider>
          <PresetProvider>
            <RegexProvider><ProtocolProvider><App /></ProtocolProvider></RegexProvider>
          </PresetProvider>
        </WorldBookProvider>
      </CharacterProvider>
    </WorkspaceProvider>
  </React.StrictMode>,
);
