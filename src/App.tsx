import { useSyncExternalStore } from "react";
import { ConnectedApp } from "./components/ConnectedApp";
import { UnconnectedApp } from "./components/UnConnectedApp";
import { UnavailableApp } from "./components/UnavailableApp";
import { Shell } from "./components/Shell";
import { state } from "./store";
import { getHomepageColor, subscribeToFeatureFlags } from "./usage";

function App() {
  const handle = state.luniiHandle.use();
  const homepageColor = useSyncExternalStore(subscribeToFeatureFlags, getHomepageColor);
  const supported =
    "showDirectoryPicker" in window &&
    "showOpenFilePicker" in window &&
    !!navigator.locks;
  return (
    <Shell homepageColor={handle ? undefined : homepageColor}>
      {!supported ? (
        <UnavailableApp />
      ) : handle ? (
        <ConnectedApp />
      ) : (
        <UnconnectedApp />
      )}
    </Shell>
  );
}
export default App;
