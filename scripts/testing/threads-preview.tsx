import { createRoot } from "react-dom/client";
import App from "../../src/App";
import { setAnalyticsEnabled, setEmailGateDone } from "../../src/lib/analytics";
import { markTutorialCompleted } from "../../src/lib/setup-tutorial";
import { applySkin, readSkin } from "../../src/lib/skins";
import "../../src/styles.css";

// This entry point is served only by the disposable verification launcher.
setAnalyticsEnabled(false);
const params = new URLSearchParams(location.search);
if (!params.has("onboarding")) setEmailGateDone("skipped");
// The first-run setup tutorial would cover the app for every scripted check;
// ?tutorial keeps it, as ?onboarding keeps the welcome flow.
if (!params.has("tutorial")) markTutorialCompleted();
applySkin(readSkin());
createRoot(document.getElementById("root")!).render(<App />);
