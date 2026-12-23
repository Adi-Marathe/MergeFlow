import { lazy, Suspense } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { App } from "./App";

const ProductApp = lazy(() => import("./ProductApp").then(({ ProductApp }) => ({ default: ProductApp })));

const root = document.getElementById("root");

if (root) {
  const productRoutes = new Set(["/sign-in", "/choose-repos", "/building", "/dashboard", "/graph", "/contributors", "/rules", "/settings"]);
  if (productRoutes.has(window.location.pathname)) {
    createRoot(root).render(<Suspense fallback={<main className="product-route-loading" aria-busy="true" />}><ProductApp /></Suspense>);
  } else {
    hydrateRoot(root, <App />);
  }
}
