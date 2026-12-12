import { defineConfig, loadEnv } from "vite";
import { injectOgp } from "./src/ogp/inject";

export default defineConfig(({ mode }) => {
  const siteUrl = loadEnv(mode, ".", "VITE_").VITE_SITE_URL;
  return {
    base: "./",
    plugins: [{ name: "ogp", transformIndexHtml: (html: string) => injectOgp(html, siteUrl) }],
  };
});
