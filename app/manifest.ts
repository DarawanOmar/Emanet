import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Emanet Backup",
    short_name: "Emanet",
    description: "Backups of my servers: scheduled, verified, retained and restorable.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    // On a computer the window has no title bar of its own (see "title bar" in globals.css).
    display_override: ["window-controls-overlay"],
    // A link into the app (an alert email's button) that the installed app
    // opens goes to that page in the window already open, not a second one.
    launch_handler: { client_mode: ["navigate-existing", "auto"] },
    background_color: "#f5f3ee",
    theme_color: "#f5f3ee",
    categories: ["utilities", "productivity"],
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
      // PNGs for phones that don't take SVG (Android installs, notification icons).
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
