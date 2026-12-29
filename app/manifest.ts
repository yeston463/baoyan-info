import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "保研信息网｜全国推免高校与科研院所官方入口导航",
    short_name: "保研信息网",
    description:
      "收录全国 431 所推免资格高校与科研院所、10,124 个二级学术单元/研究所及 382 条推免专栏直链，支持本地关注与巡检。",
    start_url: "/",
    display: "standalone",
    background_color: "#f8faf9",
    theme_color: "#146a59",
    lang: "zh-CN",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      {
        src: "/icons/apple-touch-icon.png",
        sizes: "180x180",
        type: "image/png",
        purpose: "any",
      },
    ],
  };
}
