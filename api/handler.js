// The one Vercel Function behind /api/* and /u/* (see the rewrites in vercel.json).
import { handle } from "../lib/outreach.js";

export default {
  async fetch(request) {
    const url = new URL(request.url);
    // After a rewrite, the original path arrives as ?__p=...
    const path = url.searchParams.get("__p") || url.pathname;
    return handle(request, process.env, path);
  },
};

export const config = { maxDuration: 30 };
