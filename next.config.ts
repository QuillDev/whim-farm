import type { NextConfig } from "next";

const STATIC_CACHE = [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }];

const config: NextConfig = {
  // the game is plain static pages in public/; next only adds the score api
  rewrites: async () => [{ source: "/", destination: "/index.html" }],
  headers: async () => [
    { source: "/fonts/:path*", headers: STATIC_CACHE },
    { source: "/vendor/:path*", headers: STATIC_CACHE },
    { source: "/models/:path*", headers: STATIC_CACHE },
    { source: "/textures/:path*", headers: STATIC_CACHE },
  ],
};

export default config;
