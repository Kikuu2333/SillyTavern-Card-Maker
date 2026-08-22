import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { WorkspaceProvider } from "./storage/workspaceContext";
import { CharacterProvider } from "./features/character/characterContext";
import { WorldBookProvider } from "./features/worldbook/worldbookContext";
import { PresetProvider } from "./features/preset/presetContext";
import "./styles/global.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <WorkspaceProvider>
      <CharacterProvider>
        <WorldBookProvider>
          <PresetProvider>
            <App />
          </PresetProvider>
        </WorldBookProvider>
      </CharacterProvider>
    </WorkspaceProvider>
  </React.StrictMode>,
);
