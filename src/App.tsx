import { useEffect, useSyncExternalStore } from "react";
import { ConnectedApp } from "./components/ConnectedApp";
import { UnconnectedApp } from "./components/UnConnectedApp";
import { UnavailableApp } from "./components/UnavailableApp";
import { Shell } from "./components/Shell";
import { state } from "./store";
import {
  captureHomepageFlagExposure,
  getHomepageFlag,
  homepageColorForFlag,
  subscribeToFeatureFlags,
} from "./usage";

function App() {
  const handle = state.luniiHandle.use();
  const homepageFlag = useSyncExternalStore(subscribeToFeatureFlags, getHomepageFlag);
  useEffect(() => {
    if (!handle && homepageFlag !== undefined) captureHomepageFlagExposure();
  }, [handle, homepageFlag]);
  const supported =
    "showDirectoryPicker" in window &&
    "showOpenFilePicker" in window &&
    !!navigator.locks;
  return (
    <Shell homepageColor={handle ? undefined : homepageColorForFlag(homepageFlag)}>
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
