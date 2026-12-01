import { createRoot, hydrateRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

const root = document.getElementById("clinic-root");
if (!root) throw new Error("Clinic app root was not found.");

const app = (
  <App
    loginUrl={root.dataset.loginUrl || "/accounts/login/"}
    signupUrl={root.dataset.signupUrl || "/accounts/signup/"}
  />
);

// Django serves pre-rendered markup; the Vite dev page starts empty.
// Django's template leaves whitespace text nodes around the included markup;
// React would see them as a mismatch (#418), so strip them before hydrating.
for (const node of [...root.childNodes]) {
  if (node.nodeType === Node.TEXT_NODE && !node.textContent?.trim()) node.remove();
}

if (root.hasChildNodes()) hydrateRoot(root, app);
else createRoot(root).render(app);
